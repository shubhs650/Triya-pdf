// Spike S36 (M15-02, D-82, D-86): Triya PDF's own content on a page, around
// the page's content streams, which are never opened or rewritten.
//
//   /Contents [ Behind  <the page's own streams, untouched>  Front ]
//
//   Behind:  /OC /TrL12 BDC q /TrG14 gs <m> cm /TrX13 Do Q EMC …   q
//   Front:   Q   /OC /TrL20 BDC q … Do Q EMC …   (page marks) …
//
// Behind ends with `q` and Front starts with `Q`, so the page's own content
// is wrapped in q … Q (whatever state it leaves behind does not reach what
// is drawn in front) and starts from the initial graphics state as before.
// Both streams are Triya PDF's: every change (an import added, moved or
// removed, a page mark updated) rewrites them in place, under the same object
// numbers, from the list kept in the page's Triya data:
//
//   /PieceInfo << /TriyaPDF << /LastModified (D:…) /Private << … /Content <<
//       /V 1 /Behind 31 0 R /Front 32 0 R
//       /Imports [ << /Id (…) /L 12 0 R /X 13 0 R /Z /Behind /P [cx cy scale turn] /S [w h] /O 0.4 >> … ]
//       /Marks [ << /Id (…) /L 20 0 R /K /Footer >> … ] >> >> >> >>
//
// /Private keeps whatever else is in it (the measurements' /Items, ADR-035
// Amendment 1). Resource names are Tr + a letter + the object number, so the
// same object always has the same name on every page.
import {
  D,
  N,
  PdfRef,
  PdfString,
  isDict,
  nameOf,
  numOf,
  type PdfDict,
  type PdfValue,
} from '../../src/model/pdf/objects.ts';
import { pageResources } from '../../src/workers/work/vectorOverlay.ts';
import { dictCopy, type Edit } from './edit.ts';
import { placementMatrix, type Affine, type Placement } from './placement.ts';

export interface ImportEntry {
  id: string;
  layer: PdfRef;
  form: PdfRef;
  z: 'front' | 'behind';
  place: Placement;
  /** The form's displayed size (its output box). */
  size: { w: number; h: number };
  opacity: number;
}

export interface MarkDrawing {
  id: string;
  layer: PdfRef;
  kind: string;
  /** Content in the page's user space, naming resources by `resName`. */
  ops: string;
  fonts: PdfRef[];
  images: PdfRef[];
  states: PdfRef[];
}

export interface PageTriya {
  behind?: PdfRef;
  front?: PdfRef;
  imports: ImportEntry[];
  marks: { id: string; layer: PdfRef; kind: string }[];
}

export const resName = (kind: 'X' | 'L' | 'G' | 'F' | 'I', ref: PdfRef): string =>
  `Tr${kind}${String(ref.num)}`;

const fmt = (n: number): string => {
  const r = Math.round(n * 10000) / 10000;
  return Object.is(r, -0) ? '0' : String(r);
};
export const matrixText = (m: Affine): string => m.map(fmt).join(' ');

/** The page box the page is shown with (crop box, else media box; inherited). */
export async function pageBox(
  e: Edit,
  page: PdfDict,
): Promise<{ crop: [number, number, number, number]; rotate: number }> {
  let node: PdfDict | undefined = page;
  let crop: PdfValue | undefined;
  let media: PdfValue | undefined;
  let rotate: PdfValue | undefined;
  for (let depth = 0; node && depth < 64; depth++) {
    crop ??= await e.resolve(node.get('CropBox'));
    media ??= await e.resolve(node.get('MediaBox'));
    rotate ??= await e.resolve(node.get('Rotate'));
    const parent = await e.resolve(node.get('Parent'));
    node = isDict(parent) ? parent : undefined;
  }
  const box = (v: PdfValue | undefined) =>
    Array.isArray(v) && v.length === 4 && v.every((x) => typeof x === 'number') ? v : null;
  const m = box(media) ?? [0, 0, 612, 792];
  const c = box(crop) ?? m;
  // The crop box is clipped to the media box (ISO 32000-1 §14.11.2).
  const out: [number, number, number, number] = [
    Math.max(Math.min(c[0] ?? 0, c[2] ?? 0), Math.min(m[0] ?? 0, m[2] ?? 0)),
    Math.max(Math.min(c[1] ?? 0, c[3] ?? 0), Math.min(m[1] ?? 0, m[3] ?? 0)),
    Math.min(Math.max(c[0] ?? 0, c[2] ?? 0), Math.max(m[0] ?? 0, m[2] ?? 0)),
    Math.min(Math.max(c[1] ?? 0, c[3] ?? 0), Math.max(m[1] ?? 0, m[3] ?? 0)),
  ];
  return { crop: out, rotate: typeof rotate === 'number' ? rotate : 0 };
}

