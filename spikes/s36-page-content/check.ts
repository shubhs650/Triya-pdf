// Spike S36 (M15-02): checks of the packs, on the app's engine and our object
// reader. Each answers one question of the plan (§2).
import {
  PdfRef,
  PdfStream,
  PdfString,
  isDict,
  nameOf,
  type PdfDict,
  type PdfValue,
} from '../../src/model/pdf/objects.ts';
import { PdfReader, inflateStream } from '../../src/model/pdf/reader.ts';
import { docPtrOf, rawCall } from '../../src/workers/render/pdfium.ts';
import { layerCopy } from '../../src/workers/shared/layerCopy.ts';
import type { Engine } from '../s34-measure-markups/engine.ts';
import { Edit } from './edit.ts';
import { readTriya } from './pageContent.ts';

export interface Image {
  width: number;
  height: number;
  rgba: Uint8Array;
}

let seq = 0;

/** Pages of `bytes` drawn by PDFium as the app's tiles (flags 0) or its print (FPDF_PRINTING). */
export async function render(
  e: Engine,
  bytes: Uint8Array,
  pages: number[],
  scale: number,
  print = false,
): Promise<Image[]> {
  const id = `s36-check-${String(++seq)}`;
  const doc = await e.native
    .openDocumentBuffer({ id, content: bytes.slice().buffer }, {})
    .toPromise();
  const out: Image[] = [];
  try {
    for (const p of pages) {
      const page = rawCall(e.mod, 'FPDF_LoadPage', docPtrOf(e.native, id), p);
      const w = Math.round(rawCall(e.mod, 'FPDF_GetPageWidthF', page) * scale);
      const h = Math.round(rawCall(e.mod, 'FPDF_GetPageHeightF', page) * scale);
      const bmp = rawCall(e.mod, 'FPDFBitmap_Create', w, h, 0);
      rawCall(e.mod, 'FPDFBitmap_FillRect', bmp, 0, 0, w, h, 0xffffffff);
      rawCall(e.mod, 'FPDF_RenderPageBitmap', bmp, page, 0, 0, w, h, 0, print ? 0x800 : 0);
      const buf = rawCall(e.mod, 'FPDFBitmap_GetBuffer', bmp);
      const stride = rawCall(e.mod, 'FPDFBitmap_GetStride', bmp);
      const heap = (e.mod.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
      const rgba = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y++)
        for (let x = 0; x < w; x++) {
          const a = buf + y * stride + x * 4;
          const o = (y * w + x) * 4;
          rgba[o] = heap[a + 2] ?? 0;
          rgba[o + 1] = heap[a + 1] ?? 0;
          rgba[o + 2] = heap[a] ?? 0;
          rgba[o + 3] = 255;
        }
      rawCall(e.mod, 'FPDFBitmap_Destroy', bmp);
      rawCall(e.mod, 'FPDF_ClosePage', page);
      out.push({ width: w, height: h, rgba });
    }
  } finally {
    await e.native.closeDocument(doc).toPromise();
  }
  return out;
}

/** Share of pixels that differ by more than `tol` in any channel. */
export function diff(a: Image, b: Image, tol = 24): number {
  if (a.width !== b.width || a.height !== b.height) return 1;
  let n = 0;
  for (let i = 0; i < a.rgba.length; i += 4)
    if (
      Math.abs((a.rgba[i] ?? 0) - (b.rgba[i] ?? 0)) > tol ||
      Math.abs((a.rgba[i + 1] ?? 0) - (b.rgba[i + 1] ?? 0)) > tol ||
      Math.abs((a.rgba[i + 2] ?? 0) - (b.rgba[i + 2] ?? 0)) > tol
    )
      n++;
  return n / (a.width * a.height);
}

/** Pixels "near" an RGB colour (0–255) in a region given as fractions of the page. */
export function colourCount(
  img: Image,
  rgb: [number, number, number],
  region: [number, number, number, number] = [0, 0, 1, 1],
  tol = 60,
): number {
  const [fx0, fy0, fx1, fy1] = region;
  let n = 0;
  for (let y = Math.floor(fy0 * img.height); y < Math.floor(fy1 * img.height); y++)
    for (let x = Math.floor(fx0 * img.width); x < Math.floor(fx1 * img.width); x++) {
      const o = (y * img.width + x) * 4;
      if (
        Math.abs((img.rgba[o] ?? 0) - rgb[0]) +
          Math.abs((img.rgba[o + 1] ?? 0) - rgb[1]) +
          Math.abs((img.rgba[o + 2] ?? 0) - rgb[2]) <
        tol
      )
        n++;
    }
  return n;
}

/** Pixels in a region (fractions of the page) whose colour passes `test`. */
export function hueCount(
  img: Image,
  test: (r: number, g: number, b: number) => boolean,
  region: [number, number, number, number] = [0, 0, 1, 1],
): number {
  const [fx0, fy0, fx1, fy1] = region;
  let n = 0;
  for (let y = Math.floor(fy0 * img.height); y < Math.floor(fy1 * img.height); y++)
    for (let x = Math.floor(fx0 * img.width); x < Math.floor(fx1 * img.width); x++) {
      const o = (y * img.width + x) * 4;
      if (test(img.rgba[o] ?? 0, img.rgba[o + 1] ?? 0, img.rgba[o + 2] ?? 0)) n++;
    }
  return n;
}

