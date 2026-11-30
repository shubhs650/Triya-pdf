// Drawing layer switches as the reader's view (M15-03, D-80, ADR-036
// Amendment 1). Each open document's layers (read in the Work worker), the
// switches the reader set, and what every render of the page content asks for:
// the layers' states as the view shows them, which the Render worker draws
// from its view copy (tiles, previews, thumbnails, the loupe) and the Work
// worker from its print copy. A document whose layers were never touched asks
// nothing, so it costs nothing. The switches are kept on this device per file
// next to its last view (D-53, lastView.ts) and never change the file; only
// Save as file's default writes /D, in the next Ctrl+S, as one undo step.
import type { HistoryCapability } from '@embedpdf/plugin-history';
import { createStore, useStore } from 'zustand';
import { recordError } from '../../app/diagnostics';
import { documentStore } from '../../app/store/documentStore';
import {
  effectiveStates,
  fromStored,
  isMarkupLayer,
  rebase,
  toStored,
  withSwitch,
  type StoredSwitch,
  type Switches,
} from '../../model/layerView';
import type { Layer, LayerList } from '../../model/ocg';
import { layerKey } from '../../workers/shared/layerCopy';
import { capability, hostStore, renderEngine, startedWorkClient, workClient } from '../view/host';
import { setViewLayersSource } from '../view/viewLayers';
import { retileDocument } from '../view/keyedTiles';

export interface DocLayers {
  /** The layers as the file has them now (a staged Save as file's default included). */
  list: LayerList | null;
  status: 'loading' | 'ready' | 'failed';
  /**
   * The reader's switches against `list`'s defaults. Null until the reader
   * touches a switch: the document then draws as PDFium opened it. Once set it
   * stays set ({} after Reset), so a staged default or its undo draws right.
   */
  switches: Record<number, boolean> | null;
  /** States staged by Save as file's default in this session (null: none). */
  staged: Record<number, boolean> | null;
  /** Bumped on every change of what the view draws (render keys, thumbnails). */
  version: number;
}

interface LayerViewState {
  docs: Record<string, DocLayers>;
}

export const layerViewStore = createStore<LayerViewState>()(() => ({ docs: {} }));

const EMPTY: DocLayers = {
  list: null,
  status: 'loading',
  switches: null,
  staged: null,
  version: 0,
};

export function docLayers(docId: string): DocLayers {
  return layerViewStore.getState().docs[docId] ?? EMPTY;
}

export function useDocLayers(docId: string | null): DocLayers {
  return useStore(layerViewStore, (s) => (docId ? (s.docs[docId] ?? EMPTY) : EMPTY));
}

function patch(docId: string, fn: (d: DocLayers) => DocLayers): void {
  layerViewStore.setState((s) => ({
    docs: { ...s.docs, [docId]: fn(s.docs[docId] ?? EMPTY) },
  }));
}

/** The markup layers as the app has them now (M15-05, markupLayerStore.ts); null until read. */
let markupSource: (docId: string) => Layer[] | null = () => null;

export function setMarkupLayersSource(fn: (docId: string) => Layer[] | null): void {
  markupSource = fn;
}

/**
 * Every layer of the document: the drawing's from the file, and the markup
 * layers as the app has them (new ones included, before any save, M15-05).
 */
export function layersOf(docId: string, d: DocLayers = docLayers(docId)): Layer[] {
  const file = d.list?.layers ?? [];
  const markup = markupSource(docId);
  return markup ? [...file.filter((l) => !isMarkupLayer(l)), ...markup] : file;
}

/**
 * What a render of `docId`'s page content asks for: every layer's state as the
 * view shows it (nesting applied), or undefined to draw the document as opened.
 */
export function viewLayersOf(docId: string): Record<number, boolean> | undefined {
  const all = allLayersOf(docId);
  if (!all) return undefined;
  // Page content draws drawing layers only; the app hides markups by layer itself (S35).
  const markup = new Set(
    layersOf(docId)
      .filter(isMarkupLayer)
      .map((l) => l.id),
  );
  const states = Object.fromEntries(
    Object.entries(all).filter(([id]) => !markup.has(Number(id))),
  ) as Record<number, boolean>;
  return Object.keys(states).length ? states : undefined;
}

