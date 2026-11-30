// Sheet names in the Work worker (M15-10, D-86, ADR-036 Amendment 2 decision
// 6): read from the document's current state (the file, its saved tail and
// the live section, synced first), written as whole objects the Render worker
// joins with `pagesApply` (one undo step, one incremental revision), and the
// text inside a title-block box read on every page.
//
// Reading: each page's label from /PageLabels (our own number-tree reader,
// so the reader of the current bytes is the only source) and our stored
// entries from the catalog's Triya data (model/sheetNames.ts).
// Writing: the catalog (its /PieceInfo) and /PageLabels, in the catalog or in
// the object that already holds the tree. In an encrypted document strings are
// encrypted with each object's key, as bookmark editing does.
import type { PdfiumNative } from '@embedpdf/engines/pdfium';
import type { PdfDocumentObject } from '@embedpdf/models';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { RpcError } from '../../engine/errors';
import {
  isDict,
  PdfRef,
  serializeIndirect,
  type PdfDict,
  type PdfValue,
} from '../../model/pdf/objects';
import type { PdfReader } from '../../model/pdf/reader';
import {
  APP_KEY,
  SHEETS_KEY,
  boxOnPage,
  cleanSheet,
  cleanText,
  clipBox,
  labelsOf,
  mergeSheets,
  numberTree,
  pdfDate,
  pieceInfoWith,
  rangeOf,
  rangesFor,
  readStored,
  storedValue,
  MAX_NUMBER,
  MAX_TITLE,
  type LabelRange,
  type PageBox,
  type SheetName,
  type Size,
} from '../../model/sheetNames';
import type { ExtraObject } from '../render/save/narrowTail';
import { acquirePage, rawCall } from '../render/pdfium';

/** Number-tree depth and size limits (a hostile file never loops or explodes). */
const MAX_DEPTH = 32;
const MAX_RANGES = 100_000;

async function catalogOf(reader: PdfReader): Promise<{ num: number; gen: number; dict: PdfDict }> {
  const ref = reader.trailer.get('Root');
  if (!(ref instanceof PdfRef)) throw new Error('no catalog');
  const dict = await reader.get(ref);
  if (!isDict(dict)) throw new Error('no catalog');
  const e = reader.xref.get(ref.num);
  return { num: ref.num, gen: e?.type === 1 ? e.gen : 0, dict };
}

/** The ranges of a /PageLabels number tree (leaves /Nums, nodes /Kids). */
export async function readRanges(
  reader: PdfReader,
  tree: PdfValue | undefined,
): Promise<LabelRange[] | null> {
  const root = await reader.resolve(tree);
  if (!isDict(root)) return null;
  const out: LabelRange[] = [];
  const seen = new Set<number>();
  const walk = async (v: PdfValue | undefined, depth: number): Promise<void> => {
    if (depth > MAX_DEPTH || out.length > MAX_RANGES) return;
    if (v instanceof PdfRef) {
      if (seen.has(v.num)) return;
      seen.add(v.num);
    }
    const node = await reader.resolve(v);
    if (!isDict(node)) return;
    const nums = await reader.resolve(node.get('Nums'));
    if (Array.isArray(nums))
      for (let i = 0; i + 1 < nums.length && out.length <= MAX_RANGES; i += 2) {
        const key = nums[i];
        const d = await reader.resolve(nums[i + 1]);
        if (typeof key === 'number' && Number.isInteger(key) && key >= 0 && isDict(d))
          out.push(rangeOf(key, d));
      }
    const kids = await reader.resolve(node.get('Kids'));
    if (Array.isArray(kids)) for (const k of kids) await walk(k, depth + 1);
  };
  await walk(tree, 0);
  return out;
}

/** Our stored sheets in the catalog's /PieceInfo (null: none). */
async function storedOf(reader: PdfReader, catalog: PdfDict): Promise<SheetName[] | null> {
  const piece = await reader.resolve(catalog.get('PieceInfo'));
  if (!isDict(piece)) return null;
  const app = await reader.resolve(piece.get(APP_KEY));
  if (!isDict(app)) return null;
  const priv = await reader.resolve(app.get('Private'));
  if (!isDict(priv)) return null;
  const sheets = await reader.resolve(priv.get(SHEETS_KEY));
  if (!isDict(sheets)) return null;
  // Entries may be references in a file another tool rewrote.
  const pages = await reader.resolve(sheets.get('Pages'));
  if (!Array.isArray(pages)) return null;
  const resolved: PdfValue[] = [];
  for (const p of pages) resolved.push((await reader.resolve(p)) ?? null);
  return readStored(new Map([...sheets, ['Pages', resolved]]));
}