/** The page's Triya content data (empty when it has none). */
export async function readTriya(e: Edit, page: PdfDict): Promise<PageTriya> {
  const out: PageTriya = { imports: [], marks: [] };
  const pi = await e.resolve(page.get('PieceInfo'));
  const tp = isDict(pi) ? await e.resolve(pi.get('TriyaPDF')) : undefined;
  const priv = isDict(tp) ? await e.resolve(tp.get('Private')) : undefined;
  const c = isDict(priv) ? await e.resolve(priv.get('Content')) : undefined;
  if (!isDict(c)) return out;
  const b = c.get('Behind');
  const f = c.get('Front');
  if (b instanceof PdfRef) out.behind = b;
  if (f instanceof PdfRef) out.front = f;
  const imps = await e.resolve(c.get('Imports'));
  for (const v of Array.isArray(imps) ? imps : []) {
    const d = await e.resolve(v);
    if (!isDict(d)) continue;
    const id = d.get('Id');
    const layer = d.get('L');
    const form = d.get('X');
    const p = d.get('P');
    const s = d.get('S');
    if (!(id instanceof PdfString) || !(layer instanceof PdfRef) || !(form instanceof PdfRef))
      continue;
    const n = (a: PdfValue | undefined, i: number): number =>
      Array.isArray(a) ? (numOf(a[i]) ?? 0) : 0;
    out.imports.push({
      id: id.text(),
      layer,
      form,
      z: nameOf(d.get('Z')) === 'Front' ? 'front' : 'behind',
      place: { cx: n(p, 0), cy: n(p, 1), scale: n(p, 2), rotation: n(p, 3) },
      size: { w: n(s, 0), h: n(s, 1) },
      opacity: numOf(d.get('O')) ?? 1,
    });
  }
  const marks = await e.resolve(c.get('Marks'));
  for (const v of Array.isArray(marks) ? marks : []) {
    const d = await e.resolve(v);
    if (!isDict(d)) continue;
    const id = d.get('Id');
    const layer = d.get('L');
    if (id instanceof PdfString && layer instanceof PdfRef)
      out.marks.push({ id: id.text(), layer, kind: nameOf(d.get('K')) ?? '' });
  }
  return out;
}

const r4 = (n: number): number => Math.round(n * 10000) / 10000;

/** The /Content dictionary for the page's Triya data. */
function contentDict(t: Required<Pick<PageTriya, 'behind' | 'front'>> & PageTriya): PdfDict {
  return D({
    V: 1,
    Behind: t.behind,
    Front: t.front,
    Imports: t.imports.map((i) =>
      D({
        Id: PdfString.of(i.id),
        L: i.layer,
        X: i.form,
        Z: N(i.z === 'front' ? 'Front' : 'Behind'),
        P: [r4(i.place.cx), r4(i.place.cy), r4(i.place.scale), r4(i.place.rotation)],
        S: [r4(i.size.w), r4(i.size.h)],
        O: r4(i.opacity),
      }),
    ),
    Marks: t.marks.map((m) => D({ Id: PdfString.of(m.id), L: m.layer, K: N(m.kind) })),
  });
}

export interface PageWrite {
  imports: ImportEntry[];
  marks: MarkDrawing[];
  /** ExtGState per import opacity (made by the caller, shared across pages). */
  stateFor: (opacity: number) => PdfRef | null;
  /** D:… for /LastModified. */
  now: string;
}

/**
 * Rewrites a page's Triya content: the Behind and Front streams (in place when
 * they exist), its resources (a direct copy of the page's own, with ours
 * added) and its Triya data. The page's own content streams keep their numbers
 * and bytes. Returns what the page dictionary now is.
 */
