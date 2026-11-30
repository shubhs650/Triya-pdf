// Combine Files sources in the Work worker (M15-09, D-84): the PDF files and
// images the dialog lists stay open here while it is open (their thumbnails
// and the combine read them without sending the bytes again), and are closed
// when it closes. An image becomes a one-page PDF on Images to PDF's route.
// Thumbnails are small PDFium renders with the annotations (rule 1).
import type { PdfiumNative } from '@embedpdf/engines/pdfium';
import type { PdfDocumentObject } from '@embedpdf/models';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { RpcError } from '../../engine/errors';
import { PdfString, isDict, type PdfValue } from '../../model/pdf/objects';
import { PdfReader, type Inflate } from '../../model/pdf/reader';
import { docPtrOf, rawCall } from '../render/pdfium';
import { FPDF_NO_INCREMENTAL, saveWithFlags } from '../render/save/writer';
import { fullAccess } from './assemble';
import { imagesToPdf } from './imagesPdf';
import type { JobSlice } from './scheduler';

const FPDF_ANNOT = 0x01;
const FPDF_REVERSE_BYTE_ORDER = 0x10; // RGBA, as ImageData wants
const FPDFBitmap_BGRA = 4;
const WHITE = 0xffffffff;
/** A thumbnail is at most this many times as wide as it is high (a long strip drawing). */
const MAX_ASPECT = 4;
export const MAX_THUMB_HEIGHT = 256;

export interface SourceFacts {
  pageCount: number;
  fullAccess: boolean;
  /** Top-level form field names, in /Fields order (for the rename list). */
  fields: string[];
}

interface Held {
  doc: PdfDocumentObject;
  /** The bytes the object reader reads (PDFium's full save when ours can't read the file). */
  bytes: Uint8Array;
  password: string | undefined;
}

const held = new Map<string, Held>();
let seq = 0;

/** The source held under `key`, or a code the caller answers by sending it again. */
export function heldSource(key: string): Held {
  const h = held.get(key);
  if (!h) throw new RpcError('combine-source-gone', 'The source is no longer open');
  return h;
}

/** Top-level field names of the document `reader` reads. */
export async function topFieldNames(reader: PdfReader): Promise<string[]> {
  const root = await reader.resolve(reader.trailer.get('Root'));
  const form = isDict(root) ? await reader.resolve(root.get('AcroForm')) : undefined;
  const fields = isDict(form) ? await reader.resolve(form.get('Fields')) : undefined;
  const out: string[] = [];
  if (!Array.isArray(fields)) return out;
  for (const f of fields.slice(0, 10_000)) {
    const d: PdfValue | undefined = await reader.resolve(f);
    const t = isDict(d) ? await reader.resolve(d.get('T')) : undefined;
    if (t instanceof PdfString) out.push(t.text());
  }
  return out;
}

/** A reader of the document's bytes; PDFium's rewrite when our reader refuses the file. */
export async function readerFor(
  mod: WrappedPdfiumModule,
  docPtr: number,
  bytes: Uint8Array,
  password: string | undefined,
  inflate: Inflate,
): Promise<{ reader: PdfReader; bytes: Uint8Array }> {
  const opts = password === undefined ? {} : { password };
  try {
    const reader = await PdfReader.open(bytes, inflate, opts);
    await reader.pages();
    if (reader.readable) return { reader, bytes };
  } catch {
    // A damaged file PDFium repaired on open: read its rewrite instead.
  }
  const rewritten = saveWithFlags(mod, docPtr, FPDF_NO_INCREMENTAL);
  const reader = await PdfReader.open(rewritten, inflate, opts);
  if (!reader.readable) throw new RpcError('pdfium:4', 'The file could not be decrypted');
  return { reader, bytes: rewritten };
}

/** Opens and keeps a PDF file or image (`image`: JPG or PNG bytes) under `key`. */
export async function holdSource(
  mod: WrappedPdfiumModule,
  native: PdfiumNative,
  inflate: Inflate,
  slice: JobSlice,
  req: { key: string; bytes: ArrayBuffer; password?: string; image?: boolean },
): Promise<SourceFacts> {
  releaseSources(native, [req.key]);
  const raw = req.image
    ? await imagesToPdf(
        mod,
        { images: [req.bytes], size: 'fit', margin: false },
        slice,
        () => undefined,
      )
    : new Uint8Array(req.bytes);
  const doc = await native
    .openDocumentBuffer(
      { id: `combine-${String(++seq)}`, content: raw.slice().buffer },
      req.password === undefined ? {} : { password: req.password },
    )
    .toPromise()
    .catch((err: unknown) => {
      const e = err as { code?: unknown; reason?: { code?: unknown } };
      const code = e.reason?.code ?? e.code;
      throw new RpcError(`pdfium:${String(typeof code === 'number' ? code : 0)}`, 'Not opened');
    });
  try {
    const ptr = docPtrOf(native, doc.id);
    const access = fullAccess(mod, ptr);
    const { reader, bytes } = await readerFor(mod, ptr, raw, req.password, inflate);
    held.set(req.key, { doc, bytes, password: req.password });
    return {
      pageCount: doc.pageCount,
      fullAccess: access,
      fields: access ? await topFieldNames(reader) : [],
    };
  } catch (err) {
    await native.closeDocument(doc).toPromise();
    throw err;
  }
}

export function releaseSources(native: PdfiumNative, keys: readonly string[]): void {
  for (const key of keys) {
    const h = held.get(key);
    if (!h) continue;
    held.delete(key);
    void native.closeDocument(h.doc).toPromise();
  }
}

/** One page as a thumbnail `height` pixels high, annotations drawn, RGBA. */
export function renderThumb(
  mod: WrappedPdfiumModule,
  docPtr: number,
  pageIndex: number,
  height: number,
): ImageData {
  const page = rawCall(mod, 'FPDF_LoadPage', docPtr, pageIndex);
  if (!page) throw new RpcError('page-not-loaded', 'The page could not be loaded');
  const h = Math.max(8, Math.min(MAX_THUMB_HEIGHT, Math.round(height)));
  try {
    const pw = rawCall(mod, 'FPDF_GetPageWidthF', page);
    const ph = rawCall(mod, 'FPDF_GetPageHeightF', page);
    const w = Math.max(1, Math.min(h * MAX_ASPECT, Math.round((pw / Math.max(ph, 1)) * h)));
    const bmp = rawCall(mod, 'FPDFBitmap_CreateEx', w, h, FPDFBitmap_BGRA, 0, 0);
    if (!bmp) throw new RpcError('thumb-memory', 'The thumbnail could not be made');
    try {
      rawCall(mod, 'FPDFBitmap_FillRect', bmp, 0, 0, w, h, WHITE);
      rawCall(
        mod,
        'FPDF_RenderPageBitmap',
        bmp,
        page,
        0,
        0,
        w,
        h,
        0,
        FPDF_ANNOT | FPDF_REVERSE_BYTE_ORDER,
      );
      const buf = rawCall(mod, 'FPDFBitmap_GetBuffer', bmp);
      const stride = rawCall(mod, 'FPDFBitmap_GetStride', bmp);
      const heap = (mod.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
      const rgba = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++)
        rgba.set(heap.subarray(buf + y * stride, buf + y * stride + w * 4), y * w * 4);
      return new ImageData(rgba, w, h);
    } finally {
      rawCall(mod, 'FPDFBitmap_Destroy', bmp);
    }
  } finally {
    rawCall(mod, 'FPDF_ClosePage', page);
  }
}
