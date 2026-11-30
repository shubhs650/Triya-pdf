// Organize › Page Marks (M15-12, D-86, ADR-036 Amendment 2 decision 4): the
// dialog's state, the document's stored marks, and the changes, each one undo
// step (capability modify, rule 9): Apply a kind, Update (the fields drawn
// again with today's date and the file name), Remove. After a page insert,
// delete or move the fields are drawn again in the same undo step as the
// operation, with a short note (`followPageOps`).
import { createStore, useStore } from 'zustand';
import { recordError } from '../../app/diagnostics';
import { documentStore } from '../../app/store/documentStore';
import { isAbortError } from '../../engine/errors';
import type { PageInfo, PageOp } from '../../engine/renderApi';
import { format, msg, t, type MessageKey } from '../../i18n';
import {
  defaultSet,
  remapPages,
  type DefaultWords,
  type MarkKind,
  type MarkSet,
} from '../../model/pageMarks';
import type { MarkWords } from '../../workers/work/pageMarks';
import { metaCan } from '../../app/store/capabilities';
import { announceTransfer } from '../annotate/transfer/transferAnnounce';
import {
  runTransfer,
  setPageOpFollower,
  showPagesError,
  syncLive,
  transferBlocked,
} from '../pages/pageOps';
import { renderEngine, workClient } from '../view/host';

export interface StoredState {
  sets: MarkSet[];
  /** A PNG object URL of each stored image (the dialog's preview). */
  images: Partial<Record<MarkKind, string>>;
}

interface DialogState {
  docId: string | null;
  kind: MarkKind;
  /** The document's marks as read when the dialog opened (null while reading). */
  stored: StoredState | null;
}

export const pageMarksDialog = createStore<DialogState>()(() => ({
  docId: null,
  kind: 'headerFooter',
  stored: null,
}));

export const usePageMarksDialog = <T>(sel: (s: DialogState) => T): T =>
  useStore(pageMarksDialog, sel);

/** The kind the Page Marks button opens (the last one used this session). */
let lastKind: MarkKind = 'headerFooter';

const WORK_COPY_WAIT_MS = 10_000;

/** The default texts of a new mark, in the app's language (rule 11). */
export const defaultWords = (): DefaultWords => ({
  pageNumbers: t('pageMarks.default.pageNumbers'),
  watermark: t('pageMarks.default.watermark'),
});

/** A new set of `kind` with the app's default words. */
export const newSet = (kind: MarkKind): MarkSet => defaultSet(kind, defaultWords());

/** Why page marks can't be changed now (null: they can). */
export function pageMarksBlocked(docId: string): MessageKey | null {
  return transferBlocked(docId, 'modify', msg('pageMarks.restricted'));
}

function revokeImages(st: StoredState | null): void {
  for (const url of Object.values(st?.images ?? {})) if (url) URL.revokeObjectURL(url);
}

/** The document's marks, read from the Work worker's copy (brought up to date first). */
export async function readStoredMarks(docId: string): Promise<{
  sets: MarkSet[];
  date: string;
  file: string;
  images: Partial<Record<MarkKind, ArrayBuffer>>;
}> {
  await workClient().whenAdded(docId, WORK_COPY_WAIT_MS);
  await syncLive(docId);
  return workClient().run('readPageMarks', { docId }).promise;
}

/** Opens the dialog on `kind` (the last kind used when none is given). */
export async function openPageMarks(docId: string, kind: MarkKind = lastKind): Promise<void> {
  const why = pageMarksBlocked(docId);
  if (why) {
    showPagesError(why);
    return;
  }
  lastKind = kind;
  revokeImages(pageMarksDialog.getState().stored);
  pageMarksDialog.setState({ docId, kind, stored: null });
  try {
    const r = await readStoredMarks(docId);
    const images: Partial<Record<MarkKind, string>> = {};
    for (const [k, buf] of Object.entries(r.images) as [MarkKind, ArrayBuffer][])
      images[k] = URL.createObjectURL(new Blob([buf], { type: 'image/png' }));
    if (pageMarksDialog.getState().docId !== docId) {
      revokeImages({ sets: [], images });
      return;
    }
    pageMarksDialog.setState({ stored: { sets: r.sets, images } });
  } catch (err) {
    if (!isAbortError(err)) recordError('pageMarks.read', err);
    if (pageMarksDialog.getState().docId === docId)
      pageMarksDialog.setState({ stored: { sets: [], images: {} } });
  }
}

export function closePageMarks(): void {
  revokeImages(pageMarksDialog.getState().stored);
  pageMarksDialog.setState({ docId: null, stored: null });
}

/** The words written into the file (layer names, the heading, today and the file name). */
function markWords(docId: string): MarkWords {
  const name = documentStore.getState().docs[docId]?.meta.name ?? '';
  return {
    heading: t('pageMarks.layer.heading'),
    layers: {
      headerFooter: t('pageMarks.layer.headerFooter'),
      pageNumbers: t('pageMarks.layer.pageNumbers'),
      watermark: t('pageMarks.layer.watermark'),
    },
    date: format.date(new Date()),
    file: name,
  };
}

/**
 * Writes `sets` (every kind the document keeps) as one undo step. `picked`:
 * images chosen now, by kind. Resolves true when applied.
 */
