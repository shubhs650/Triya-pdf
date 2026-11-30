// Spike S36 (M15-02, D-82): Import as layer. Pages of another PDF placed on
// this document's pages as page content on a new layer, in front of or
// behind the page, with the source's own layers as sub-layers.
//
//  1. PDFium (the Work worker's copy, as the vector overlay does, M12-16):
//     a scratch document gets one form per source page used
//     (FPDF_NewXObjectFromPage: drawing, fonts and images copied untouched,
//     no comments, /Rotate and /CropBox folded into the form's /BBox and
//     /Matrix), and is written in full.
//  2. Tint (optional): the overlay's Recolourer makes a recoloured copy of
//     each form in the scratch document's numbering.
//  3. The form's whole object graph is copied into the target, numbered from
//     the first free number. One copy serves every target page.
//  4. Layers: a new group for the import; each source group the form uses
//     (paired source → scratch by vectorOverlay's pairLayers, then scratch →
//     target by the copy) becomes a sub-layer, nested as in the source's
//     /Order and off where the source had it off.
//  5. Each target page gets its Behind or Front stream (pageContent.ts).
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import type { PdfiumNative } from '@embedpdf/engines/pdfium';
import type { Rgb } from '../../src/model/compare/overlay.ts';
import { Recolourer, type ObjectSink } from '../../src/model/compare/vector/recolour.ts';
import {
  D,
  N,
  PdfRef,
  PdfStream,
  isDict,
  nameOf,
  type PdfDict,
  type PdfValue,
} from '../../src/model/pdf/objects.ts';
import { PdfReader } from '../../src/model/pdf/reader.ts';
import { docPtrOf, rawCall } from '../../src/workers/render/pdfium.ts';
import { FPDF_NO_INCREMENTAL, saveWithFlags } from '../../src/workers/render/save/writer.ts';
import { pageResources, pairLayers } from '../../src/workers/work/vectorOverlay.ts';
import type { Edit } from './edit.ts';
import { addGroups, groupDict, mapOrder, sourceOrder } from './layers.ts';
import { keepImports, keepMarks } from './keep.ts';
import { pageBox, readTriya, writePage, type ImportEntry } from './pageContent.ts';
import { fitCentre, type Placement } from './placement.ts';

export interface ImportRequest {
  /** EmbedPDF's id of the source, open in this PDFium. */
  sourceId: string;
  /** The source's bytes read by our object layer (its layers), or null (encrypted beyond our reader). */
  sourceReader: PdfReader | null;
  /** Source pages (0-based) used. */
  sourcePages: number[];
  /** Target page (0-based) → which of `sourcePages` goes there, and where (default: fit, centred). */
  targets: { page: number; source: number; place?: Placement }[];
  z: 'front' | 'behind';
  /** 0–1; below 1 the form becomes a transparency group drawn through /ca and /CA. */
  opacity: number;
  /** Every ink of the import in one colour, 0–255 per channel (lightness kept), or null for its own colours. */
  tint: Rgb | null;
  /** The new layer's name. */
  layerName: string;
  /** For the Triya data. */
  id: string;
  now: string;
}

export interface ImportStats {
  forms: number;
  copied: number;
  sublayers: number;
  pages: number;
  ms: { scratch: number; copy: number; pages: number };
}

interface Env {
  mod: WrappedPdfiumModule;
  native: PdfiumNative;
}

/** Step 1: the scratch document, one page holding one form per source page. */
function scratch(env: Env, req: ImportRequest): Uint8Array {
  const { mod, native } = env;
  const out = rawCall(mod, 'FPDF_CreateNewDocument');
  if (!out) throw new Error('scratch document');
  try {
    const src = docPtrOf(native, req.sourceId);
    req.sourcePages.forEach((sp, i) => {
      const page = rawCall(mod, 'FPDFPage_New', out, i, 100, 100);
      const x = rawCall(mod, 'FPDF_NewXObjectFromPage', out, src, sp);
      if (!x) throw new Error('the page could not be copied');
      try {
        const form = rawCall(mod, 'FPDF_NewFormObjectFromXObject', x);
        rawCall(mod, 'FPDFPage_InsertObject', page, form);
      } finally {
        rawCall(mod, 'FPDF_CloseXObject', x);
      }
      rawCall(mod, 'FPDFPage_GenerateContent', page);
      rawCall(mod, 'FPDF_ClosePage', page);
    });
    return saveWithFlags(mod, out, FPDF_NO_INCREMENTAL);
  } finally {
    rawCall(mod, 'FPDF_CloseDocument', out);
  }
}

