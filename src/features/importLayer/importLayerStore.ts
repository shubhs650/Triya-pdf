// Import as layer (M15-11, D-82, ADR-036 Amendment 2 decision 3): the dialog,
// the live placement on the page, and the later edits from the Layers pane.
//
//  - The dialog (Layers pane toolbar, Organize) picks the source (an open
//    document or a PDF file, kept in the Work worker while it is open), its
//    pages, the target pages, the layer and the look. OK starts the placement.
//  - Placement: a preview follows the pointer on the first target page until
//    a click puts it down; dragging moves it, the bar's numbers fine-tune it,
//    and Enter applies it to every target page as one undo step (the Work
//    worker builds, the Render worker applies: rules 1 and 2; capability
//    modify, rule 9). Escape cancels.
//  - "Move or resize imported content" (the layer's menu) brings the preview
//    back as a box and rewrites only the placement; "Delete layer" removes the
//    layer, its sub-layers and its content. Each is one undo step.
import { createStore, useStore } from 'zustand';
import { recordError } from '../../app/diagnostics';
import { documentStore } from '../../app/store/documentStore';
import { RpcError, isAbortError } from '../../engine/errors';
import { msg, t, type MessageKey } from '../../i18n';
import type { ImportZ, LayerChoice, Placement, Size, Tint } from '../../model/importLayer';
import { announceTransfer } from '../annotate/transfer/transferAnnounce';
import { docLayers, loadLayers } from '../layers/layerViewStore';
import {
  pagesStore,
  runTransfer,
  showPagesError,
  syncLive,
  transferBlocked,
} from '../pages/pageOps';
import { goToPage } from '../view/controller';
import { workClient } from '../view/host';

/** A source as the dialog has it: an open document, or a file kept in the Work worker. */
export type ImportSourceRef =
  | { kind: 'doc'; docId: string; name: string; pageCount: number }
  | { kind: 'file'; key: string; name: string; pageCount: number };

interface DialogState {
  docId: string | null;
  /** The file picked in this dialog (kept in the Work worker until the dialog or placement ends). */
  file: ImportSourceRef | null;
}

export const importDialog = createStore<DialogState>()(() => ({ docId: null, file: null }));

export const useImportDialog = <T>(sel: (s: DialogState) => T): T => useStore(importDialog, sel);

/** What an import places, besides where. */
export interface ImportSpec {
  source: ImportSourceRef;
  sourcePages: number[];
  targets: { page: number; source: number }[];
  z: ImportZ;
  opacity: number;
  tint: Tint;
  layer: LayerChoice;
}

export interface Placing {
  docId: string;
  /** A new import, or a later move of an import layer's content. */
  mode: 'new' | 'move';
  /** The page the preview is on. */
  page: number;
  /** The placed page's displayed size (points). */
  size: Size;
  place: Placement;
  /** Where the preview started (a move applies the change from here). */
  from: Placement;
  /** The preview follows the pointer until it is put down. */
  following: boolean;
  /** The source page drawn for the preview (a new import). */
  bitmap: ImageBitmap | null;
  /** Pages it goes on. */
  count: number;
  spec?: ImportSpec;
  /** The layer whose content moves. */
  layer?: number;
}

interface PlacingState {
  placing: Placing | null;
}

export const importPlacing = createStore<PlacingState>()(() => ({ placing: null }));

export const usePlacing = <T>(sel: (s: Placing | null) => T): T =>
  useStore(importPlacing, (s) => sel(s.placing));

let releaseHold: (() => void) | null = null;
let fileSeq = 0;
const WORK_COPY_WAIT_MS = 10_000;
/** The on-page preview's height in pixels. */
const PREVIEW_HEIGHT = 1400;

/** Why imports can't be changed now (null: they can). */
export function importBlocked(docId: string): MessageKey | null {
  return transferBlocked(docId, 'modify', msg('importLayer.restricted'));
}

function releaseFile(file: ImportSourceRef | null): void {
  if (file?.kind !== 'file') return;
  void workClient()
    .run('combineRelease', { keys: [file.key] })
    .promise.catch(() => undefined);
}

function letGo(): void {
  releaseHold?.();
  releaseHold = null;
}

