// M15-13 (D-87): engineering templates built by real PDFium and the comment-font
// pipeline, as in the Work worker: the drawing is one shared Form XObject, the
// sketch sheet's title block holds form text fields (project, drawn by and
// date shared by every page), the labels are in a font shipped with the app.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync, mkdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { PdfiumNative } from '@embedpdf/engines/pdfium';
import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import { beforeAll, describe, expect, it } from 'vitest';
import {
  PdfRef,
  PdfStream,
  PdfString,
  isDict,
  nameOf,
  type PdfDict,
} from '../../src/model/pdf/objects';
import { PdfReader } from '../../src/model/pdf/reader';
import {
  SHARED_FIELDS,
  TITLE_FIELDS,
  templateDrawing,
  type TemplateSpec,
  type TitleField,
} from '../../src/model/templates/geometry';
import { findTrailerId } from '../../src/storage/fingerprint';
import { FaceStore } from '../../src/workers/render/commentFonts/faces';
import { docPtrOf, rawCall } from '../../src/workers/render/pdfium';
import { createBlank } from '../../src/workers/work/blank';
import { encodePng, toRgba } from '../../src/workers/work/png';
import {
  checkTemplate,
  drawTemplate,
  fieldName,
  type TemplateWords,
} from '../../src/workers/work/template';

const require = createRequire(import.meta.url);
const VENDOR = join(import.meta.dirname, '..', '..', 'vendor', 'fonts', 'files');
const hasQpdf = spawnSync('qpdf', ['--version']).status === 0;
/** TEMPLATE_OUT=dir keeps each file and a picture of its first page. */
const OUT = process.env.TEMPLATE_OUT;
const faces = new FaceStore({
  harfbuzz: () => import('harfbuzzjs'),
  subsetWasm: () =>
    Promise.resolve(readFileSync(require.resolve('harfbuzzjs/dist/harfbuzz-subset.wasm'))),
  fontFile: (file) => Promise.resolve(new Uint8Array(readFileSync(join(VENDOR, file)))),
});
let mod: WrappedPdfiumModule;
let native: PdfiumNative;
const slice = { checkpoint: () => Promise.resolve(), signal: new AbortController().signal };
const inflate = (b: Uint8Array): Promise<Uint8Array> => Promise.resolve(inflateSync(b));

const LABELS: Record<TitleField, string> = {
  project: 'Project',
  title: 'Title',
  drawnBy: 'Drawn by',
  date: 'Date',
  scale: 'Scale',
  revision: 'Revision',
  sheet: 'Sheet',
};
const words = (count: number): TemplateWords => ({
  labels: LABELS,
  names: LABELS,
  date: '30 Nov 2026',
  sheets: Array.from({ length: count }, (_, i) => `${String(i + 1)} of ${String(count)}`),
});

beforeAll(async () => {
  mod = await init({ wasmBinary: readFileSync(require.resolve('@embedpdf/pdfium/pdfium.wasm')) });
  native = new PdfiumNative(mod, { fontFallback: null });
}, 60_000);

async function build(
  spec: TemplateSpec,
  width: number,
  height: number,
  count = 1,
  progress: { done: number; total: number }[] = [],
): Promise<Uint8Array> {
  const size = { width, height, count };
  const blank = await createBlank(mod, size, slice, () => undefined);
  const req = { spec, ...(spec.kind === 'sketch' ? { words: words(count) } : {}) };
  return drawTemplate({ mod, native, faces }, blank, req, size, slice, (p) => progress.push(p));
}

function qpdfOk(bytes: Uint8Array): boolean {
  if (!hasQpdf) return true;
  const f = join(mkdtempSync(join(tmpdir(), 'tpl-')), 'out.pdf');
  writeFileSync(f, bytes);
  return spawnSync('qpdf', ['--check', f]).status === 0;
}

let seq = 0;
/** Opens `bytes` in PDFium for `fn`. */
async function withDoc<T>(bytes: Uint8Array, fn: (docId: string) => T): Promise<T> {
  const id = `tpl-test-${String(++seq)}`;
  const doc = await native.openDocumentBuffer({ id, content: bytes.slice().buffer }).toPromise();
  try {
    return fn(id);
  } finally {
    await native.closeDocument(doc).toPromise();
  }
}