/** The form a scratch page draws. */
async function formOf(r: PdfReader, page: PdfDict): Promise<PdfRef> {
  const res = await r.resolve(page.get('Resources'));
  const xo = isDict(res) ? await r.resolve(res.get('XObject')) : undefined;
  const ref = isDict(xo) ? [...xo.values()][0] : undefined;
  if (!(ref instanceof PdfRef)) throw new Error('no form on the scratch page');
  return ref;
}

/** The displayed size of a form: its /BBox through its /Matrix. */
function outputSize(dict: PdfDict): { w: number; h: number } {
  const bb = dict.get('BBox');
  const mm = dict.get('Matrix');
  const b = (Array.isArray(bb) ? bb : [0, 0, 0, 0]) as number[];
  const m = (Array.isArray(mm) && mm.length === 6 ? mm : [1, 0, 0, 1, 0, 0]) as number[];
  const [a = 1, bq = 0, c = 0, d = 1] = m;
  const [x0 = 0, y0 = 0, x1 = 0, y1 = 0] = b;
  const xs = [a * x0 + c * y0, a * x1 + c * y0, a * x0 + c * y1, a * x1 + c * y1];
  const ys = [bq * x0 + d * y0, bq * x1 + d * y0, bq * x0 + d * y1, bq * x1 + d * y1];
  return { w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) };
}

