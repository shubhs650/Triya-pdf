// Engineering templates for File › New (M15-13, D-87, ADR-036 decision 8):
// a new document's pages drawn as a grid, engineering paper, an isometric grid
// or a sketch sheet with a title block. Built in the Work worker (rule 1), as
// a cancellable job with progress (rule 2), offline and with no template files.
//
// Step 1 (blank.ts): PDFium makes the empty pages.
// Step 2 (our object layer, ADR-007): one Form XObject holds the drawing
//   (model/templates/geometry.ts) and the title block's labels, set in a font
//   shipped with the app (Noto Sans, embedded as a subset by the comment-font
//   pipeline, D-52); every page draws it from one shared content stream, so
//   a thousand pages of dot grid cost one drawing.
// Step 3 (sketch sheet): the title block's form text fields, made with the
//   engine's own widget creation, the route the Form tab's fields take (D-39).
//   Project, drawn by and date are one field each with a widget on every page;
//   title, scale, revision and sheet are each page's own. The date holds today
//   and the sheet its number, as the main thread wrote them (rule 11). The
//   widgets print (/F 4).
// Step 4: PDFium writes the file once, in full.
import type { PdfiumNative } from '@embedpdf/engines/pdfium';
import {
  PDF_FORM_FIELD_TYPE,
  PdfAnnotationSubtype,
  PdfStandardFont,
  type PdfDocumentObject,
  type PdfWidgetAnnoObject,
} from '@embedpdf/models';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { RpcError } from '../../engine/errors';
import { libraryFamily } from '../../model/fonts/library';
import { N, type PdfDict, type PdfValue } from '../../model/pdf/objects';
import {
  SHARED_FIELDS,
  TEMPLATE_STYLE,
  drawingOps,
  num,
  templateDrawing,
  templateFits,
  type TemplateDrawing,
  type TemplateSpec,
  type TitleField,
} from '../../model/templates/geometry';
import { content, fontObjects, type Usage } from '../render/commentFonts/appearance';
import type { FaceStore } from '../render/commentFonts/faces';
import { layout, type Face } from '../render/commentFonts/layout';
import { acquirePage, docPtrOf, rawCall } from '../render/pdfium';
import { encodeLatin1 } from '../render/save/bytes';
import { FPDF_NO_INCREMENTAL, saveWithFlags } from '../render/save/writer';
import { withFreshId } from './blank';
import { Section } from './comparisonFile/section';
import type { JobSlice } from './scheduler';

/** The words a template writes into the file, from the main thread (rule 11). */
export interface TemplateWords {
  /** Each title block field's printed label. */
  labels: Record<TitleField, string>;
  /** Each field's name (the page number is added to a page's own fields when there are several pages). */
  names: Record<TitleField, string>;
  /** Today, as the date field shows it. */
  date: string;
  /** Each page's sheet number, as the sheet field shows it. */
  sheets: readonly string[];
}

export interface TemplateRequest {
  spec: TemplateSpec;
  /** Needed for a sketch sheet. */
  words?: TemplateWords;
}

export interface TemplateEnv {
  mod: WrappedPdfiumModule;
  native: PdfiumNative;
  faces: FaceStore;
}

/** The family the labels are set in. */
export const TEMPLATE_FAMILY = 'notosans';
/** The resource name pages draw the template by. */
const XOBJECT = 'TriyaTpl';

const FIELD_TEXT_SIZE_MIN = 6;
const WIDGET = 20;
const PRINT_FLAG = 4;

/** Throws when the template cannot be drawn on pages of this size. */
export function checkTemplate(req: TemplateRequest, width: number, height: number): void {
  if (!templateFits(req.spec, width, height))
    throw new RpcError('template-size', 'The pages are too small for this template');
  if (req.spec.kind === 'sketch' && !req.words)
    throw new RpcError('template-words', 'The title block has no words');
}

interface Labels {
  ops: string;
  usage: Usage;
  names: Map<Face, string>;
}

