// Each open document's sheet names (M15-10, D-86), as the Work worker reads
// them from the current state: the page labels and the titles in Triya data.
// Read when something shows them (the status bar's page box, the thumbnails),
// and again after every page change (`pagesVersion`, an undo included). After
// a page insert, delete or move the names are written again in the same undo
// step (`followPageOps`): PDFium moves neither page labels nor our titles.
import { useEffect } from 'react';
import { createStore, useStore } from 'zustand';
import { recordError } from '../../app/diagnostics';
import { documentStore } from '../../app/store/documentStore';
import { isAbortError } from '../../engine/errors';
import type { PageInfo, PageOp } from '../../engine/renderApi';
import { t } from '../../i18n';
import { hasSheets, remapSheets, type SheetName } from '../../model/sheetNames';
import { pagesStore, pagesVersion, setPageOpFollower, syncLive } from '../pages/pageOps';
import { renderEngine, workClient } from '../view/host';

interface Loaded {
  names: SheetName[];
  /** The pages version they were read at. */
  version: number;
}

interface SheetState {
  docs: Record<string, Loaded>;
}

export const sheetStore = createStore<SheetState>()(() => ({ docs: {} }));

const WORK_COPY_WAIT_MS = 10_000;
const loads = new Map<string, Promise<SheetName[]>>();

/** Reads the names from the Work worker's copy (brought up to date first). */
function fetchNames(docId: string): Promise<SheetName[]> {
  let p = loads.get(docId);
  if (p) return p;
  const version = pagesVersion(docId);
  p = workClient()
    .whenAdded(docId, WORK_COPY_WAIT_MS)
    .then(() => syncLive(docId).catch(() => undefined))
    .then(() => workClient().run('readSheetNames', { docId }).promise)
    .then(({ names }) => {
      if (documentStore.getState().docs[docId] && pagesVersion(docId) === version)
        sheetStore.setState((s) => ({ docs: { ...s.docs, [docId]: { names, version } } }));
      return names;
    })
    .finally(() => loads.delete(docId));
  loads.set(docId, p);
  return p;
}

/** The names when they are current (null: not read yet, or the pages changed since). */
export function sheetNamesOf(docId: string): SheetName[] | null {
  const d = sheetStore.getState().docs[docId];
  return d?.version === pagesVersion(docId) ? d.names : null;
}

/** The names as they are now, read again when needed. */
export async function currentSheets(docId: string): Promise<SheetName[]> {
  return sheetNamesOf(docId) ?? fetchNames(docId);
}

/** Reads the names unless they are current (errors are recorded, never shown). */
export function loadSheets(docId: string): void {
  if (sheetNamesOf(docId) || loads.has(docId)) return;
  fetchNames(docId).catch((err: unknown) => {
    if (!isAbortError(err)) recordError('sheets.read', err);
  });
}

/**
 * A document's sheet names for the view (null while not read): the last
 * names read are shown until the new ones arrive after a page change.
 */
export function useSheetNames(docId: string | null | undefined): SheetName[] | null {
  const version = useStore(pagesStore, (s) => (docId ? (s.version[docId] ?? 0) : 0));
  const loaded = useStore(sheetStore, (s) => (docId ? s.docs[docId] : undefined));
  useEffect(() => {
    if (docId && loaded?.version !== version) loadSheets(docId);
  }, [docId, version, loaded?.version]);
  return loaded?.names ?? null;
}

/** One page's sheet name, null when it has none. */
export function useSheet(docId: string | null | undefined, page: number): SheetName | null {
  const names = useSheetNames(docId);
  const s = names?.[page];
  return s && (s.number !== '' || s.title !== '') ? s : null;
}

/** "P-101", "P-101 · Ground floor piping plan", or '' (for captions and tooltips). */
export function sheetText(s: SheetName | null | undefined): string {
  if (!s) return '';
  if (s.number && s.title) return t('sheets.numberTitle', { number: s.number, title: s.title });
  return s.number || s.title;
}

/** A page's sheet number, undefined when it has none. */
export const sheetNumber = (s: SheetName | null | undefined): string | undefined =>
  s?.number === '' ? undefined : s?.number;

/** Forget a closed document's names. */
export function dropSheets(docId: string): void {
  sheetStore.setState((s) =>
    docId in s.docs
      ? { docs: Object.fromEntries(Object.entries(s.docs).filter(([k]) => k !== docId)) }
      : s,
  );
}

// ------------------------------------------------------------------ after page operations

/** Operations that change which page is where (the others keep every page in place). */
const MOVES_PAGES: ReadonlySet<PageOp['kind']> = new Set([
  'delete',
  'insertBlank',
  'move',
  'import',
]);

/**
 * Keeps sheet names with their pages (ADR-036 Amendment 2 decision 6): the
 * names before the operation, then, after it, /PageLabels and the titles
 * written again for the new page order and applied in the same undo step.
 */
export function followPageOps(): () => void {
  return setPageOpFollower({
    before: async (docId, op) => {
      if (!MOVES_PAGES.has(op.kind)) return null;
      const names = await currentSheets(docId);
      return hasSheets(names) ? names : null;
    },
    after: async (docId, before, r): Promise<PageInfo[]> => {
      const names = remapSheets(before, r.map, r.pages.length);
      await syncLive(docId);
      const w = await workClient().run('writeSheetNames', { docId, names }).promise;
      const { pages } = await renderEngine().rpc.call('pagesApply', {
        docId,
        objects: w.objects,
        firstNew: w.firstNew,
        capability: 'assemble',
      }).promise;
      return pages;
    },
  });
}
