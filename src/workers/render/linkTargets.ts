// Link targets EmbedPDF 2.15.1 gets wrong or can't write (M15-06, D-83).
// Installed in both workers, like the leader readback: the Work worker lists
// every annotation for the plugin, the Render worker reads a page's links for
// the link layer and writes every edit.
//
// - A link to another PDF (/GoToR) reads as a jump to that page of *this*
//   document (FPDFLink_GetDest answers for the remote action too): the action
//   is read first, with the other file's name (`file`, model/links/linkTypes).
// - Writing a /GoToR target fails in the engine: it is written here from the
//   fork's EPDFAction_CreateRemoteGoToDest.
// - A target the engine can't write again (a script, a jump to a page that no
//   longer exists) failed every later edit of the link, a move included: the
//   link keeps the action it has.
// - /H (highlight mode) and a /Dest name are read; /H is written by the save
//   (a staged patch: PDFium has no call that writes a name), so `staged`
//   gives the value staged since the last read.
// - A border given only by the older /Border array read as none; its width
//   comes from /Border now, so an edit's /BS keeps it.
import {
  PdfActionType,
  PdfAnnotationBorderStyle,
  PdfZoomMode,
  type PdfDestinationObject,
  type PdfLinkTarget,
} from '@embedpdf/models';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { isHighlight, remoteFile, type RemoteGotoAction } from '../../model/links/linkTypes';
import { rawCall, withWideString } from './pdfium';

/** PDFium's PDFACTION_REMOTEGOTO. */
const REMOTE_GOTO = 2;

interface Heap {
  wasmExports: { malloc(n: number): number; free(p: number): void };
  getValue(ptr: number, t: 'float'): number;
  UTF8ToString(ptr: number): string;
}

interface LinkNative {
  readPdfAction?: (docPtr: number, actionPtr: number) => unknown;
  readPdfLinkAnnoTarget?: (
    docPtr: number,
    getActionPtr: () => number,
    getDestinationPtr: () => number,
  ) => unknown;
  readPdfLinkAnno?: (
    doc: { id: string },
    page: { index: number },
    docPtr: number,
    annotationPtr: number,
    index: number,
  ) => unknown;
  applyLinkTarget?: (docPtr: number, annotationPtr: number, target: PdfLinkTarget) => boolean;
  readPdfDestination?: (docPtr: number, destPtr: number) => PdfDestinationObject;
  getAnnotString?: (annotationPtr: number, key: string) => string | undefined;
}

/** The value staged for an annotation key since the file was read (the Render worker's patches). */
export type StagedValue = (docId: string, pageIndex: number, id: string, key: string) => unknown;

function filePath(mod: WrappedPdfiumModule, action: number): string {
  const heap = mod.pdfium as unknown as Heap;
  const n = rawCall(mod, 'FPDFAction_GetFilePath', action, 0, 0);
  if (n <= 1) return '';
  const buf = heap.wasmExports.malloc(n);
  try {
    rawCall(mod, 'FPDFAction_GetFilePath', action, buf, n);
    return heap.UTF8ToString(buf);
  } finally {
    heap.wasmExports.free(buf);
  }
}

const FIT_PAGE: PdfDestinationObject = {
  pageIndex: 0,
  zoom: { mode: PdfZoomMode.FitPage },
  view: [],
};

/** The width of a /Border array (its third number), or null without one. */
function borderWidth(mod: WrappedPdfiumModule, annot: number): number | null {
  if (!rawCall(mod, 'FPDFAnnot_HasKey', annot, 'Border')) return null;
  const heap = mod.pdfium as unknown as Heap;
  const buf = heap.wasmExports.malloc(12);
  try {
    if (!rawCall(mod, 'FPDFAnnot_GetBorder', annot, buf, buf + 4, buf + 8)) return null;
    const w = heap.getValue(buf + 8, 'float');
    return Number.isFinite(w) && w >= 0 ? w : null;
  } finally {
    heap.wasmExports.free(buf);
  }
}