/** Every layer's state as the view shows it, markup layers too (a print copy, M15-05). */
function allLayersOf(docId: string): Record<number, boolean> | undefined {
  const d = layerViewStore.getState().docs[docId];
  if (!d?.switches || !d.list) return undefined;
  const layers = layersOf(docId, d);
  if (layers.length === 0) return undefined;
  return effectiveStates(layers, d.switches);
}

setViewLayersSource(viewLayersOf, allLayersOf);

/** The Work worker's copy gets the Render worker's unsaved state (a staged default). */
async function syncLive(docId: string): Promise<void> {
  const work = startedWorkClient();
  if (!work?.has(docId)) return;
  const { tail } = await renderEngine().rpc.call('snapshotTail', { docId }).promise;
  await work.setLive(docId, tail);
}

/** A key for what the view draws ('' when it draws the document as opened). */
export function viewLayersKey(docId: string): string {
  return layerKey(viewLayersOf(docId));
}

/** Re-renders when what `docId`'s view draws changes (previews and thumbnails). */
export function useViewLayersKey(docId: string): string {
  return useStore(layerViewStore, (s) => {
    const d = s.docs[docId];
    if (!d?.switches || !d.list) return '';
    // Page content draws drawing layers only: markup layers never change a preview.
    const layers = d.list.layers.filter((l) => !isMarkupLayer(l));
    if (layers.length === 0) return '';
    return layerKey(effectiveStates(layers, d.switches));
  });
}

/** Switches to put in place once the list is read (from the file's stored last view). */
const pendingStored = new Map<string, readonly StoredSwitch[]>();
const loading = new Map<string, Promise<void>>();

/** Reads (or reads again) the document's layers from the Work worker's current copy. */
export function loadLayers(docId: string, again = false): Promise<void> {
  const had = loading.get(docId);
  if (had && !again) return had;
  if (!again && layerViewStore.getState().docs[docId]?.status === 'ready') return Promise.resolve();
  if (!layerViewStore.getState().docs[docId]) patch(docId, (d) => d);
  const run: Promise<void> = (async (): Promise<void> => {
    try {
      const list = await workClient().run('listLayers', { docId }).promise;
      if (!documentStore.getState().docs[docId]) return;
      const stored = pendingStored.get(docId);
      pendingStored.delete(docId);
      patch(docId, (d) => ({
        ...d,
        list,
        status: 'ready',
        switches:
          d.switches ??
          (stored && list.layers.length
            ? fromStored(layersOf(docId, { ...d, list }), stored)
            : null),
      }));
      if (stored && layerViewStore.getState().docs[docId]?.switches) changed(docId);
    } catch (err) {
      recordError('layers.list', err);
      patch(docId, (d) => ({ ...d, status: 'failed' }));
    }
  })();
  loading.set(docId, run);
  void run.finally(() => {
    if (loading.get(docId) === run) loading.delete(docId);
  });
  return run;
}

/** A file's stored switches (lastView.ts): applied once its layers are read. */
export function restoreSwitches(docId: string, stored: readonly StoredSwitch[]): void {
  if (stored.length === 0) return;
  pendingStored.set(docId, stored);
  void loadLayers(docId);
}

/** What lastView.ts keeps for the file: the switches that differ from its default. */
export function storedSwitchesOf(docId: string): StoredSwitch[] | undefined {
  const d = layerViewStore.getState().docs[docId];
  if (!d?.list || !d.switches) return pendingStored.get(docId) as StoredSwitch[] | undefined;
  return toStored(layersOf(docId, d), d.switches);
}

type Listener = (docId: string) => void;
const listeners = new Set<Listener>();

/** Called after what a document's view draws changed (lastView.ts writes it). */
export function onLayerViewChange(fn: Listener): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

/**
 * The view changed: tiles draw again (unless only markup layers changed: they
 * are not page content), previews and thumbnails follow their key.
 */
function changed(docId: string, retile = true): void {
  patch(docId, (d) => ({ ...d, version: d.version + 1 }));
  const registry = hostStore.getState().registry;
  if (registry && retile) retileDocument(registry, docId);
  for (const fn of listeners) fn(docId);
}

const drawingOnly = (layers: readonly Layer[], ids: readonly number[]): boolean =>
  ids.some((id) => layers.some((l) => l.id === id && !isMarkupLayer(l)));

const switchListeners = new Set<Listener>();