/** Each page's sheet name in the document `reader` reads. */
export async function readSheetNames(reader: PdfReader, pageCount: number): Promise<SheetName[]> {
  const cat = await catalogOf(reader);
  const ranges = await readRanges(reader, cat.dict.get('PageLabels'));
  const labels: (string | null)[] = ranges?.length
    ? labelsOf(ranges, pageCount)
    : new Array<null>(pageCount).fill(null);
  return mergeSheets(labels, await storedOf(reader, cat.dict));
}

/**
 * The objects that give the document `names` (one per page): /PageLabels and
 * our stored entries, or neither when every name is empty. `firstNew` is the
 * first number the Render worker must find free (nothing new is allocated).
 */
export async function writeSheetNames(
  reader: PdfReader,
  names: readonly SheetName[],
  now: Date = new Date(),
): Promise<{ objects: ExtraObject[]; firstNew: number }> {
  const clean = names.map(cleanSheet);
  const cat = await catalogOf(reader);
  const dict = new Map(cat.dict);
  const crypt = reader.crypt;
  const enc = (v: PdfValue, num: number, gen: number): PdfValue =>
    crypt ? crypt.mapStrings(v, num, gen, true) : v;
  const objects: ExtraObject[] = [];
  const numbered = clean.some((s) => s.number !== '');
  const treeRef = dict.get('PageLabels');
  if (numbered) {
    const tree = numberTree(rangesFor(clean.map((s) => s.number)));
    if (treeRef instanceof PdfRef) {
      const e = reader.xref.get(treeRef.num);
      const gen = e?.type === 1 ? e.gen : treeRef.gen;
      objects.push({
        num: treeRef.num,
        gen,
        bytes: serializeIndirect(treeRef.num, gen, enc(tree, treeRef.num, gen)),
      });
    } else dict.set('PageLabels', tree);
  } else dict.delete('PageLabels');
  const piece = pieceInfoWith(
    await reader.resolve(dict.get('PieceInfo')),
    storedValue(clean),
    pdfDate(now),
  );
  if (piece) dict.set('PieceInfo', piece);
  else dict.delete('PieceInfo');
  objects.push({
    num: cat.num,
    gen: cat.gen,
    bytes: serializeIndirect(cat.num, cat.gen, enc(dict, cat.num, cat.gen)),
  });
  let next = reader.maxObjNum();
  for (const k of reader.xref.keys()) next = Math.max(next, k + 1);
  return { objects, firstNew: next };
}

// ------------------------------------------------------------------ text in a box

interface Heap {
  wasmExports: { malloc(n: number): number; free(p: number): void };
  HEAPF32: Float32Array;
  HEAPF64: Float64Array;
}

export interface BoxRead {
  page: number;
  /** The text in the number box ('' when none). */
  number: string;
  /** The text in the title box ('' when none, or no title box). */
  title: string;
  /** The number box (and the title box, when asked) held no text at all: a scan, OCR may help. */
  empty: boolean;
  /** The boxes on this page (the viewer's page space), for OCR. */
  numberBox: PageBox | null;
  titleBox: PageBox | null;
}