/** A /GoToR destination: the other file's page, whole or at a spot. */
function remoteDest(mod: WrappedPdfiumModule, docPtr: number, a: RemoteGotoAction): number {
  const page = Math.max(0, Math.floor(a.destination.pageIndex));
  const zoom = a.destination.zoom;
  if (zoom.mode === PdfZoomMode.XYZ) {
    const { x, y, zoom: z } = zoom.params;
    return rawCall(mod, 'EPDFDest_CreateRemoteXYZ', docPtr, page, 1, x, 1, y, z > 0 ? 1 : 0, z);
  }
  const heap = mod.pdfium as unknown as Heap;
  const params = heap.wasmExports.malloc(16);
  try {
    return rawCall(mod, 'EPDFDest_CreateRemoteView', docPtr, page, PdfZoomMode.FitPage, params, 0);
  } finally {
    heap.wasmExports.free(params);
  }
}

/** Writes a /GoToR action on the link. */
function writeRemote(
  mod: WrappedPdfiumModule,
  docPtr: number,
  annot: number,
  a: RemoteGotoAction,
): boolean {
  const name = a.file.trim();
  if (!name) return false;
  const dest = remoteDest(mod, docPtr, a);
  if (!dest) return false;
  const action = withWideString(mod, name, (p) =>
    rawCall(mod, 'EPDFAction_CreateRemoteGoToDest', docPtr, p, dest),
  );
  return action !== 0 && !!rawCall(mod, 'EPDFAnnot_SetAction', annot, action);
}

/** Whether the link already has a target of its own (/A or /Dest). */
const hasTarget = (mod: WrappedPdfiumModule, annot: number): boolean =>
  !!rawCall(mod, 'FPDFAnnot_HasKey', annot, 'A') ||
  !!rawCall(mod, 'FPDFAnnot_HasKey', annot, 'Dest');

export function installLinkTargets(
  mod: WrappedPdfiumModule,
  native: unknown,
  staged?: StagedValue,
): void {
  const n = native as LinkNative;
  const readAction = n.readPdfAction?.bind(n);
  const readTarget = n.readPdfLinkAnnoTarget?.bind(n);
  const readLink = n.readPdfLinkAnno?.bind(n);
  const apply = n.applyLinkTarget?.bind(n);
  const readDest = n.readPdfDestination?.bind(n);
  if (!readAction || !readTarget || !readLink || !apply || !readDest) return;

  n.readPdfAction = (docPtr, actionPtr) => {
    if (rawCall(mod, 'FPDFAction_GetType', actionPtr) !== REMOTE_GOTO)
      return readAction(docPtr, actionPtr);
    const destPtr = rawCall(mod, 'FPDFAction_GetDest', docPtr, actionPtr);
    const destination = destPtr ? readDest(docPtr, destPtr) : FIT_PAGE;
    const action: RemoteGotoAction = {
      type: PdfActionType.RemoteGoto,
      // A remote destination's page is a number, never a page of this file.
      destination: destination.pageIndex >= 0 ? destination : { ...destination, pageIndex: 0 },
      file: filePath(mod, actionPtr),
    };
    return action;
  };

  n.readPdfLinkAnnoTarget = (docPtr, getActionPtr, getDestinationPtr) => {
    const actionPtr = getActionPtr();
    if (actionPtr && rawCall(mod, 'FPDFAction_GetType', actionPtr) === REMOTE_GOTO)
      return { type: 'action', action: n.readPdfAction?.(docPtr, actionPtr) };
    return readTarget(docPtr, getActionPtr, getDestinationPtr);
  };

  n.readPdfLinkAnno = (doc, page, docPtr, annot, index) => {
    const out = readLink(doc, page, docPtr, annot, index) as Record<string, unknown> | undefined;
    if (!out) return out;
    const id = typeof out['id'] === 'string' ? out['id'] : null;
    const h =
      (id ? staged?.(doc.id, page.index, id, 'H') : undefined) ?? n.getAnnotString?.(annot, 'H');
    if (isHighlight(h)) out['highlight'] = h;
    const dest = n.getAnnotString?.(annot, 'Dest');
    if (dest) out['destName'] = dest;
    if (!rawCall(mod, 'FPDFAnnot_HasKey', annot, 'BS')) {
      const w = borderWidth(mod, annot);
      if (w !== null) {
        out['strokeWidth'] = w;
        out['strokeStyle'] = PdfAnnotationBorderStyle.SOLID;
      }
    }
    return out;
  };

  n.applyLinkTarget = (docPtr, annot, target) => {
    const remote = remoteFile(target);
    if (remote) return writeRemote(mod, docPtr, annot, remote);
    if (apply(docPtr, annot, target)) return true;
    // A target the engine can't write again (a script, a page since deleted):
    // the link keeps the one it has, so moving it still works.
    return hasTarget(mod, annot);
  };
}