/** Page `index` drawn by PDFium at `scale`, with forms (FPDF_ANNOT) when asked; RGBA. */
function render(
  docId: string,
  index: number,
  scale: number,
  flags = 0,
): { rgba: Uint8Array; w: number; h: number } {
  const page = rawCall(mod, 'FPDF_LoadPage', docPtrOf(native, docId), index);
  const w = Math.round(rawCall(mod, 'FPDF_GetPageWidthF', page) * scale);
  const h = Math.round(rawCall(mod, 'FPDF_GetPageHeightF', page) * scale);
  const bmp = rawCall(mod, 'FPDFBitmap_Create', w, h, 0);
  rawCall(mod, 'FPDFBitmap_FillRect', bmp, 0, 0, w, h, 0xffffffff);
  rawCall(mod, 'FPDF_RenderPageBitmap', bmp, page, 0, 0, w, h, 0, flags);
  const buf = rawCall(mod, 'FPDFBitmap_GetBuffer', bmp);
  const stride = rawCall(mod, 'FPDFBitmap_GetStride', bmp);
  const heap = (mod.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
  const rgba = toRgba(heap.slice(buf, buf + stride * h), w, h, stride, 4);
  rawCall(mod, 'FPDFBitmap_Destroy', bmp);
  rawCall(mod, 'FPDF_ClosePage', page);
  return { rgba, w, h };
}

/** Pixels darker than `max` in a box of the picture (x, y from the top left). */
function ink(
  p: { rgba: Uint8Array; w: number },
  [x0, y0, x1, y1]: [number, number, number, number],
  max = 235,
): number {
  let n = 0;
  for (let y = Math.max(0, y0); y < y1; y++)
    for (let x = Math.max(0, x0); x < x1; x++) {
      const i = (y * p.w + x) * 4;
      if ((p.rgba[i] ?? 255) < max) n++;
    }
  return n;
}

async function keep(name: string, bytes: Uint8Array): Promise<void> {
  if (!OUT) return;
  mkdirSync(OUT, { recursive: true });
  writeFileSync(join(OUT, `${name}.pdf`), bytes);
  const pic = await withDoc(bytes, (id) => render(id, 0, 1.5, 1));
  writeFileSync(join(OUT, `${name}.png`), await encodePng(pic.rgba, pic.w, pic.h));
}

interface FieldRead {
  name: string;
  value: string;
  kids: number;
  pages: number[];
  flags: number[];
  da: string;
}

/** Every AcroForm field: name, value, its widgets' pages and flags. */
async function fields(bytes: Uint8Array): Promise<FieldRead[]> {
  const r = await PdfReader.open(bytes, inflate);
  // Each widget's page: the page whose /Annots lists it.
  const pageOf = new Map<number, number>();
  for (const [i, p] of (await r.pages()).entries()) {
    const annots = await r.resolve(p.dict.get('Annots'));
    if (Array.isArray(annots))
      for (const a of annots) if (a instanceof PdfRef) pageOf.set(a.num, i);
  }
  const root = (await r.resolve(r.trailer.get('Root'))) as PdfDict;
  const form = await r.resolve(root.get('AcroForm'));
  if (!isDict(form)) return [];
  const out: FieldRead[] = [];
  const list = (await r.resolve(form.get('Fields'))) as PdfRef[];
  for (const ref of list) {
    const f = (await r.resolve(ref)) as PdfDict;
    const kids = ((await r.resolve(f.get('Kids'))) as PdfRef[] | undefined) ?? [ref];
    const pages: number[] = [];
    const flags: number[] = [];
    let da = '';
    for (const k of kids) {
      const w = (await r.resolve(k)) as PdfDict;
      pages.push(k instanceof PdfRef ? (pageOf.get(k.num) ?? -1) : -1);
      flags.push(Number(await r.resolve(w.get('F'))) || 0);
      const d = await r.resolve(w.get('DA'));
      if (d instanceof PdfString) da = d.text();
    }
    const t = await r.resolve(f.get('T'));
    const v = await r.resolve(f.get('V'));
    out.push({
      name: t instanceof PdfString ? t.text() : '',
      value: v instanceof PdfString ? v.text() : '',
      kids: kids.length,
      pages,
      flags,
      da,
    });
  }
  return out;
}

/** The page's /Contents and its XObject (one shared form for every page). */
async function drawingOf(bytes: Uint8Array): Promise<{
  contents: number[];
  forms: number[];
  formText: string;
  fonts: string[];
}> {
  const r = await PdfReader.open(bytes, inflate);
  const contents: number[] = [];
  const forms: number[] = [];
  let formText = '';
  const fonts: string[] = [];
  for (const p of await r.pages()) {
    const c = p.dict.get('Contents');
    if (c instanceof PdfRef) contents.push(c.num);
    const res = (await r.resolve(p.dict.get('Resources'))) as PdfDict;
    const xo = (await r.resolve(res.get('XObject'))) as PdfDict;
    for (const v of xo.values()) {
      if (!(v instanceof PdfRef)) continue;
      forms.push(v.num);
      const s = await r.resolve(v);
      if (s instanceof PdfStream && !formText) {
        formText = new TextDecoder('latin1').decode(await r.decode(s));
        const fres = (await r.resolve(s.dict.get('Resources'))) as PdfDict | undefined;
        const fd = fres ? await r.resolve(fres.get('Font')) : undefined;
        if (isDict(fd))
          for (const f of fd.values()) {
            const t0 = (await r.resolve(f)) as PdfDict;
            fonts.push(nameOf(t0.get('BaseFont')) ?? '');
          }
      }
    }
  }
  return { contents, forms, formText, fonts };
}

const A4: [number, number] = [595.28, 841.89];
const A4L: [number, number] = [841.89, 595.28];

describe('grid templates', () => {
  for (const spec of [
    { kind: 'square', spacing: 'mm5' },
    { kind: 'square', spacing: 'in025' },
    { kind: 'dot', spacing: 'mm5' },
    { kind: 'engineering', spacing: 'in02' },
    { kind: 'isometric', spacing: 'mm10' },
  ] as TemplateSpec[])
    it(`${spec.kind} ${String(spec.spacing)}: one shared drawing on every page, vector, valid`, async () => {
      const progress: { done: number; total: number }[] = [];
      const bytes = await build(spec, ...A4, 3, progress);
      await keep(`${spec.kind}-${String(spec.spacing)}`, bytes);
      expect(qpdfOk(bytes)).toBe(true);
      expect(progress.at(-1)).toEqual({ done: 3, total: 3 });
      const d = await drawingOf(bytes);
      expect(d.contents).toHaveLength(3);
      expect(new Set(d.contents).size).toBe(1);
      expect(new Set(d.forms).size).toBe(1);
      expect(d.fonts).toEqual([]);
      const g = templateDrawing(spec, ...A4);
      // Every line and dot is a path segment in the drawing.
      expect(d.formText.match(/ l$/gm)?.length).toBe(
        g.minor.length + g.major.length + g.dots.length,
      );
      expect(await fields(bytes)).toEqual([]);
      // PDFium draws it: grid ink in the middle of the page, none in the margin.
      const pic = await withDoc(bytes, (id) => render(id, 0, 1));
      expect(ink(pic, [100, 200, 500, 600])).toBeGreaterThan(200);
      expect(ink(pic, [0, 0, 595, 5])).toBe(0);
    });

  it('dots are drawn as dots (round caps on zero-length lines)', async () => {
    const bytes = await build({ kind: 'dot', spacing: 'mm10' }, ...A4);
    const pic = await withDoc(bytes, (id) => render(id, 0, 4));
    const g = templateDrawing({ kind: 'dot', spacing: 'mm10' }, ...A4);
    const [x, y] = g.dots[0] ?? [0, 0];
    const px = Math.round(x * 4);
    const py = Math.round(pic.h - y * 4);
    // Ink at the dot's centre, none half a spacing away.
    expect(ink(pic, [px - 2, py - 2, px + 3, py + 3], 200)).toBeGreaterThan(10);
    expect(ink(pic, [px + 50, py - 2, px + 55, py + 3])).toBe(0);
  });

  it('a thousand-page dot grid holds the drawing once', async () => {
    const one = await build({ kind: 'dot', spacing: 'mm5' }, ...A4, 1);
    const many = await build({ kind: 'dot', spacing: 'mm5' }, ...A4, 1000);
    const blank = await createBlank(
      mod,
      { width: A4[0], height: A4[1], count: 1000 },
      slice,
      () => undefined,
    );
    // Each page adds its /Contents and /Resources entries (under 100 bytes), not a drawing.
    expect(one.length).toBeGreaterThan(8_000);
    expect(many.length - blank.length).toBeLessThan(one.length + 100 * 1000);
  }, 60_000);
});

describe('sketch sheet', () => {
  for (const place of ['side', 'bottom'] as const)
    it(`${place} title block: labels in a shipped font, fields with today and the sheet number`, async () => {
      const progress: { done: number; total: number }[] = [];
      const bytes = await build({ kind: 'sketch', titleBlock: place }, ...A4L, 3, progress);
      await keep(`sketch-${place}`, bytes);
      expect(qpdfOk(bytes)).toBe(true);
      expect(progress.at(-1)).toEqual({ done: 3, total: 3 });
      const d = await drawingOf(bytes);
      expect(d.fonts).toHaveLength(1);
      expect(d.fonts[0]).toMatch(/^[A-Z]{6}\+NotoSans/);

      const f = await fields(bytes);
      const byName = new Map(f.map((x) => [x.name, x]));
      // Shared: one field, a widget on each page.
      for (const k of SHARED_FIELDS) {
        const x = byName.get(LABELS[k]);
        expect(x?.kids).toBe(3);
        expect(x?.pages).toEqual([0, 1, 2]);
      }
      expect(byName.get('Date')?.value).toBe('30 Nov 2026');
      expect(byName.get('Project')?.value).toBe('');
      // Each page's own: "Title 2", "Sheet 3", …
      for (const k of TITLE_FIELDS.filter((x) => !SHARED_FIELDS.has(x)))
        for (let i = 0; i < 3; i++) {
          const x = byName.get(`${LABELS[k]} ${String(i + 1)}`);
          expect(x?.pages).toEqual([i]);
        }
      expect(byName.get('Sheet 2')?.value).toBe('2 of 3');
      expect(f).toHaveLength(SHARED_FIELDS.size + 3 * (TITLE_FIELDS.length - SHARED_FIELDS.size));
      // Every widget prints, in Helvetica as the Form tab's fields.
      for (const x of f) {
        expect(x.flags.every((v) => v === 4)).toBe(true);
        expect(x.da).toMatch(/Helvetica \d+ Tf/);
      }

      // The labels are text a viewer can read; the field values show when forms are drawn.
      const text = await withDoc(bytes, (id) => {
        const page = rawCall(mod, 'FPDF_LoadPage', docPtrOf(native, id), 1);
        const tp = rawCall(mod, 'FPDFText_LoadPage', page);
        const n = rawCall(mod, 'FPDFText_CountChars', tp);
        let s = '';
        for (let i = 0; i < n; i++)
          s += String.fromCodePoint(rawCall(mod, 'FPDFText_GetUnicode', tp, i));
        rawCall(mod, 'FPDFText_ClosePage', tp);
        rawCall(mod, 'FPDF_ClosePage', page);
        return s;
      });
      for (const label of ['Project', 'Drawn by', 'Revision', 'Sheet'])
        expect(text).toContain(label);
    });

  it('one page: the fields keep their plain names', async () => {
    const bytes = await build({ kind: 'sketch', titleBlock: 'bottom' }, ...A4, 1);
    const names = (await fields(bytes)).map((x) => x.name).sort();
    expect(names).toEqual(Object.values(LABELS).sort());
    expect((await fields(bytes)).find((x) => x.name === 'Sheet')?.value).toBe('1 of 1');
  });

  it('a filled title block reopens with its values', async () => {
    const bytes = await build({ kind: 'sketch', titleBlock: 'side' }, ...A4, 2);
    const doc = await native
      .openDocumentBuffer({ id: 'tpl-fill', content: bytes.slice().buffer })
      .toPromise();
    let filled: Uint8Array;
    try {
      const page = doc.pages[1];
      if (!page) throw new Error('no page');
      const widgets = (await native.getPageAnnotations(doc, page).toPromise()) as {
        id: string;
        field?: { name: string };
      }[];
      const project = widgets.find((w) => w.field?.name === 'Project');
      if (!project) throw new Error('no project field');
      await native
        .setFormFieldValue(doc, page, project as never, { kind: 'text', text: 'Pump house' })
        .toPromise();
      filled = new Uint8Array(await native.saveAsCopy(doc).toPromise()) as Uint8Array;
    } finally {
      await native.closeDocument(doc).toPromise();
    }
    expect((await fields(filled)).find((x) => x.name === 'Project')?.value).toBe('Pump house');
  });

  it('refuses pages too small for a title block, or no words', () => {
    expect(() => {
      checkTemplate({ kind: 'sketch' } as never, 200, 200);
    }).toThrow();
    expect(() => {
      checkTemplate({ spec: { kind: 'sketch' } }, ...A4);
    }).toThrow(/words/);
    expect(() => {
      checkTemplate({ spec: { kind: 'sketch' }, words: words(1) }, 200, 600);
    }).toThrow(/too small/);
    expect(() => {
      checkTemplate({ spec: { kind: 'dot' } }, 40, 40);
    }).not.toThrow();
  });

  it('names a page’s own fields with its number only when there are several pages', () => {
    expect(fieldName('title', LABELS, 0, 1)).toBe('Title');
    expect(fieldName('title', LABELS, 1, 4)).toBe('Title 2');
    expect(fieldName('project', LABELS, 3, 4)).toBe('Project');
  });
});

describe('blank', () => {
  it('a blank template is the blank document, with a fresh ID', async () => {
    const blank = await createBlank(
      mod,
      { width: A4[0], height: A4[1], count: 1 },
      slice,
      () => undefined,
    );
    const out = await drawTemplate(
      { mod, native, faces },
      blank,
      { spec: { kind: 'blank' } },
      { width: A4[0], height: A4[1], count: 1 },
      slice,
      () => undefined,
    );
    expect(out).toBe(blank);
    const sq = await build({ kind: 'square' }, ...A4);
    expect(findTrailerId(sq)).not.toEqual(findTrailerId(await build({ kind: 'square' }, ...A4)));
  });
});