async function writeSets(
  docId: string,
  sets: MarkSet[],
  picked: Partial<Record<MarkKind, Blob>>,
  refresh: boolean,
  label: MessageKey,
): Promise<boolean> {
  const images: Partial<Record<MarkKind, ArrayBuffer>> = {};
  for (const [k, blob] of Object.entries(picked) as [MarkKind, Blob][])
    images[k] = await blob.arrayBuffer();
  return runTransfer(
    docId,
    label,
    async (progress, onCancel) => {
      const job = workClient().run(
        'writePageMarks',
        // A structured copy of the images: a retry after `transfer-stale` sends them again.
        { docId, sets, words: markWords(docId), images, refresh },
        { onProgress: progress },
      );
      onCancel(() => {
        job.cancel();
      });
      const r = await job.promise;
      return { objects: r.objects, firstNew: r.firstNew, content: r.pages };
    },
    { capability: 'modify', restricted: msg('pageMarks.restricted'), tag: 'pageMarks' },
  );
}

function failed(err: unknown): void {
  if (isAbortError(err)) return;
  const code = (err as { code?: string }).code;
  recordError('pageMarks.write', err);
  showPagesError(code === 'marks-image' ? msg('pageMarks.imageFailed') : msg('pageMarks.failed'));
}

/** Apply in the dialog: `set` replaces the document's set of its kind. */
export async function applyPageMarks(
  docId: string,
  set: MarkSet,
  picked: Blob | null,
): Promise<boolean> {
  try {
    const { sets } = await readStoredMarks(docId);
    const next = [...sets.filter((s) => s.kind !== set.kind), set];
    const ok = await writeSets(
      docId,
      next,
      picked ? { [set.kind]: picked } : {},
      true,
      msg('pageMarks.applying'),
    );
    if (ok) announceTransfer(docId, t('pageMarks.applied'));
    return ok;
  } catch (err) {
    failed(err);
    return false;
  }
}

/** Remove in the dialog (one kind) or from the menu (every kind). */
export async function removePageMarks(docId: string, kind?: MarkKind): Promise<boolean> {
  try {
    const { sets } = await readStoredMarks(docId);
    if (!sets.length || (kind && !sets.some((s) => s.kind === kind))) {
      announceTransfer(docId, t('pageMarks.none'));
      return false;
    }
    const next = kind ? sets.filter((s) => s.kind !== kind) : [];
    const ok = await writeSets(docId, next, {}, false, msg('pageMarks.removing'));
    if (ok) announceTransfer(docId, t('pageMarks.removed'));
    return ok;
  } catch (err) {
    failed(err);
    return false;
  }
}

/** Update: every mark drawn again, with today's date, the file name and the sheet names now. */
export async function updatePageMarks(docId: string): Promise<boolean> {
  try {
    const { sets } = await readStoredMarks(docId);
    if (!sets.length) {
      announceTransfer(docId, t('pageMarks.none'));
      return false;
    }
    const ok = await writeSets(docId, sets, {}, true, msg('pageMarks.updating'));
    if (ok) announceTransfer(docId, t('pageMarks.updated'));
    return ok;
  } catch (err) {
    failed(err);
    return false;
  }
}

// ------------------------------------------------------------------ after page operations

interface NoteState {
  docId: string | null;
}

/** The short note after a page operation drew the marks again. */
export const pageMarksNote = createStore<NoteState>()(() => ({ docId: null }));
let noteTimer: ReturnType<typeof setTimeout> | undefined;
const NOTE_MS = 6000;

export function showMarksNote(docId: string): void {
  clearTimeout(noteTimer);
  pageMarksNote.setState({ docId });
  noteTimer = setTimeout(closeMarksNote, NOTE_MS);
}

export function closeMarksNote(): void {
  clearTimeout(noteTimer);
  pageMarksNote.setState({ docId: null });
}

/** Operations that change which page is where, or how many pages there are. */
const MOVES_PAGES: ReadonlySet<PageOp['kind']> = new Set([
  'delete',
  'insertBlank',
  'move',
  'import',
]);

/**
 * Keeps the marks right after a page insert, delete or move (ADR-036 decision
 * 7, D-86): the marks before the operation, then, after it (and after the
 * sheet names were written again), each kind's pages follow their sheets and
 * every field is drawn again, in the same undo step.
 */
export function followPageOps(): () => void {
  return setPageOpFollower<MarkSet[]>({
    order: 1,
    before: async (docId, op) => {
      if (!MOVES_PAGES.has(op.kind)) return null;
      const meta = documentStore.getState().docs[docId]?.meta;
      // A file whose marks may not be changed keeps them as they are (rule 9).
      if (!meta || !metaCan(meta, 'modify')) return null;
      const { sets } = await readStoredMarks(docId);
      return sets.length ? sets : null;
    },
    after: async (docId, before, r): Promise<{ pages: PageInfo[]; content: number[] }> => {
      const sets = before.map((s) => ({ ...s, pages: remapPages(s.pages, r.map) }));
      await syncLive(docId);
      const w = await workClient().run('writePageMarks', {
        docId,
        sets,
        words: markWords(docId),
        images: {},
        refresh: false,
      }).promise;
      const { pages } = await renderEngine().rpc.call('pagesApply', {
        docId,
        objects: w.objects,
        firstNew: w.firstNew,
        capability: 'modify',
      }).promise;
      if (!w.pages.length) return { pages, content: [] };
      showMarksNote(docId);
      // Every page's drawing may have changed (the total): the viewer redraws them.
      return { pages, content: pages.map((_, i) => i) };
    },
  });
}