/** The text of a page inside `boxes` (viewer page space), one string per box. */
function textIn(
  mod: WrappedPdfiumModule,
  native: PdfiumNative,
  doc: PdfDocumentObject,
  pageIndex: number,
  boxesFor: (size: Size) => (PageBox | null)[],
): { texts: string[]; boxes: (PageBox | null)[] } {
  const page = acquirePage(native, doc.id, pageIndex);
  const heap = mod.pdfium as unknown as Heap;
  const mem = heap.wasmExports.malloc(32);
  try {
    // The view's top-left origin is the visible page area's (crop box ∩ media
    // box), as the search's rectangles (search.ts) and the viewer's layers use.
    let left = 0;
    let top = rawCall(mod, 'FPDF_GetPageHeightF', page.pagePtr);
    let right = rawCall(mod, 'FPDF_GetPageWidthF', page.pagePtr);
    let bottom = 0;
    if (rawCall(mod, 'FPDF_GetPageBoundingBox', page.pagePtr, mem)) {
      const f = mem >> 2;
      left = heap.HEAPF32[f] ?? 0;
      top = heap.HEAPF32[f + 1] ?? top;
      right = heap.HEAPF32[f + 2] ?? right;
      bottom = heap.HEAPF32[f + 3] ?? 0;
    }
    const size = { width: Math.abs(right - left), height: Math.abs(top - bottom) };
    const boxes = boxesFor(size).map((b) => (b ? clipBox(b, size) : null));
    const texts = boxes.map(() => '');
    const tp = rawCall(mod, 'FPDFText_LoadPage', page.pagePtr);
    if (!tp) return { texts, boxes };
    try {
      const n = rawCall(mod, 'FPDFText_CountChars', tp);
      // PDF space boxes: x from `left`, y up from `top`.
      const pdf = boxes.map((b) =>
        b
          ? { l: left + b.x, r: left + b.x + b.width, t: top - b.y, b: top - b.y - b.height }
          : null,
      );
      const parts = boxes.map(() => [] as string[]);
      const started = boxes.map(() => false);
      // The last character taken per box: one after others outside the box starts a new word.
      const lastIn = boxes.map(() => -2);
      const d = mem >> 3;
      for (let i = 0; i < n; i++) {
        const code = rawCall(mod, 'FPDFText_GetUnicode', tp, i);
        const space = code <= 32 || code === 0xa0 || code === 0xfffe || code === 0xfeff;
        let cx = NaN;
        let cy = NaN;
        if (
          !space &&
          rawCall(mod, 'FPDFText_GetCharBox', tp, i, mem, mem + 8, mem + 16, mem + 24)
        ) {
          // left, right, bottom, top (doubles); HEAPF64 read after the call.
          const f64 = (mod.pdfium as unknown as Heap).HEAPF64;
          cx = ((f64[d] ?? 0) + (f64[d + 1] ?? 0)) / 2;
          cy = ((f64[d + 2] ?? 0) + (f64[d + 3] ?? 0)) / 2;
        }
        pdf.forEach((b, k) => {
          const out = parts[k];
          if (!b || !out) return;
          if (space) {
            if (started[k]) out.push(' ');
            return;
          }
          if (cx >= b.l && cx <= b.r && cy <= b.t && cy >= b.b) {
            if (started[k] && out[out.length - 1] !== ' ' && lastIn[k] !== i - 1) out.push(' ');
            out.push(String.fromCodePoint(code));
            started[k] = true;
            lastIn[k] = i;
          }
        });
      }
      return {
        texts: parts.map((p, k) => cleanText(p.join(''), k === 0 ? MAX_NUMBER : MAX_TITLE)),
        boxes,
      };
    } finally {
      rawCall(mod, 'FPDFText_ClosePage', tp);
    }
  } finally {
    heap.wasmExports.free(mem);
    page.release();
  }
}

/**
 * The text in the number box and the title box on every page in `pages`:
 * the boxes were drawn on a page of size `from` and keep their distance from
 * the nearest corner on each page (model `boxOnPage`).
 */
export function readBoxText(
  mod: WrappedPdfiumModule,
  native: PdfiumNative,
  doc: PdfDocumentObject,
  pageIndex: number,
  from: Size,
  numberBox: PageBox,
  titleBox: PageBox | null,
): BoxRead {
  if (pageIndex < 0 || pageIndex >= doc.pageCount)
    throw new RpcError('page-out-of-range', 'No such page');
  const { texts, boxes } = textIn(mod, native, doc, pageIndex, (size) => [
    boxOnPage(numberBox, from, size),
    titleBox ? boxOnPage(titleBox, from, size) : null,
  ]);
  const number = texts[0] ?? '';
  const title = texts[1] ?? '';
  return {
    page: pageIndex,
    number,
    title,
    empty: number === '' && (titleBox === null || title === ''),
    numberBox: boxes[0] ?? null,
    titleBox: boxes[1] ?? null,
  };
}