/** The title block's labels as text in the shipped font, one name per face. */
async function labelOps(
  faces: FaceStore,
  d: TemplateDrawing,
  words: TemplateWords,
): Promise<Labels & { sub: Awaited<ReturnType<FaceStore['prepare']>>['sub'] }> {
  const family = libraryFamily(TEMPLATE_FAMILY);
  if (!family) throw new Error('the template font is not in the library');
  const text = d.cells.map((c) => words.labels[c.field]).join('\n');
  const f = await faces.prepare(family, false, false, text);
  const usage: Usage = new Map();
  const names = new Map<Face, string>();
  const out: string[] = [];
  const size = TEMPLATE_STYLE.label.size;
  const grey = TEMPLATE_STYLE.label.grey;
  for (const c of d.cells) {
    const [x, y, w, h] = c.cell;
    const [lx, base] = c.label;
    const width = x + w - lx - 2;
    const lines = layout(words.labels[c.field], f.primary, f.fallbacks, size, width).slice(0, 1);
    // A box whose first baseline is the label's: content() sets the first
    // line `asc` below the top, centred in its line height.
    const asc = (f.primary.ascender / f.primary.upem) * size;
    const desc = (-f.primary.descender / f.primary.upem) * size;
    const lineH = 1.18 * size;
    const top = base + (lineH - (asc + desc)) / 2 + asc;
    const r = content(lines, {
      textBox: [lx, Math.max(y, top - lineH), lx + width, Math.min(y + h, top)],
      text: [grey, grey, grey],
      align: 0,
      valign: 0,
      size,
      lineHeight: 1.18,
      primary: f.primary,
      synthetic: f.synthetic,
    });
    const local = new Map([...r.names].map(([face, n]) => [n, face]));
    out.push(
      r.ops
        .replace(/^\/Tx BMC /u, '')
        .replace(/ EMC$/u, '')
        .replace(/\/(F\d+) ([\d.]+) Tf/gu, (_m, n: string, sz: string) => {
          const face = local.get(n);
          if (!face) throw new Error('a font without a face');
          let name = names.get(face);
          if (!name) names.set(face, (name = `L${String(names.size + 1)}`));
          return `/${name} ${sz} Tf`;
        }),
    );
    for (const [face, used] of r.usage) {
      const all = usage.get(face) ?? new Map<number, string>();
      usage.set(face, all);
      for (const [gid, t] of used) if (!all.get(gid)) all.set(gid, t);
    }
  }
  return { ops: out.join('\n'), usage, names, sub: f.sub };
}

/** fontObjects' bytes end with a line break; the section adds its own. */
function trimObject(b: Uint8Array): Uint8Array {
  let end = b.length;
  while (end > 0 && (b[end - 1] === 0x0a || b[end - 1] === 0x0d)) end--;
  return b.subarray(0, end);
}

/** Step 2: the drawing as one Form XObject that every page draws. */
async function drawPages(
  env: TemplateEnv,
  base: Uint8Array,
  req: TemplateRequest,
  width: number,
  height: number,
  d: TemplateDrawing,
): Promise<Uint8Array> {
  const sec = await Section.open(base);
  let ops = drawingOps(d);
  const fonts: PdfDict = new Map();
  if (d.cells.length && req.words) {
    const labels = await labelOps(env.faces, d, req.words);
    ops += `\n${labels.ops}`;
    for (const [face, used] of labels.usage) {
      const name = labels.names.get(face);
      if (!name || !used.size) continue;
      const first = sec.alloc();
      for (let i = 1; i < 5; i++) if (sec.alloc() !== first + i) throw new Error('font numbers');
      const f = fontObjects(face, used, first, labels.sub, { italic: false });
      f.objects.forEach((bytes, i) => sec.raw(first + i, trimObject(bytes)));
      fonts.set(name, f.type0);
    }
  }
  const resources: PdfDict = new Map();
  if (fonts.size) resources.set('Font', fonts);
  const form = sec.stream(
    sec.alloc(),
    new Map<string, PdfValue>([
      ['Type', N('XObject')],
      ['Subtype', N('Form')],
      ['BBox', [0, 0, Number(num(width)), Number(num(height))]],
      ['Resources', resources],
    ]),
    encodeLatin1(ops),
  );
  const draw = sec.stream(sec.alloc(), new Map(), encodeLatin1(`q /${XOBJECT} Do Q`), false);
  for (const p of await sec.reader.pages()) {
    const next: PdfDict = new Map(p.dict);
    next.set('Contents', draw);
    next.set(
      'Resources',
      new Map<string, PdfValue>([['XObject', new Map<string, PdfValue>([[XOBJECT, form]])]]),
    );
    sec.value(p.num, next);
  }
  return sec.finish();
}

let seq = 0;

/** The field's name on page `i`: shared fields once, a page's own with its number. */
export function fieldName(
  field: TitleField,
  names: Record<TitleField, string>,
  i: number,
  count: number,
): string {
  const n = names[field];
  return SHARED_FIELDS.has(field) || count === 1 ? n : `${n} ${String(i + 1)}`;
}

