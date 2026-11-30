// Combine Files on the main thread (M15-09, D-84, ADR-036 decision 5): the
// dialog's list of sources — open documents, PDF files and images (one page
// each) — with a page range each, and the options. Files are read here (async
// I/O) and kept open in the Work worker while the dialog is open (its
// thumbnails and the combine read them there; the worker is held so it does
// not respawn meanwhile, and a source it lost is sent again). The combine runs
// in the Work worker with progress and Cancel (rules 1 and 2) and opens as a
// new unsaved tab; the files themselves are not changed.
import { createStore, useStore } from 'zustand';
import { documentStore, type DocumentMeta } from '../../app/store/documentStore';
import { isAbortError, RpcError } from '../../engine/errors';
import { format, msg, t } from '../../i18n';
import {
  baseName,
  COMBINE_DEFAULTS,
  COMBINE_MAX_SOURCES,
  fieldRenames,
  type CombineOptions,
  type FieldRename,
} from '../../model/combine';
import { IMAGE_HEADER_BYTES, looksLikeImage, readImageInfo } from '../../model/imageFile';
import { pickPdfFiles } from '../../storage/fileAccess';
import { showStatusToast } from '../snapshot/snapshot';
import { renderEngine, workClient } from '../view/host';
import { hasFullAccess, openResult, sourcePages } from './assemble';
import { runBusy, settleEdits, showPagesError } from './pageOps';

export type SourceKind = 'tab' | 'pdf' | 'image';

export interface CombineSource {
  /** Unique in the list; a file's key in the Work worker. */
  id: string;
  kind: SourceKind;
  name: string;
  /** An open document. */
  docId?: string;
  /** A file's bytes (kept to send again if the worker lost it). */
  bytes?: ArrayBuffer;
  status: 'opening' | 'ready' | 'password' | 'unreadable';
  wrongPassword: boolean;
  password?: string;
  pageCount: number;
  /** M4-Q2: pages may leave it (not encrypted, owner password, or no restrictions). */
  fullAccess: boolean;
  /** Top-level form field names (the rename list). */
  fields: string[];
  /** Page range text; empty = all pages. */
  range: string;
}

interface CombineState {
  open: boolean;
  sources: CombineSource[];
  options: CombineOptions;
  /** Sources left out because the list is full. */
  overflow: number;
}

export const combineStore = createStore<CombineState>()(() => ({
  open: false,
  sources: [],
  options: COMBINE_DEFAULTS,
  overflow: 0,
}));

export function useCombine<T>(selector: (s: CombineState) => T): T {
  return useStore(combineStore, selector);
}

let seq = 0;
let releaseHold: (() => void) | null = null;
/** The options of the last combine in this session. */
let lastOptions: CombineOptions = COMBINE_DEFAULTS;

const nextId = () => `combine-${String(++seq)}`;

function patch(id: string, change: Partial<CombineSource>): void {
  combineStore.setState((s) => ({
    sources: s.sources.map((x) => (x.id === id ? { ...x, ...change } : x)),
  }));
}

function append(list: CombineSource[]): CombineSource[] {
  const s = combineStore.getState();
  const room = Math.max(0, COMBINE_MAX_SOURCES - s.sources.length);
  const added = list.slice(0, room);
  combineStore.setState({
    sources: [...s.sources, ...added],
    overflow: s.overflow + (list.length - added.length),
  });
  return added;
}

/** Open documents that can be listed (document tabs, not a comparison's notes). */
export function openDocuments(): DocumentMeta[] {
  const s = documentStore.getState();
  return s.order
    .map((id) => s.docs[id]?.meta)
    .filter((m): m is DocumentMeta => m !== undefined && m.role !== 'notes');
}