export async function importAsLayer(env: Env, e: Edit, req: ImportRequest): Promise<ImportStats> {
  const t0 = performance.now();
  const sbytes = scratch(env, req);
  const sr = await PdfReader.open(sbytes);
  const spages = await sr.pages();
  const t1 = performance.now();

  // Step 2: tinted copies live in an overlay over the scratch document.
  const overlay = new Map<number, PdfValue>();
  let snext = sr.maxObjNum();
  const sink: ObjectSink = {
    alloc: () => snext++,
    put: (num, v) => {
      overlay.set(num, v);
    },
    putStream: (num, dict, data) => {
      overlay.set(num, new PdfStream(dict, data));
      return Promise.resolve();
    },
  };
  const sget = async (ref: PdfRef): Promise<PdfValue> =>
    overlay.has(ref.num) ? (overlay.get(ref.num) ?? null) : sr.get(ref);
  const forms: PdfRef[] = [];
  const recolour = req.tint ? new Recolourer(sr, sink) : null;
  for (const p of spages) {
    const f = await formOf(sr, p.dict);
    forms.push(recolour && req.tint ? await recolour.form(f, req.tint, 'a', true) : f);
  }

  // Step 3: the graph, copied once.
  const memo = new Map<number, number>();
  const ocgCopies = new Map<number, number>(); // scratch → target
  const copy = async (v: PdfValue): Promise<PdfValue> => {
    if (v instanceof PdfRef) {
      const hit = memo.get(v.num);
      if (hit !== undefined) return new PdfRef(hit);
      const num = e.alloc();
      memo.set(v.num, num);
      const o = await sget(v);
      if (o instanceof PdfStream) {
        const d = (await copy(o.dict)) as PdfDict;
        // Overlay streams are plain; scratch streams keep their filters.
        if (overlay.has(v.num)) e.stream(d, o.raw, num);
        else e.put(num, new PdfStream(d, o.raw));
      } else {
        const c = await copy(o);
        if (isDict(c) && nameOf(c.get('Type')) === 'OCG') ocgCopies.set(v.num, num);
        e.put(num, c);
      }
      return new PdfRef(num);
    }
    if (Array.isArray(v)) return Promise.all(v.map(copy));
    if (isDict(v)) {
      const d: PdfDict = new Map();
      for (const [k, x] of v) d.set(k, await copy(x));
      return d;
    }
    return v;
  };
  const targetForms: { ref: PdfRef; size: { w: number; h: number } }[] = [];
  for (const f of forms) {
    const ref = (await copy(f)) as PdfRef;
    const s = await e.get(ref);
    if (!(s instanceof PdfStream)) throw new Error('form');
    const d = new Map(s.dict);
    // An isolated transparency group, so opacity applies to the import as a whole.
    if (req.opacity < 1 && !d.has('Group'))
      d.set('Group', D({ S: N('Transparency'), I: true, CS: N('DeviceRGB') }));
    e.put(ref.num, new PdfStream(d, s.raw));
    targetForms.push({ ref, size: outputSize(d) });
  }
  const t2 = performance.now();

  // Step 4: the layer and its sub-layers.
  const layer = e.add(groupDict(req.layerName));
  const srcToTarget = new Map<number, number>();
  let order: PdfValue[] = [];
  const off = new Set<number>();
  if (req.sourceReader) {
    const src = req.sourceReader;
    const srcPages = await src.pages();
    for (let i = 0; i < req.sourcePages.length; i++) {
      const sp = srcPages[req.sourcePages[i] ?? -1];
      const scratchForm = await formOf(sr, spages[i]?.dict ?? new Map<string, PdfValue>());
      const fo = await sr.get(scratchForm);
      if (!sp || !(fo instanceof PdfStream)) continue;
      await pairLayers(
        src,
        await pageResources(src, sp.dict),
        sr,
        fo.dict.get('Resources'),
        (sn, scn, kind) => {
          const t = kind === 'OCG' ? ocgCopies.get(scn) : undefined;
          if (t !== undefined) srcToTarget.set(sn, t);
        },
      );
    }
    const cat = await src.resolve(src.trailer.get('Root'));
    if (isDict(cat)) {
      const so = await sourceOrder((v) => src.resolve(v), cat);
      order = mapOrder(so.order, srcToTarget, so.all);
      for (const n of so.off) {
        const t = srcToTarget.get(n);
        if (t !== undefined) off.add(t);
      }
    }
  } else {
    // Unreadable source: its groups as they are, listed flat, shown.
    order = [...ocgCopies.values()].map((n) => new PdfRef(n));
  }
  const subs = [...new Set([...srcToTarget.values(), ...ocgCopies.values()])];
  await addGroups(
    e,
    [{ ref: layer, on: true }, ...subs.map((n) => ({ ref: new PdfRef(n), on: !off.has(n) }))],
    order.length ? [layer, order] : [layer],
  );

  // Step 5: the pages.
  const t3 = performance.now();
  const gsCache = new Map<number, PdfRef>();
  const stateFor = (o: number): PdfRef | null => {
    if (o >= 1) return null;
    const k = Math.round(o * 1000);
    let r = gsCache.get(k);
    if (!r) gsCache.set(k, (r = e.add(D({ Type: N('ExtGState'), ca: k / 1000, CA: k / 1000 }))));
    return r;
  };
  const tpages = await e.r.pages();
  for (const t of req.targets) {
    const tp = tpages[t.page];
    const f = targetForms[t.source];
    if (!tp || !f) continue;
    const page = (await e.get(tp.num)) as PdfDict;
    const box = await pageBox(e, page);
    const old = await readTriya(e, page);
    const entry: ImportEntry = {
      id: req.id,
      layer,
      form: f.ref,
      z: req.z,
      place: t.place ?? fitCentre(f.size, box.crop, box.rotate),
      size: f.size,
      opacity: req.opacity,
    };
    const kept = await keepImports(e, page);
    await writePage(e, tp.num, page, {
      imports: [...old.imports, entry],
      marks: await keepMarks(e, page),
      stateFor: (o) => kept(o) ?? stateFor(o),
      now: req.now,
    });
  }
  return {
    forms: targetForms.length,
    copied: memo.size,
    sublayers: subs.length,
    pages: req.targets.length,
    ms: { scratch: t1 - t0, copy: t2 - t1, pages: performance.now() - t3 },
  };
}

/**
 * Move or resize imported content: only the placement changes. The page's
 * Behind/Front streams are rewritten in place and its Triya data updated;
 * the form, the layer and every other object stay as they are.
 */
export async function moveImport(
  e: Edit,
  pageIndex: number,
  id: string,
  place: Placement,
  now: string,
): Promise<void> {
  const tp = (await e.r.pages())[pageIndex];
  if (!tp) throw new Error('page');
  const page = (await e.get(tp.num)) as PdfDict;
  const old = await readTriya(e, page);
  await writePage(e, tp.num, page, {
    imports: old.imports.map((i) => (i.id === id ? { ...i, place } : i)),
    marks: await keepMarks(e, page),
    stateFor: await keepImports(e, page),
    now,
  });
}
