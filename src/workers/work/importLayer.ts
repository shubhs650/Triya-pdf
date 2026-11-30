// Import as layer in the Work worker (M15-11, D-82, ADR-036 Amendment 2
// decisions 1–3; spike S36 importLayer.ts). Pages of another PDF placed on
// this document's pages as page content on a layer, in front of or behind the
// page, with the source's own layers as sub-layers.
//
//  1. A scratch document in PDFium gets one form per source page used
//     (FPDF_NewXObjectFromPage, as the vector overlay makes them: drawing,
//     fonts and images copied untouched, no comments, /Rotate and /CropBox
//     folded into the form), written in full and read by our object layer.
//  2. Tint (optional): the overlay's Recolourer makes a recoloured copy.
//  3. Each form's object graph is copied into the document once, numbered
//     from the first free number. One copy serves every target page.
//  4. Layers: a new group (or an earlier import's group) and each source
//     group the forms use as a sub-layer, nested as in the source's /Order
//     and off where the source had it off. The catalog's Triya data lists the
//     import layers and their sub-layers (/ImportLayers), so the Layers pane
//     offers Move or resize and Delete for them.
//  5. Each target page gets the import in its Behind or Front stream
//     (pageContent/), its page marks kept as they are.
//
// Built on the document's current state, handed back as whole objects for the
// Render worker's `pagesApply` (one undo step, one incremental Ctrl+S, rule 7;
// capability modify, rule 9). Cancellable between pages (rule 2).
import type { PdfiumNative } from '@embedpdf/engines/pdfium';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { RpcError } from '../../engine/errors';
import { movedPlacement, type ImportZ, type LayerChoice, type Tint } from '../../model/importLayer';
import { Recolourer, type ObjectSink } from '../../model/compare/vector/recolour';
import {
  D,
  N,
  PdfRef,
  PdfStream,
  PdfString,
  isDict,
  nameOf,
  type PdfDict,
  type PdfValue,
} from '../../model/pdf/objects';
import { PdfReader, type Inflate } from '../../model/pdf/reader';
import { docPtrOf, rawCall } from '../render/pdfium';
import { FPDF_NO_INCREMENTAL, saveWithFlags } from '../render/save/writer';
import { readTriya, statesOnPage, writePage, type ImportEntry } from './pageContent/content';
import { catalog, dictCopy, privateOf, withPrivate, type Edit } from './pageContent/edit';
import { keepMarks } from './pageContent/keep';
import { groupDict, setGroups } from './pageContent/layers';
import type { Placement } from './pageContent/placement';
import type { JobSlice } from './scheduler';
import { pageResources, pairLayers } from './vectorOverlay';

/** The catalog's Triya data key listing the import layers. */
export const IMPORT_LAYERS_KEY = 'ImportLayers';

export interface ImportSource {
  /** EmbedPDF's id of the source, open in this PDFium. */
  engineId: string;
  /** The source read by our object layer (its layers). */
  reader: PdfReader;
}

export interface ImportJob {
  /** Source pages (0-based) used. */
  sourcePages: number[];
  /** Target page (0-based) → which of `sourcePages` goes there. */
  targets: { page: number; source: number }[];
  /** Where each import goes on its page (the same on every target). */
  place: Placement;
  z: ImportZ;
  /** 0.05–1; below 1 the form is an isolated transparency group drawn through /ca and /CA. */
  opacity: number;
  tint: Tint;
  layer: LayerChoice;
  /** The import's id in the pages' Triya data. */
  id: string;
  /** D:… for /LastModified. */
  now: string;
}

export interface ImportEnv {
  mod: WrappedPdfiumModule;
  native: PdfiumNative;
  inflate: Inflate;
  slice: JobSlice;
  progress(p: { done: number; total: number }): void;
}

/** An import layer as the catalog lists it. */
export interface ImportLayerEntry {
  layer: number;
  subs: number[];
}

/** The import layers the document lists (its catalog's Triya data). */
export async function readImportLayers(e: Edit): Promise<ImportLayerEntry[]> {
  const cat = await catalog(e);
  const priv = await privateOf(e, cat.dict);
  const list = priv ? await e.resolve(priv.get(IMPORT_LAYERS_KEY)) : undefined;
  const out: ImportLayerEntry[] = [];
  for (const v of Array.isArray(list) ? list : []) {
    const d = await e.resolve(v);
    if (!isDict(d)) continue;
    const l = d.get('L');
    const subs = await e.resolve(d.get('Subs'));
    if (!(l instanceof PdfRef)) continue;
    out.push({
      layer: l.num,
      subs: (Array.isArray(subs) ? subs : [])
        .filter((x): x is PdfRef => x instanceof PdfRef)
        .map((x) => x.num),
    });
  }
  return out;
}