/** Opens the dialog. */
export function openImportLayer(docId: string): void {
  const why = importBlocked(docId);
  if (why) {
    showPagesError(why);
    return;
  }
  cancelPlacing();
  releaseHold ??= workClient().hold();
  importDialog.setState({ docId, file: null });
}

/** Closes the dialog; a picked file is let go unless the placement goes on with it. */
export function closeImportLayer(keepFile = false): void {
  const { file } = importDialog.getState();
  importDialog.setState({ docId: null, file: null });
  if (!keepFile) {
    releaseFile(file);
    letGo();
  }
}

/** A PDF file picked in the dialog, kept in the Work worker. Throws a message key. */
export async function pickSourceFile(file: File): Promise<ImportSourceRef> {
  const before = importDialog.getState().file;
  const key = `import-${String(++fileSeq)}`;
  try {
    const facts = await workClient().run('combineSource', {
      key,
      bytes: await file.arrayBuffer(),
    }).promise;
    if (!facts.fullAccess) {
      releaseFile({ kind: 'file', key, name: '', pageCount: 0 });
      throw new ImportMessage(msg('importLayer.error.restricted'));
    }
    const ref: ImportSourceRef = { kind: 'file', key, name: file.name, pageCount: facts.pageCount };
    releaseFile(before);
    importDialog.setState({ file: ref });
    return ref;
  } catch (err) {
    if (err instanceof ImportMessage) throw err;
    if (err instanceof RpcError && err.code === 'pdfium:4')
      throw new ImportMessage(msg('importLayer.error.password'));
    throw new ImportMessage(msg('importLayer.error.unreadable'));
  }
}

/** A problem the dialog shows under the source. */
export class ImportMessage extends Error {
  readonly key: MessageKey;
  constructor(key: MessageKey) {
    super(key);
    this.key = key;
  }
}

const sourceArgs = (s: ImportSourceRef) => (s.kind === 'doc' ? { docId: s.docId } : { key: s.key });

/** One source page drawn `height` pixels high, and its displayed size. */
export async function sourcePreview(
  s: ImportSourceRef,
  page: number,
  height: number,
): Promise<{ bitmap: ImageBitmap; size: Size }> {
  if (s.kind === 'doc') await workClient().whenAdded(s.docId, WORK_COPY_WAIT_MS);
  return workClient().run('importPreview', { ...sourceArgs(s), page, height }).promise;
}

// ---- placing ------------------------------------------------------------------------

/** OK in the dialog: the preview of the first source page on the first target page. */
export async function startPlacing(
  docId: string,
  spec: ImportSpec,
  start: Placement,
): Promise<void> {
  const first = spec.targets[0];
  if (!first) return;
  const { bitmap, size } = await sourcePreview(
    spec.source,
    spec.sourcePages[first.source] ?? 0,
    PREVIEW_HEIGHT,
  );
  closeImportLayer(true);
  importPlacing.setState({
    placing: {
      docId,
      mode: 'new',
      page: first.page,
      size,
      place: start,
      from: start,
      following: true,
      bitmap,
      count: spec.targets.length,
      spec,
    },
  });
  goToPage(first.page);
}

export function updatePlace(p: Partial<Placement>, putDown = false): void {
  const cur = importPlacing.getState().placing;
  if (!cur) return;
  importPlacing.setState({
    placing: {
      ...cur,
      place: { ...cur.place, ...p },
      following: putDown ? false : cur.following,
    },
  });
}

/** Escape, Cancel: nothing changes. */
export function cancelPlacing(): void {
  const cur = importPlacing.getState().placing;
  if (!cur) return;
  importPlacing.setState({ placing: null });
  cur.bitmap?.close();
  releaseFile(cur.spec?.source ?? null);
  letGo();
}

const failed = (err: unknown, where: string): void => {
  if (isAbortError(err)) return;
  const code = (err as { code?: string }).code ?? '';
  recordError(where, err);
  showPagesError(
    code.startsWith('permission-denied')
      ? msg('importLayer.error.restricted')
      : msg('importLayer.failed'),
  );
};