/** Opens the dialog with the active document listed. */
export function openCombine(): void {
  if (combineStore.getState().open) return;
  releaseHold?.();
  releaseHold = workClient().hold();
  combineStore.setState({ open: true, sources: [], options: lastOptions, overflow: 0 });
  const active = documentStore.getState().activeId;
  const meta = active ? documentStore.getState().docs[active]?.meta : undefined;
  if (meta && meta.role !== 'notes') addTabs([meta.id]);
}

/** Closes the dialog; the files it kept in the worker are let go unless a combine still reads them. */
export function closeCombine(keepSources = false): void {
  const { sources } = combineStore.getState();
  combineStore.setState({ open: false, sources: [], overflow: 0 });
  if (!keepSources) release(sources);
}

function release(sources: readonly CombineSource[]): void {
  const keys = sources.filter((s) => s.kind !== 'tab').map((s) => s.id);
  if (keys.length)
    void workClient()
      .run('combineRelease', { keys })
      .promise.catch(() => undefined);
  releaseHold?.();
  releaseHold = null;
}

export function addTabs(docIds: readonly string[]): void {
  const docs = documentStore.getState().docs;
  const added = append(
    docIds.flatMap((docId) => {
      const meta = docs[docId]?.meta;
      if (!meta) return [];
      return [
        {
          id: nextId(),
          kind: 'tab' as const,
          name: meta.name,
          docId,
          status: 'ready' as const,
          wrongPassword: false,
          pageCount: meta.pageCount,
          fullAccess: hasFullAccess(meta),
          fields: [],
          range: '',
        },
      ];
    }),
  );
  for (const src of added) {
    if (!src.fullAccess || !src.docId) continue;
    void workClient()
      .run('combineFields', { docId: src.docId })
      .promise.then(({ fields }) => {
        patch(src.id, { fields });
      })
      .catch(() => undefined);
  }
}

/** PDF files and JPG or PNG images (opened, picked or dropped): each is read and opened in the worker. */
export async function addFiles(files: readonly File[]): Promise<void> {
  const list: CombineSource[] = [];
  for (const file of files) {
    const image = looksLikeImage(file);
    list.push({
      id: nextId(),
      kind: image ? 'image' : 'pdf',
      name: file.name,
      bytes: await file.arrayBuffer(),
      status: 'opening',
      wrongPassword: false,
      pageCount: 0,
      fullAccess: false,
      fields: [],
      range: '',
    });
  }
  const added = append(list);
  await Promise.all(added.map((src) => hold(src)));
}

export async function pickFiles(): Promise<void> {
  const picked = await pickPdfFiles(window, true);
  await addFiles(picked.map((p) => p.file));
}

/** Opens a file source in the worker (again, after it was lost, or with a password). */
async function hold(src: CombineSource, password?: string): Promise<boolean> {
  const bytes = src.bytes;
  if (!bytes) return false;
  if (src.kind === 'image') {
    // JPG and PNG only (the images route), read from the header before the worker sees it.
    const info = readImageInfo(new Uint8Array(bytes.slice(0, IMAGE_HEADER_BYTES)));
    if (!info) {
      patch(src.id, { status: 'unreadable' });
      return false;
    }
  }
  try {
    const facts = await workClient().run('combineSource', {
      key: src.id,
      bytes: bytes.slice(0),
      image: src.kind === 'image',
      ...(password === undefined ? {} : { password }),
    }).promise;
    patch(src.id, {
      status: 'ready',
      wrongPassword: false,
      ...(password === undefined ? {} : { password }),
      pageCount: facts.pageCount,
      fullAccess: facts.fullAccess,
      fields: facts.fields,
    });
    return true;
  } catch (err) {
    if (err instanceof RpcError && err.code === 'pdfium:4')
      patch(src.id, { status: 'password', wrongPassword: password !== undefined });
    else patch(src.id, { status: 'unreadable' });
    return false;
  }
}

export function unlock(id: string, password: string): void {
  const src = combineStore.getState().sources.find((s) => s.id === id);
  if (src) void hold(src, password);
}