/**
 * Called after the reader shows or hides layers (a switch, Hide Others, Show
 * them, Reset), not when a file's stored view is put back at open: a placed
 * measurement summary follows what is shown (M15-07, D-81).
 */
export function onReaderLayerSwitch(fn: Listener): () => void {
  switchListeners.add(fn);
  return () => {
    switchListeners.delete(fn);
  };
}

/** Shows or hides one layer (a view only, D-80). */
export function setLayerShown(docId: string, id: number, on: boolean): void {
  setLayersShown(docId, [id], on);
}

/** Shows or hides several layers at once (hide all / show all, hide others). */
export function setLayersShown(docId: string, ids: readonly number[], on: boolean): void {
  const d = docLayers(docId);
  if (!d.list) return;
  const layers = layersOf(docId, d);
  let next: Record<number, boolean> = { ...(d.switches ?? {}) };
  for (const id of ids) next = withSwitch(layers, next, id, on);
  patch(docId, (x) => ({ ...x, switches: next }));
  changed(docId, drawingOnly(layers, ids));
  for (const fn of switchListeners) fn(docId);
}

/** Reset: back to the file's default layers. */
export function resetLayers(docId: string): void {
  const d = docLayers(docId);
  if (!d.switches || Object.keys(d.switches).length === 0) return;
  patch(docId, (x) => ({ ...x, switches: {} }));
  changed(docId);
  for (const fn of switchListeners) fn(docId);
}

function historyOf(docId: string): ReturnType<HistoryCapability['forDocument']> | null {
  const registry = hostStore.getState().registry;
  if (!registry) return null;
  try {
    return capability<HistoryCapability>(registry, 'history').forDocument(docId);
  } catch {
    return null;
  }
}

/** Stages `states` as the file's default (null: takes it back), then reads the layers again. */
async function stageDefault(docId: string, states: Switches | null): Promise<void> {
  const shown = viewLayersOf(docId);
  try {
    await renderEngine().rpc.call('stageLayerDefault', { docId, states }).promise;
    documentStore.getState().markDirty(docId);
    patch(docId, (d) => ({ ...d, staged: states ? { ...states } : null }));
    await syncLive(docId);
    await loadLayers(docId, true);
    // The view stays as it was; its switches now count from the new default.
    const d = docLayers(docId);
    if (d.list && shown)
      patch(docId, (x) => ({ ...x, switches: rebase(layersOf(docId, d), shown) }));
    changed(docId);
  } catch (err) {
    recordError('layers.default', err);
    throw err;
  }
}

/**
 * Save as file's default (D-80): the layers as shown become the file's /D at
 * the next Ctrl+S, one undo step (rule 7: nothing is written now).
 */
export async function saveAsFileDefault(docId: string): Promise<void> {
  const d = docLayers(docId);
  if (!d.list) return;
  const after = effectiveStates(layersOf(docId, d), d.switches);
  const before = d.staged;
  const h = historyOf(docId);
  if (!h) {
    await stageDefault(docId, after);
    return;
  }
  const first: { p: Promise<void> | null } = { p: null };
  h.register(
    {
      execute: () => {
        const p = stageDefault(docId, after);
        first.p ??= p;
        p.catch(() => undefined);
      },
      undo: () => {
        void stageDefault(docId, before).catch(() => undefined);
      },
    },
    'layers',
  );
  await (first.p ?? Promise.resolve());
}

/** The document closed: forget its layers. */
documentStore.subscribe((s, prev) => {
  if (s.docs === prev.docs) return;
  const gone = Object.keys(layerViewStore.getState().docs).filter((id) => !(id in s.docs));
  if (gone.length === 0) return;
  for (const id of gone) {
    pendingStored.delete(id);
    loading.delete(id);
  }
  layerViewStore.setState((st) => {
    const docs = Object.fromEntries(Object.entries(st.docs).filter(([id]) => !gone.includes(id)));
    return { docs };
  });
});

/** Clear all local data: no document keeps its switches; each draws as the file has it. */
export function resetLayerViews(): void {
  pendingStored.clear();
  const switched = Object.entries(layerViewStore.getState().docs)
    .filter(([, d]) => d.switches !== null)
    .map(([id]) => id);
  for (const id of switched) {
    patch(id, (d) => ({ ...d, switches: null }));
    changed(id);
  }
}