/** Enter, Apply: the import (or the move) as one undo step. Resolves true when applied. */
export async function applyPlacing(): Promise<boolean> {
  const cur = importPlacing.getState().placing;
  if (!cur) return false;
  importPlacing.setState({ placing: null });
  cur.bitmap?.close();
  const { docId } = cur;
  try {
    let ok: boolean;
    if (cur.mode === 'new' && cur.spec) {
      const spec = cur.spec;
      if (spec.source.kind === 'doc') await syncLive(spec.source.docId);
      ok = await runTransfer(
        docId,
        msg('importLayer.applying'),
        async (progress, onCancel) => {
          const job = workClient().run(
            'importLayer',
            {
              docId,
              source: sourceArgs(spec.source),
              sourcePages: spec.sourcePages,
              targets: spec.targets,
              place: cur.place,
              z: spec.z,
              opacity: spec.opacity,
              tint: spec.tint,
              layer: spec.layer,
            },
            { onProgress: progress },
          );
          onCancel(() => {
            job.cancel();
          });
          const r = await job.promise;
          return { objects: r.objects, firstNew: r.firstNew, content: r.pages };
        },
        { capability: 'modify', restricted: msg('importLayer.restricted'), tag: 'importLayer' },
      );
      if (ok) announceTransfer(docId, t('importLayer.applied', { count: spec.targets.length }));
    } else {
      const layer = cur.layer ?? 0;
      ok = await runTransfer(
        docId,
        msg('importLayer.moving'),
        async () => {
          const r = await workClient().run('importMove', {
            docId,
            layer,
            from: cur.from,
            to: cur.place,
          }).promise;
          return { objects: r.objects, firstNew: r.firstNew, content: r.pages };
        },
        { capability: 'modify', restricted: msg('importLayer.restricted'), tag: 'importLayer' },
      );
      if (ok) announceTransfer(docId, t('importLayer.moved'));
    }
    return ok;
  } catch (err) {
    failed(err, 'importLayer.apply');
    return false;
  } finally {
    releaseFile(cur.spec?.source ?? null);
    letGo();
  }
}

/** The layer menu's Move or resize imported content: the preview as a box where it is now. */
export async function moveImportedContent(docId: string, layer: number): Promise<void> {
  const why = importBlocked(docId);
  if (why) {
    showPagesError(why);
    return;
  }
  try {
    await syncLive(docId);
    const { imports } = await workClient().run('importRead', { docId, layer }).promise;
    const first = imports[0];
    if (!first) {
      announceTransfer(docId, t('importLayer.noContent'));
      return;
    }
    cancelPlacing();
    importPlacing.setState({
      placing: {
        docId,
        mode: 'move',
        page: first.page,
        size: first.size,
        place: first.place,
        from: first.place,
        following: false,
        bitmap: null,
        count: new Set(imports.map((i) => i.page)).size,
        layer,
      },
    });
    goToPage(first.page);
  } catch (err) {
    failed(err, 'importLayer.read');
  }
}

/** The layer menu's Delete layer: the layer, its sub-layers and its content (one undo step). */
export async function deleteImportLayer(docId: string, layer: number): Promise<boolean> {
  try {
    const ok = await runTransfer(
      docId,
      msg('importLayer.deleting'),
      async () => {
        const r = await workClient().run('importDelete', { docId, layer }).promise;
        return { objects: r.objects, firstNew: r.firstNew, content: r.pages };
      },
      { capability: 'modify', restricted: msg('importLayer.restricted'), tag: 'importLayer' },
    );
    if (ok) announceTransfer(docId, t('importLayer.deleted'));
    return ok;
  } catch (err) {
    failed(err, 'importLayer.delete');
    return false;
  }
}

/**
 * After any page change of a document whose layers are read (an import, its
 * Undo and Redo, a page delete), the Layers pane reads them again.
 */
export function followLayerChanges(): () => void {
  let seen = pagesStore.getState().version;
  return pagesStore.subscribe((s) => {
    if (s.version === seen) return;
    const before = seen;
    seen = s.version;
    for (const [docId, v] of Object.entries(s.version))
      if (
        before[docId] !== v &&
        documentStore.getState().docs[docId] &&
        docLayers(docId).status === 'ready'
      )
        void loadLayers(docId, true).catch(() => undefined);
  });
}