/** A worker call on a kept source; the source is sent again once if the worker lost it. */
export async function onSource<T>(src: CombineSource, fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (!(err instanceof RpcError) || err.code !== 'combine-source-gone') throw err;
    if (!(await hold(src, src.password))) throw err;
    return fn();
  }
}

export function setRange(id: string, range: string): void {
  patch(id, { range });
}

export function moveSource(from: number, to: number): void {
  const list = combineStore.getState().sources;
  if (to < 0 || to >= list.length || from === to) return;
  const next = [...list];
  const [item] = next.splice(from, 1);
  if (item) next.splice(to, 0, item);
  combineStore.setState({ sources: next });
}

export function removeSource(id: string): void {
  const gone = combineStore.getState().sources.find((s) => s.id === id);
  combineStore.setState((s) => ({ sources: s.sources.filter((x) => x.id !== id) }));
  if (gone && gone.kind !== 'tab')
    void workClient()
      .run('combineRelease', { keys: [gone.id] })
      .promise.catch(() => undefined);
}

export function setOption(key: keyof CombineOptions, value: boolean): void {
  combineStore.setState((s) => ({ options: { ...s.options, [key]: value } }));
}

/** The pages each source gives (null: not ready, restricted, or a range that doesn't parse). */
export function pagesOf(src: CombineSource): number[] | null {
  if (src.status !== 'ready' || !src.fullAccess) return null;
  const r = sourcePages(src);
  return r.ok ? r.pages : null;
}

/** The renames the combine will make (shown before it runs). */
export function plannedRenames(sources: readonly CombineSource[]): FieldRename[] {
  return fieldRenames(sources.map((s) => s.fields));
}

/** Combines the listed sources; resolves the new tab's id (undefined: cancelled or failed). */
export async function runCombine(): Promise<string | undefined> {
  const { sources, options } = combineStore.getState();
  const planned = sources.map((src) => ({ src, pages: pagesOf(src) }));
  if (planned.length === 0 || planned.some((p) => !p.pages?.length)) return undefined;
  lastOptions = options;
  closeCombine(true);
  const parts = planned.map(({ src, pages }) => ({
    ...(src.kind === 'tab' && src.docId ? { docId: src.docId } : { key: src.id }),
    pages: pages ?? [],
    title: baseName(src.name),
  }));
  const busyDoc = documentStore.getState().activeId ?? '';
  try {
    const result = await runBusy(busyDoc, msg('pages.combining'), async (progress, onCancel) => {
      // Open documents give their pages with every unsaved change (markups too).
      for (const src of sources) {
        if (src.kind !== 'tab' || !src.docId) continue;
        await settleEdits(src.docId);
        const { tail } = await renderEngine().rpc.call('snapshotTail', { docId: src.docId })
          .promise;
        await workClient().setLive(src.docId, tail);
      }
      let job: { cancel(): void } | null = null;
      onCancel(() => {
        job?.cancel();
      });
      const once = () => {
        const j = workClient().run('combine', { parts, options }, { onProgress: progress });
        job = j;
        return j.promise;
      };
      try {
        return await once();
      } catch (err) {
        if (!(err instanceof RpcError) || err.code !== 'combine-source-gone') throw err;
        // The worker was replaced: send the files again, then once more.
        for (const src of sources) if (src.kind !== 'tab') await hold(src, src.password);
        return await once();
      }
    });
    const total = parts.reduce((n, p) => n + p.pages.length, 0);
    const id = await openResult(
      t('combine.fileName', { count: total, n: format.number(total, 0) }),
      result.bytes,
    );
    if (id && result.renamed.length)
      showStatusToast(
        id,
        t('combine.renamedToast', {
          count: result.renamed.length,
          n: format.number(result.renamed.length, 0),
        }),
        true,
      );
    return id;
  } catch (err) {
    if (!isAbortError(err)) showPagesError(msg('pages.failed'));
    return undefined;
  } finally {
    release(sources);
  }
}