/** Each page's own content stream numbers in a file. */
export async function ownStreams(bytes: Uint8Array): Promise<number[][]> {
  const r = await PdfReader.open(bytes, inflateStream);
  const out: number[][] = [];
  for (const p of await r.pages()) {
    const c = p.dict.get('Contents');
    const v = await r.resolve(c);
    out.push(
      (Array.isArray(v) ? v : [c])
        .filter((x): x is PdfRef => x instanceof PdfRef)
        .map((x) => x.num),
    );
  }
  return out;
}

export interface LayerInfo {
  num: number;
  name: string;
  on: boolean;
  usage?: string;
}

/** The file's layers and its /D /Order, names in place of references (for the report). */
export async function layersOf(
  bytes: Uint8Array,
): Promise<{ layers: LayerInfo[]; order: unknown[]; as: number }> {
  const r = await PdfReader.open(bytes, inflateStream);
  const cat = await r.resolve(r.trailer.get('Root'));
  const ocp = isDict(cat) ? await r.resolve(cat.get('OCProperties')) : undefined;
  if (!isDict(ocp)) return { layers: [], order: [], as: 0 };
  const d = await r.resolve(ocp.get('D'));
  const list = async (v: PdfValue | undefined): Promise<number[]> => {
    const a = await r.resolve(v);
    return (Array.isArray(a) ? a : [])
      .filter((x): x is PdfRef => x instanceof PdfRef)
      .map((x) => x.num);
  };
  const off = new Set(isDict(d) ? await list(d.get('OFF')) : []);
  const names = new Map<number, string>();
  const layers: LayerInfo[] = [];
  for (const n of await list(ocp.get('OCGs'))) {
    const g = await r.get(n);
    if (!isDict(g)) continue;
    const name = g.get('Name');
    const u = await r.resolve(g.get('Usage'));
    const pr = isDict(u) ? await r.resolve(u.get('Print')) : undefined;
    const vw = isDict(u) ? await r.resolve(u.get('View')) : undefined;
    const usage =
      isDict(pr) && isDict(vw)
        ? `print ${String(nameOf(pr.get('PrintState')))}, view ${String(nameOf(vw.get('ViewState')))}`
        : undefined;
    names.set(n, name instanceof PdfString ? name.text() : '?');
    layers.push({
      num: n,
      name: names.get(n) ?? '?',
      on: !off.has(n),
      ...(usage ? { usage } : {}),
    });
  }
  const walk = async (v: PdfValue | undefined): Promise<unknown[]> => {
    const a = await r.resolve(v);
    const out: unknown[] = [];
    for (const x of Array.isArray(a) ? a : [])
      if (x instanceof PdfRef) out.push(names.get(x.num) ?? `#${String(x.num)}`);
      else if (x instanceof PdfString) out.push(`(${x.text()})`);
      else if (Array.isArray(x)) out.push(await walk(x));
    return out;
  };
  const as = isDict(d) ? await r.resolve(d.get('AS')) : undefined;
  return {
    layers,
    order: isDict(d) ? await walk(d.get('Order')) : [],
    as: Array.isArray(as) ? as.length : 0,
  };
}

/** The file with these layers switched (the app's layer copy, M12/M15-01). */
export async function withLayers(
  bytes: Uint8Array,
  states: Record<number, boolean>,
): Promise<Uint8Array> {
  return layerCopy(bytes, states, inflateStream);
}

/** Triya data per page, as read back by the next session. */
export async function triyaOf(
  bytes: Uint8Array,
): Promise<{ imports: { id: string; z: string; place: number[] }[]; marks: string[] }[]> {
  const ed = new Edit(await PdfReader.open(bytes, inflateStream));
  const out = [];
  for (const p of await ed.r.pages()) {
    const t = await readTriya(ed, p.dict);
    out.push({
      imports: t.imports.map((i) => ({
        id: i.id,
        z: i.z,
        place: [i.place.cx, i.place.cy, i.place.scale, i.place.rotation],
      })),
      marks: t.marks.map((m) => m.id),
    });
  }
  return out;
}

/** Fonts the Triya resources of every page name: Type0 with an embedded FontFile2, or not. */
export async function markFonts(
  bytes: Uint8Array,
): Promise<{ embedded: number; other: number; names: string[] }> {
  const r = await PdfReader.open(bytes, inflateStream);
  const seen = new Set<number>();
  let embedded = 0;
  let other = 0;
  const names: string[] = [];
  for (const p of await r.pages()) {
    const res = await r.resolve(p.dict.get('Resources'));
    const fonts = isDict(res) ? await r.resolve(res.get('Font')) : undefined;
    if (!isDict(fonts)) continue;
    for (const [k, v] of fonts) {
      if (!k.startsWith('TrF') || !(v instanceof PdfRef) || seen.has(v.num)) continue;
      seen.add(v.num);
      const t0 = (await r.get(v)) as PdfDict;
      const df = t0.get('DescendantFonts');
      const cid = Array.isArray(df) ? await r.resolve(df[0]) : undefined;
      const fd = isDict(cid) ? await r.resolve(cid.get('FontDescriptor')) : undefined;
      const ff = isDict(fd) ? await r.resolve(fd.get('FontFile2')) : undefined;
      if (nameOf(t0.get('Subtype')) === 'Type0' && ff instanceof PdfStream) embedded++;
      else other++;
      names.push(nameOf(t0.get('BaseFont')) ?? '?');
    }
  }
  return { embedded, other, names };
}