export async function writePage(
  e: Edit,
  pageNum: number,
  page: PdfDict,
  w: PageWrite,
): Promise<PdfDict> {
  const old = await readTriya(e, page);
  const box = await pageBox(e, page);
  // The page's own streams: /Contents without our two.
  const cv = await e.resolve(page.get('Contents'));
  const own = (Array.isArray(cv) ? cv : cv === undefined ? [] : [page.get('Contents')]).filter(
    (v): v is PdfRef =>
      v instanceof PdfRef && v.num !== old.behind?.num && v.num !== old.front?.num,
  );
  const res = await dictCopy(e, await pageResources(e.r, page));
  // pageResources reads the saved file; an earlier step of this edit may have changed it.
  const cur = page.get('Resources');
  if (cur !== undefined) for (const [k, v] of await dictCopy(e, cur)) res.set(k, v);
  const sub = async (key: string): Promise<PdfDict> => {
    const d = await dictCopy(e, res.get(key));
    // Ours from before go; whatever is used now is added back below.
    for (const k of [...d.keys()]) if (/^Tr[XLGFI]\d+$/u.test(k)) d.delete(k);
    return d;
  };
  const xo = await sub('XObject');
  const props = await sub('Properties');
  const gs = await sub('ExtGState');
  const fonts = await sub('Font');
  const behind: string[] = [];
  const front: string[] = ['Q'];
  for (const i of w.imports) {
    const m = placementMatrix(i.size, i.place, box.crop, box.rotate);
    xo.set(resName('X', i.form), i.form);
    props.set(resName('L', i.layer), i.layer);
    const st = w.stateFor(i.opacity);
    if (st) gs.set(resName('G', st), st);
    const line = `/OC /${resName('L', i.layer)} BDC q ${st ? `/${resName('G', st)} gs ` : ''}${matrixText(m)} cm /${resName('X', i.form)} Do Q EMC`;
    (i.z === 'front' ? front : behind).push(line);
  }
  for (const mk of w.marks) {
    props.set(resName('L', mk.layer), mk.layer);
    for (const f of mk.fonts) fonts.set(resName('F', f), f);
    for (const im of mk.images) xo.set(resName('I', im), im);
    for (const s of mk.states) gs.set(resName('G', s), s);
    front.push(`/OC /${resName('L', mk.layer)} BDC q ${mk.ops} Q EMC`);
  }
  behind.push('q');
  for (const [k, d] of [
    ['XObject', xo],
    ['Properties', props],
    ['ExtGState', gs],
    ['Font', fonts],
  ] as const)
    if (d.size) res.set(k, d);
    else res.delete(k);
  const bRef = e.stream({}, `${behind.join('\n')}\n`, old.behind?.num);
  const fRef = e.stream({}, `\n${front.join('\n')}\n`, old.front?.num);
  const next = new Map(page);
  next.set('Contents', [bRef, ...own, fRef]);
  next.set('Resources', res);
  // Triya data: keep everything else in /PieceInfo, /TriyaPDF and /Private.
  const pi = await dictCopy(e, page.get('PieceInfo'));
  const tp = await dictCopy(e, pi.get('TriyaPDF'));
  const priv = await dictCopy(e, tp.get('Private'));
  priv.set(
    'Content',
    contentDict({
      behind: bRef,
      front: fRef,
      imports: w.imports,
      marks: w.marks.map((m) => ({ id: m.id, layer: m.layer, kind: m.kind })),
    }),
  );
  tp.set('Private', priv);
  tp.set('LastModified', PdfString.of(w.now));
  pi.set('TriyaPDF', tp);
  next.set('PieceInfo', pi);
  next.set('LastModified', PdfString.of(w.now));
  e.put(pageNum, next);
  return next;
}

/** A page with no Triya content left: our streams and data go, its own content stays. */
export async function clearPage(
  e: Edit,
  pageNum: number,
  page: PdfDict,
  now: string,
): Promise<void> {
  const old = await readTriya(e, page);
  if (!old.behind && !old.front) return;
  const cv = await e.resolve(page.get('Contents'));
  const own = (Array.isArray(cv) ? cv : []).filter(
    (v): v is PdfRef =>
      v instanceof PdfRef && v.num !== old.behind?.num && v.num !== old.front?.num,
  );
  const next = new Map(page);
  next.set('Contents', own.length === 1 && own[0] ? own[0] : own);
  const res = await dictCopy(e, page.get('Resources'));
  for (const key of ['XObject', 'Properties', 'ExtGState', 'Font']) {
    const d = await dictCopy(e, res.get(key));
    for (const k of [...d.keys()]) if (/^Tr[XLGFI]\d+$/u.test(k)) d.delete(k);
    if (d.size) res.set(key, d);
    else res.delete(key);
  }
  next.set('Resources', res);
  const pi = await dictCopy(e, page.get('PieceInfo'));
  const tp = await dictCopy(e, pi.get('TriyaPDF'));
  const priv = await dictCopy(e, tp.get('Private'));
  priv.delete('Content');
  tp.set('Private', priv);
  tp.set('LastModified', PdfString.of(now));
  pi.set('TriyaPDF', tp);
  next.set('PieceInfo', pi);
  e.put(pageNum, next);
}