/** Steps 3 and 4: the title block's fields on every page, then one full write. */
async function addFields(
  env: TemplateEnv,
  bytes: Uint8Array,
  d: TemplateDrawing,
  words: TemplateWords,
  height: number,
  slice: JobSlice,
  progress: (done: number) => void,
): Promise<Uint8Array> {
  const id = `template-${String(++seq)}`;
  const doc: PdfDocumentObject = await env.native
    .openDocumentBuffer({ id, content: bytes.slice().buffer })
    .toPromise();
  try {
    const count = doc.pages.length;
    const first = new Map<TitleField, PdfWidgetAnnoObject>();
    for (let i = 0; i < count; i++) {
      await slice.checkpoint();
      const page = doc.pages[i];
      if (!page) continue;
      for (const c of d.cells) {
        const [x, y, w, h] = c.box;
        const shared = SHARED_FIELDS.has(c.field);
        const join = shared ? first.get(c.field) : undefined;
        const name = join
          ? `TriyaTemplate${String(seq)}_${c.field}_${String(i)}`
          : fieldName(c.field, words.names, i, count);
        const value =
          c.field === 'date' ? words.date : c.field === 'sheet' ? (words.sheets[i] ?? '') : '';
        const widget = {
          type: PdfAnnotationSubtype.WIDGET,
          id: `tpl-${String(seq)}-${c.field}-${String(i)}`,
          pageIndex: i,
          // The engine's rectangles are top-down.
          rect: { origin: { x, y: height - y - h }, size: { width: w, height: h } },
          created: new Date(),
          fontFamily: PdfStandardFont.Helvetica,
          fontSize: Math.max(FIELD_TEXT_SIZE_MIN, c.fontSize),
          fontColor: '#000000',
          strokeColor: 'transparent',
          color: 'transparent',
          strokeWidth: 0,
          field: {
            type: PDF_FORM_FIELD_TYPE.TEXTFIELD,
            flag: 0,
            name,
            alternateName: words.labels[c.field],
            value,
          },
        } as unknown as PdfWidgetAnnoObject;
        await env.native.createPageAnnotation(doc, page, widget).toPromise();
        if (join) {
          const anchor = doc.pages[join.pageIndex];
          if (!anchor) throw new Error('no first page');
          await env.native.shareWidgetField(doc, page, widget, anchor, join).toPromise();
        } else if (shared) first.set(c.field, widget);
      }
      markPrintable(env, id, i);
      progress(i + 1);
    }
    await slice.checkpoint();
    return saveWithFlags(env.mod, docPtrOf(env.native, id), FPDF_NO_INCREMENTAL);
  } finally {
    await env.native
      .closeDocument(doc)
      .toPromise()
      .catch(() => undefined);
  }
}

/** The engine makes widgets without flags; a title block must print (/F 4). */
function markPrintable(env: TemplateEnv, docId: string, pageIndex: number): void {
  const ref = acquirePage(env.native, docId, pageIndex);
  try {
    const n = rawCall(env.mod, 'FPDFPage_GetAnnotCount', ref.pagePtr);
    for (let k = 0; k < n; k++) {
      const a = rawCall(env.mod, 'FPDFPage_GetAnnot', ref.pagePtr, k);
      if (!a) continue;
      try {
        if (rawCall(env.mod, 'FPDFAnnot_GetSubtype', a) === WIDGET)
          rawCall(env.mod, 'FPDFAnnot_SetFlags', a, PRINT_FLAG);
      } finally {
        rawCall(env.mod, 'FPDFPage_CloseAnnot', a);
      }
    }
  } finally {
    ref.release();
  }
}

/**
 * Draws `req` on every page of `blank` (a new document of `count` pages of
 * `width` × `height` points, from createBlank) and returns the new file.
 */
export async function drawTemplate(
  env: TemplateEnv,
  blank: Uint8Array,
  req: TemplateRequest,
  size: { width: number; height: number; count: number },
  slice: JobSlice,
  progress: (p: { done: number; total: number }) => void,
): Promise<Uint8Array> {
  checkTemplate(req, size.width, size.height);
  const d = templateDrawing(req.spec, size.width, size.height);
  if (!d.minor.length && !d.major.length && !d.dots.length && !d.frame) return blank;
  await slice.checkpoint();
  let bytes = await drawPages(env, blank, req, size.width, size.height, d);
  const total = size.count;
  if (d.cells.length && req.words) {
    const words = req.words;
    bytes = await addFields(env, bytes, d, words, size.height, slice, (done) => {
      progress({ done, total });
    });
  } else {
    await slice.checkpoint();
    bytes = await rewrite(env, bytes);
    progress({ done: total, total });
  }
  return withFreshId(bytes, crypto.getRandomValues(new Uint8Array(16)));
}

/** PDFium's full write of `bytes` (one compact revision). */
async function rewrite(env: TemplateEnv, bytes: Uint8Array): Promise<Uint8Array> {
  const id = `template-${String(++seq)}`;
  const doc = await env.native
    .openDocumentBuffer({ id, content: bytes.slice().buffer })
    .toPromise();
  try {
    return saveWithFlags(env.mod, docPtrOf(env.native, id), FPDF_NO_INCREMENTAL);
  } finally {
    await env.native
      .closeDocument(doc)
      .toPromise()
      .catch(() => undefined);
  }
}