async function writeImportLayers(e: Edit, list: ImportLayerEntry[], now: string): Promise<void> {
  const cat = await catalog(e);
  await withPrivate(
    e,
    cat.dict,
    (priv) => {
      if (list.length)
        priv.set(
          IMPORT_LAYERS_KEY,
          list.map((l) => D({ L: new PdfRef(l.layer), Subs: l.subs.map((s) => new PdfRef(s)) })),
        );
      else priv.delete(IMPORT_LAYERS_KEY);
    },
    now,
  );
  e.put(cat.ref.num, cat.dict);
}

/** Step 1: the scratch document, one page holding one form per source page. */
function scratch(env: ImportEnv, source: ImportSource, pages: readonly number[]): Uint8Array {
  const { mod, native } = env;
  const out = rawCall(mod, 'FPDF_CreateNewDocument');
  if (!out) throw new RpcError('import-failed', 'The scratch document could not be made');
  try {
    const src = docPtrOf(native, source.engineId);
    pages.forEach((sp, i) => {
      const page = rawCall(mod, 'FPDFPage_New', out, i, 100, 100);
      const x = rawCall(mod, 'FPDF_NewXObjectFromPage', out, src, sp);
      if (!x) throw new RpcError('import-failed', 'The page could not be copied');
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
  if (!(ref instanceof PdfRef)) throw new RpcError('import-failed', 'No form on the scratch page');
  return ref;
}

/** The displayed size of a form: its /BBox through its /Matrix. */
export function outputSize(dict: PdfDict): { w: number; h: number } {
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

/** The source's /Order, which of its groups are off, and every group it has. */
async function sourceOrder(
  r: PdfReader,
): Promise<{ order: PdfValue[]; off: Set<number>; all: number[] }> {
  const cat = await r.resolve(r.trailer.get('Root'));
  const ocp = isDict(cat) ? await r.resolve(cat.get('OCProperties')) : undefined;
  if (!isDict(ocp)) return { order: [], off: new Set(), all: [] };
  const d = await r.resolve(ocp.get('D'));
  const order = isDict(d) ? await r.resolve(d.get('Order')) : undefined;
  const ocgs = await r.resolve(ocp.get('OCGs'));
  const all = (Array.isArray(ocgs) ? ocgs : [])
    .filter((x): x is PdfRef => x instanceof PdfRef)
    .map((x) => x.num);
  const nums = async (k: string): Promise<Set<number>> => {
    const v = isDict(d) ? await r.resolve(d.get(k)) : undefined;
    return new Set(
      (Array.isArray(v) ? v : []).filter((x): x is PdfRef => x instanceof PdfRef).map((x) => x.num),
    );
  };
  const baseOff = isDict(d) && nameOf(d.get('BaseState')) === 'OFF';
  const on = await nums('ON');
  const offList = await nums('OFF');
  const off = new Set(all.filter((n) => (baseOff ? !on.has(n) : offList.has(n))));
  return { order: Array.isArray(order) ? await resolveOrder(r, order) : [], off, all };
}

/** /Order with nested arrays resolved (an indirect array is allowed there). */
async function resolveOrder(r: PdfReader, a: readonly PdfValue[], depth = 0): Promise<PdfValue[]> {
  const out: PdfValue[] = [];
  for (const x of a) {
    if (x instanceof PdfRef) {
      const v = await r.get(x);
      if (Array.isArray(v) && depth < 16) out.push(await resolveOrder(r, v, depth + 1));
      else out.push(x);
    } else if (Array.isArray(x) && depth < 16) out.push(await resolveOrder(r, x, depth + 1));
    else out.push(x);
  }
  return out;
}

/**
 * The source's /Order with its groups mapped to their copies (groups the
 * import does not use are left out, empty nested lists dropped), then any
 * copied group the order did not list.
 */
export function mapOrder(
  order: readonly PdfValue[],
  map: ReadonlyMap<number, number>,
  all: readonly number[],
): PdfValue[] {
  const seen = new Set<number>();
  const walk = (a: readonly PdfValue[]): PdfValue[] => {
    const out: PdfValue[] = [];
    for (const x of a) {
      if (x instanceof PdfRef) {
        const m = map.get(x.num);
        if (m !== undefined) {
          out.push(new PdfRef(m));
          seen.add(x.num);
        }
      } else if (Array.isArray(x)) {
        const inner = walk(x);
        if (inner.some((v) => v instanceof PdfRef || Array.isArray(v))) out.push(inner);
      } else if (x instanceof PdfString) out.push(x);
    }
    return out;
  };
  const out = walk(order);
  for (const n of all) {
    const m = map.get(n);
    if (m !== undefined && !seen.has(n)) out.push(new PdfRef(m));
  }
  for (const [src, m] of map) if (!seen.has(src) && !all.includes(src)) out.push(new PdfRef(m));
  return out;
}

/**
 * /Order with `items` nested under the group `layer`: into the array that
 * follows it (its children), or a new one after it; at the end with the
 * layer when the order does not list it.
 */
export function nestUnder(
  order: readonly PdfValue[],
  layer: number,
  items: readonly PdfValue[],
): PdfValue[] {
  const state = { done: false };
  const walk = (a: readonly PdfValue[]): PdfValue[] => {
    const out: PdfValue[] = [];
    for (let i = 0; i < a.length; i++) {
      const x = a[i];
      if (x === undefined) continue;
      if (Array.isArray(x)) {
        out.push(walk(x));
        continue;
      }
      out.push(x);
      if (!state.done && x instanceof PdfRef && x.num === layer) {
        state.done = true;
        const next = a[i + 1];
        if (Array.isArray(next)) {
          out.push([...walk(next), ...items]);
          i++;
        } else if (items.length) out.push([...items]);
      }
    }
    return out;
  };
  const out = walk(order);
  if (!state.done) {
    out.push(new PdfRef(layer));
    if (items.length) out.push([...items]);
  }
  return out;
}

const arrayOf = async (e: Edit, v: PdfValue | undefined): Promise<PdfValue[]> => {
  const a = await e.resolve(v);
  return Array.isArray(a) ? [...a] : [];
};

/**
 * Adds `groups` to the document's optional content (shown or off in /D) and
 * gives /D /Order `order` (the whole new order). Writes the object that holds
 * /OCProperties: itself when indirect, else the catalog through the edit.
 */
async function addGroups(
  e: Edit,
  groups: readonly { ref: PdfRef; on: boolean }[],
  order: (current: PdfValue[]) => PdfValue[],
): Promise<void> {
  const cat = await catalog(e);
  const ocpVal = cat.dict.get('OCProperties');
  const ocp = await dictCopy(e, ocpVal);
  const before = await arrayOf(e, ocp.get('OCGs'));
  const had = new Set(before.filter((v): v is PdfRef => v instanceof PdfRef).map((v) => v.num));
  const ocgs = [...before];
  for (const g of groups) if (!had.has(g.ref.num)) ocgs.push(g.ref);
  ocp.set('OCGs', ocgs);
  const dVal = ocp.get('D');
  const d = await dictCopy(e, dVal);
  if (!d.has('Name')) d.set('Name', PdfString.of('Default'));
  // A file with layers but no /Order lists its groups in /OCGs order: keep them listed.
  const current = d.has('Order') ? await arrayOf(e, d.get('Order')) : [...before];
  d.set('Order', order(current));
  const baseOff = nameOf(d.get('BaseState')) === 'OFF';
  const listKey = baseOff ? 'ON' : 'OFF';
  const list = await arrayOf(e, d.get(listKey));
  for (const g of groups) if (g.on === baseOff) list.push(g.ref);
  if (list.length) d.set(listKey, list);
  if (dVal instanceof PdfRef) e.put(dVal.num, d);
  else ocp.set('D', d);
  if (ocpVal instanceof PdfRef) e.put(ocpVal.num, ocp);
  else {
    cat.dict.set('OCProperties', ocp);
    e.put(cat.ref.num, cat.dict);
  }
}

export interface ImportResult {
  /** The import's layer (its group's object number). */
  layer: number;
  /** Pages (0-based) written. */
  pages: number[];
}

/** Imports `job` from `source` into the document `e` edits. */
export async function importAsLayer(
  env: ImportEnv,
  e: Edit,
  source: ImportSource,
  job: ImportJob,
): Promise<ImportResult> {
  const used = [...new Set(job.targets.map((t) => t.source))].sort((a, b) => a - b);
  const sourcePages = used.map((i) => job.sourcePages[i] ?? 0);
  const sbytes = scratch(env, source, sourcePages);
  const sr = await PdfReader.open(sbytes, env.inflate);
  const spages = await sr.pages();
  await env.slice.checkpoint();

  // Step 2: tinted copies live in an overlay over the scratch document.
  const overlay = new Map<number, PdfValue>();
  let snext = sr.maxObjNum();
  for (const k of sr.xref.keys()) snext = Math.max(snext, k + 1);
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
  const recolour = job.tint ? new Recolourer(sr, sink, () => env.slice.checkpoint()) : null;
  const scratchForms: PdfRef[] = [];
  const forms: PdfRef[] = [];
  for (const p of spages) {
    const f = await formOf(sr, p.dict);
    scratchForms.push(f);
    forms.push(recolour && job.tint ? await recolour.form(f, job.tint, 'a', true) : f);
  }

  // The source's groups as the scratch has them: the scratch copies a group
  // once per page, so two pages' copies of one source group become one.
  const scratchToSrc = new Map<number, number>();
  const src = source.reader;
  const srcPages = await src.pages();
  for (let i = 0; i < sourcePages.length; i++) {
    const sp = srcPages[sourcePages[i] ?? -1];
    const fo = await sr.get(scratchForms[i] ?? new PdfRef(0));
    if (!sp || !(fo instanceof PdfStream)) continue;
    await pairLayers(
      src,
      await pageResources(src, sp.dict),
      sr,
      fo.dict.get('Resources'),
      (sn, scn, kind) => {
        if (kind === 'OCG') scratchToSrc.set(scn, sn);
      },
    );
  }

  // Step 3: the graph, copied once.
  const memo = new Map<number, number>();
  const srcToDoc = new Map<number, number>(); // source group → document
  const ocgCopies = new Map<number, number>(); // scratch → document
  const copy = async (v: PdfValue): Promise<PdfValue> => {
    if (v instanceof PdfRef) {
      const hit = memo.get(v.num);
      if (hit !== undefined) return new PdfRef(hit);
      const sn = scratchToSrc.get(v.num);
      const same = sn === undefined ? undefined : srcToDoc.get(sn);
      if (same !== undefined) {
        memo.set(v.num, same);
        return new PdfRef(same);
      }
      const num = e.alloc();
      memo.set(v.num, num);
      if (sn !== undefined) srcToDoc.set(sn, num);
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
    if (Array.isArray(v)) {
      const out: PdfValue[] = [];
      for (const x of v) out.push(await copy(x));
      return out;
    }
    if (isDict(v)) {
      const d: PdfDict = new Map();
      for (const [k, x] of v) d.set(k, await copy(x));
      return d;
    }
    return v;
  };
  const docForms: { ref: PdfRef; size: { w: number; h: number } }[] = [];
  for (const f of forms) {
    await env.slice.checkpoint();
    const ref = (await copy(f)) as PdfRef;
    const s = await e.get(ref);
    if (!(s instanceof PdfStream)) throw new RpcError('import-failed', 'The form was not copied');
    const d = new Map(s.dict);
    // An isolated transparency group, so opacity applies to the import as a whole.
    if (job.opacity < 1 && !d.has('Group'))
      d.set('Group', D({ S: N('Transparency'), I: true, CS: N('DeviceRGB') }));
    e.put(ref.num, new PdfStream(d, s.raw));
    docForms.push({ ref, size: outputSize(d) });
  }

  // Step 4: the layer and its sub-layers.
  const known = await readImportLayers(e);
  let entry: ImportLayerEntry;
  let layer: PdfRef;
  if ('id' in job.layer) {
    const id = job.layer.id;
    const hit = known.find((l) => l.layer === id);
    if (!hit) throw new RpcError('import-layer-gone', 'The layer is no longer an import layer');
    entry = { layer: hit.layer, subs: [...hit.subs] };
    layer = new PdfRef(hit.layer);
  } else {
    layer = e.add(groupDict(job.layer.name.trim() || 'Import', 'both'));
    entry = { layer: layer.num, subs: [] };
  }
  const so = await sourceOrder(src);
  let subOrder = mapOrder(so.order, srcToDoc, so.all);
  const off = new Set<number>();
  for (const n of so.off) {
    const t = srcToDoc.get(n);
    if (t !== undefined) off.add(t);
  }
  // Groups the forms use that the source's own pairing missed: listed flat, shown.
  const listed = new Set(srcToDoc.values());
  const extra = [...ocgCopies.values()].filter((n) => !listed.has(n));
  subOrder = [...subOrder, ...extra.map((n) => new PdfRef(n))];
  const subs = [...new Set([...srcToDoc.values(), ...extra])];
  entry.subs.push(...subs.filter((n) => !entry.subs.includes(n)));
  const isNew = !('id' in job.layer);
  await addGroups(
    e,
    [
      ...(isNew ? [{ ref: layer, on: true }] : []),
      ...subs.map((n) => ({ ref: new PdfRef(n), on: !off.has(n) })),
    ],
    (current) => nestUnder(current, layer.num, subOrder),
  );
  await writeImportLayers(
    e,
    isNew ? [...known, entry] : known.map((l) => (l.layer === entry.layer ? entry : l)),
    job.now,
  );

  // Step 5: the pages.
  const states = new Map<number, PdfRef>();
  const tpages = await e.r.pages();
  const written: number[] = [];
  for (let k = 0; k < job.targets.length; k++) {
    const t = job.targets[k];
    if (!t) continue;
    if (k % 20 === 0) {
      await env.slice.checkpoint();
      env.progress({ done: k, total: job.targets.length });
    }
    const tp = tpages[t.page];
    const f = docForms[used.indexOf(t.source)];
    if (!tp || !f) continue;
    const page = (await e.get(tp.num)) as PdfDict;
    const old = await readTriya(e, page);
    const onPage = await statesOnPage(e, page);
    const next: ImportEntry = {
      id: job.id,
      layer,
      form: f.ref,
      z: job.z,
      place: job.place,
      size: f.size,
      opacity: job.opacity,
    };
    const changed = await writePage(e, tp.num, page, {
      imports: [...old.imports, next],
      marks: await keepMarks(e, page),
      stateFor: (o) => {
        if (o >= 1) return null;
        const key = Math.round(o * 1000);
        const have = onPage.get(key) ?? states.get(key);
        if (have) return have;
        const ref = e.add(D({ Type: N('ExtGState'), ca: key / 1000, CA: key / 1000 }));
        states.set(key, ref);
        return ref;
      },
      now: job.now,
    });
    if (changed) written.push(t.page);
  }
  env.progress({ done: job.targets.length, total: job.targets.length });
  return { layer: layer.num, pages: written };
}

/** One import on a page, as the Move or resize preview needs it. */
export interface PlacedImport {
  page: number;
  id: string;
  place: Placement;
  size: { w: number; h: number };
  z: ImportZ;
}

/** Every import on the layer `layer`, page by page. */
export async function readImports(
  e: Edit,
  layer: number,
  slice: JobSlice,
): Promise<PlacedImport[]> {
  const out: PlacedImport[] = [];
  const pages = await e.r.pages();
  for (let i = 0; i < pages.length; i++) {
    if (i % 100 === 0) await slice.checkpoint();
    const pg = pages[i];
    if (!pg) continue;
    const t = await readTriya(e, pg.dict);
    for (const imp of t.imports)
      if (imp.layer.num === layer)
        out.push({ page: i, id: imp.id, place: imp.place, size: imp.size, z: imp.z });
  }
  return out;
}

/**
 * Move or resize imported content: every import on `layer` moved, scaled and
 * turned as the preview was (`from` → `to`). Only the pages' own Triya
 * streams and data change; the forms, the layer and every other object stay.
 */
export async function moveImports(
  e: Edit,
  layer: number,
  from: Placement,
  to: Placement,
  now: string,
  slice: JobSlice,
): Promise<number[]> {
  const pages = await e.r.pages();
  const written: number[] = [];
  for (let i = 0; i < pages.length; i++) {
    if (i % 50 === 0) await slice.checkpoint();
    const pg = pages[i];
    if (!pg) continue;
    const page = (await e.get(pg.num)) as PdfDict;
    const t = await readTriya(e, page);
    if (!t.imports.some((imp) => imp.layer.num === layer)) continue;
    const onPage = await statesOnPage(e, page);
    const changed = await writePage(e, pg.num, page, {
      imports: t.imports.map((imp) =>
        imp.layer.num === layer ? { ...imp, place: movedPlacement(imp.place, from, to) } : imp,
      ),
      marks: await keepMarks(e, page),
      stateFor: (o) => (o >= 1 ? null : (onPage.get(Math.round(o * 1000)) ?? null)),
      now,
    });
    if (changed) written.push(i);
  }
  return written;
}

/**
 * Deletes an import layer: its content leaves every page, and the layer and
 * its sub-layers leave the document's optional content and the catalog's list.
 */
export async function deleteImportLayer(
  e: Edit,
  layer: number,
  now: string,
  slice: JobSlice,
): Promise<number[]> {
  const known = await readImportLayers(e);
  const hit = known.find((l) => l.layer === layer);
  if (!hit) throw new RpcError('import-layer-gone', 'The layer is no longer an import layer');
  const pages = await e.r.pages();
  const written: number[] = [];
  for (let i = 0; i < pages.length; i++) {
    if (i % 50 === 0) await slice.checkpoint();
    const pg = pages[i];
    if (!pg) continue;
    const page = (await e.get(pg.num)) as PdfDict;
    const t = await readTriya(e, page);
    if (!t.imports.some((imp) => imp.layer.num === layer)) continue;
    const onPage = await statesOnPage(e, page);
    const changed = await writePage(e, pg.num, page, {
      imports: t.imports.filter((imp) => imp.layer.num !== layer),
      marks: await keepMarks(e, page),
      stateFor: (o) => (o >= 1 ? null : (onPage.get(Math.round(o * 1000)) ?? null)),
      now,
    });
    if (changed) written.push(i);
  }
  await setGroups(e, [], [hit.layer, ...hit.subs], '');
  await writeImportLayers(
    e,
    known.filter((l) => l.layer !== layer),
    now,
  );
  return written;
}

const FPDF_REVERSE_BYTE_ORDER = 0x10; // RGBA, as ImageData wants
const FPDFBitmap_BGRA = 4;
/** The preview's longest side (pixels). */
export const MAX_PREVIEW_SIDE = 1600;

/**
 * One source page for the on-page preview: its ink on a transparent ground
 * (no comments, as the import has none), at most `height` pixels high, and its
 * displayed size in points.
 */
export function renderPreview(
  mod: WrappedPdfiumModule,
  docPtr: number,
  pageIndex: number,
  height: number,
): { image: ImageData; size: { w: number; h: number } } {
  const page = rawCall(mod, 'FPDF_LoadPage', docPtr, pageIndex);
  if (!page) throw new RpcError('page-not-loaded', 'The page could not be loaded');
  try {
    const pw = rawCall(mod, 'FPDF_GetPageWidthF', page);
    const ph = rawCall(mod, 'FPDF_GetPageHeightF', page);
    const k = Math.min(height / Math.max(ph, 1), MAX_PREVIEW_SIDE / Math.max(pw, ph, 1));
    const w = Math.max(1, Math.round(pw * k));
    const h = Math.max(1, Math.round(ph * k));
    const bmp = rawCall(mod, 'FPDFBitmap_CreateEx', w, h, FPDFBitmap_BGRA, 0, 0);
    if (!bmp) throw new RpcError('preview-memory', 'The preview could not be made');
    try {
      rawCall(mod, 'FPDFBitmap_FillRect', bmp, 0, 0, w, h, 0);
      rawCall(mod, 'FPDF_RenderPageBitmap', bmp, page, 0, 0, w, h, 0, FPDF_REVERSE_BYTE_ORDER);
      const buf = rawCall(mod, 'FPDFBitmap_GetBuffer', bmp);
      const stride = rawCall(mod, 'FPDFBitmap_GetStride', bmp);
      const heap = (mod.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
      const rgba = new Uint8ClampedArray(w * h * 4);
      for (let y = 0; y < h; y++)
        rgba.set(heap.subarray(buf + y * stride, buf + y * stride + w * 4), y * w * 4);
      return { image: new ImageData(rgba, w, h), size: { w: pw, h: ph } };
    } finally {
      rawCall(mod, 'FPDFBitmap_Destroy', bmp);
    }
  } finally {
    rawCall(mod, 'FPDF_ClosePage', page);
  }
}
