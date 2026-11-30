// Triya PDF's own content on a page (M15-12 page marks, M15-11 imports;
// ADR-036 Amendment 2 decision 2, spike S36), around the page's own content
// streams, which are never opened or rewritten:
//
//   /Contents [ Behind  <the page's own streams, untouched>  Front ]
//
//   Behind:  /OC /TrL12 BDC q /TrG14 gs <m> cm /TrX13 Do Q EMC …   q
//   Front:   Q   /OC /TrL20 BDC q … Q EMC …   (page marks) …
//
// Behind ends with `q` and Front starts with `Q`, so the page's own content
// is wrapped in q … Q and starts from the initial graphics state as before.
// Both streams are ours: every change rewrites them in place, under the same
// numbers, from the list in the page's Triya data:
//
//   /PieceInfo << /TriyaPDF << /Private << … /Content <<
//       /V 1 /Behind 31 0 R /Front 32 0 R
//       /Imports [ << /Id (…) /L 12 0 R /X 13 0 R /Z /Behind /P [cx cy scale turn] /S [w h] /O 0.4 >> … ]
//       /Marks [ << /Id (…) /L 20 0 R /K /Footer >> … ] >> >> >> >>
//
// /Private keeps whatever else is in it (the measurements' /Items). Resource
// names are Tr + a letter + the object number, so one object has one name on
// every page.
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
} from '../../../model/pdf/objects';
import { latin1 } from '../../render/save/bytes';
import { pageResources } from '../vectorOverlay';
import { dictCopy, privateOf, withPrivate, type Edit } from './edit';
import { matrixText, placementMatrix, type Box, type Placement } from './placement';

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

export type ResKind = 'X' | 'L' | 'G' | 'F' | 'I';
export const resName = (kind: ResKind, ref: PdfRef): string => `Tr${kind}${String(ref.num)}`;
const OURS = /^Tr[XLGFI]\d+$/u;

/** The box the page is shown with (crop box clipped to the media box; inherited) and its turn. */
export async function pageBox(e: Edit, page: PdfDict): Promise<{ crop: Box; rotate: number }> {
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
  const box = (v: PdfValue | undefined): number[] | null => {
    const n = Array.isArray(v) ? v.filter((x): x is number => typeof x === 'number') : [];
    return n.length === 4 ? n : null;
  };
  const m = box(media) ?? [0, 0, 612, 792];
  const c = box(crop) ?? m;
  const [m0 = 0, m1 = 0, m2 = 0, m3 = 0] = m;
  const [c0 = 0, c1 = 0, c2 = 0, c3 = 0] = c;
  const out: Box = [
    Math.max(Math.min(c0, c2), Math.min(m0, m2)),
    Math.max(Math.min(c1, c3), Math.min(m1, m3)),
    Math.min(Math.max(c0, c2), Math.max(m0, m2)),
    Math.min(Math.max(c1, c3), Math.max(m1, m3)),
  ];
  return { crop: out, rotate: typeof rotate === 'number' ? rotate : 0 };
}

/** The page's Triya content data (empty when it has none). */
export async function readTriya(e: Edit, page: PdfDict): Promise<PageTriya> {
  const out: PageTriya = { imports: [], marks: [] };
  const priv = await privateOf(e, page);
  const c = priv ? await e.resolve(priv.get('Content')) : undefined;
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
    if (!(id instanceof PdfString) || !(layer instanceof PdfRef) || !(form instanceof PdfRef))
      continue;
    const p = d.get('P');
    const s = d.get('S');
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

function contentDict(
  behind: PdfRef,
  front: PdfRef,
  imports: ImportEntry[],
  marks: PageTriya['marks'],
): PdfDict {
  return D({
    V: 1,
    Behind: behind,
    Front: front,
    Imports: imports.map((i) =>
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
    Marks: marks.map((m) => D({ Id: PdfString.of(m.id), L: m.layer, K: N(m.kind) })),
  });
}

/** The opacity states the page's Triya resources already use (opacity × 1000 → state). */
export async function statesOnPage(e: Edit, page: PdfDict): Promise<Map<number, PdfRef>> {
  const out = new Map<number, PdfRef>();
  const res = await e.resolve(page.get('Resources'));
  const gs = isDict(res) ? await e.resolve(res.get('ExtGState')) : undefined;
  if (!isDict(gs)) return out;
  for (const [k, v] of gs) {
    if (!/^TrG\d+$/u.test(k) || !(v instanceof PdfRef)) continue;
    const d = await e.get(v);
    const ca = isDict(d) ? d.get('ca') : undefined;
    if (typeof ca === 'number') out.set(Math.round(ca * 1000), v);
  }
  return out;
}

export interface PageWrite {
  imports: ImportEntry[];
  marks: MarkDrawing[];
  /** The opacity state an import draws with (null: none). */
  stateFor: (opacity: number) => PdfRef | null;
  /** D:… for /LastModified. */
  now: string;
}

/**
 * Rewrites a page's Triya content: the Behind and Front streams (in place when
 * they exist), its resources and its Triya data, or nothing when they would
 * come out as they are. The page's own content streams keep their numbers and
 * bytes. With nothing of ours left, our streams and data go. Returns whether
 * the page was written.
 */
export async function writePage(
  e: Edit,
  pageNum: number,
  page: PdfDict,
  w: PageWrite,
): Promise<boolean> {
  if (!w.imports.length && !w.marks.length) return clearPage(e, pageNum, page, w.now);
  const old = await readTriya(e, page);
  const box = await pageBox(e, page);
  const behind: string[] = [];
  const front: string[] = ['Q'];
  const used: Record<'XObject' | 'Properties' | 'ExtGState' | 'Font', Map<string, PdfRef>> = {
    XObject: new Map(),
    Properties: new Map(),
    ExtGState: new Map(),
    Font: new Map(),
  };
  for (const i of w.imports) {
    const m = placementMatrix(i.size, i.place, box.crop, box.rotate);
    used.XObject.set(resName('X', i.form), i.form);
    used.Properties.set(resName('L', i.layer), i.layer);
    const st = w.stateFor(i.opacity);
    if (st) used.ExtGState.set(resName('G', st), st);
    const line = `/OC /${resName('L', i.layer)} BDC q ${st ? `/${resName('G', st)} gs ` : ''}${matrixText(m)} cm /${resName('X', i.form)} Do Q EMC`;
    (i.z === 'front' ? front : behind).push(line);
  }
  for (const mk of w.marks) {
    used.Properties.set(resName('L', mk.layer), mk.layer);
    for (const f of mk.fonts) used.Font.set(resName('F', f), f);
    for (const im of mk.images) used.XObject.set(resName('I', im), im);
    for (const s of mk.states) used.ExtGState.set(resName('G', s), s);
    front.push(`/OC /${resName('L', mk.layer)} BDC q ${mk.ops} Q EMC`);
  }
  behind.push('q');
  const behindText = `${behind.join('\n')}\n`;
  const frontText = `\n${front.join('\n')}\n`;
  const marks = w.marks.map((m) => ({ id: m.id, layer: m.layer, kind: m.kind }));

  // Unchanged: the same streams, the same lists (an update after a page operation
  // leaves most pages as they are when their fields did not change).
  if (old.behind && old.front) {
    const [ob, of] = await Promise.all([e.data(old.behind), e.data(old.front)]);
    const same =
      ob !== null &&
      of !== null &&
      latin1(ob) === behindText &&
      latin1(of) === frontText &&
      sameList(old.marks, marks) &&
      sameImports(old.imports, w.imports);
    if (same) return false;
  }

  const res = await dictCopy(e, await pageResources(e.r, page));
  // pageResources reads the file; an earlier step of this edit may have changed the page.
  const cur = page.get('Resources');
  if (cur !== undefined) for (const [k, v] of await dictCopy(e, cur)) res.set(k, v);
  for (const key of ['XObject', 'Properties', 'ExtGState', 'Font'] as const) {
    const d = await dictCopy(e, res.get(key));
    for (const k of [...d.keys()]) if (OURS.test(k)) d.delete(k);
    for (const [k, v] of used[key]) d.set(k, v);
    if (d.size) res.set(key, d);
    else res.delete(key);
  }
  const own = await ownStreams(e, page, old);
  const bRef = e.stream(new Map(), behindText, old.behind?.num);
  const fRef = e.stream(new Map(), frontText, old.front?.num);
  const next = new Map(page);
  next.set('Contents', [bRef, ...own, fRef]);
  next.set('Resources', res);
  await withPrivate(
    e,
    next,
    (priv) => priv.set('Content', contentDict(bRef, fRef, w.imports, marks)),
    w.now,
  );
  next.set('LastModified', PdfString.of(w.now));
  e.put(pageNum, next);
  return true;
}

const sameList = (a: PageTriya['marks'], b: PageTriya['marks']): boolean =>
  a.length === b.length &&
  a.every((m, i) => {
    const o = b[i];
    return !!o && m.id === o.id && m.layer.num === o.layer.num && m.kind === o.kind;
  });

const sameImports = (a: ImportEntry[], b: ImportEntry[]): boolean =>
  JSON.stringify(a.map((i) => [i.id, i.layer.num, i.form.num, i.z, i.place, i.size, i.opacity])) ===
  JSON.stringify(b.map((i) => [i.id, i.layer.num, i.form.num, i.z, i.place, i.size, i.opacity]));

/** The page's own content streams: /Contents without our two. */
async function ownStreams(e: Edit, page: PdfDict, old: PageTriya): Promise<PdfValue[]> {
  const raw = page.get('Contents');
  const cv = await e.resolve(raw);
  const list: PdfValue[] = Array.isArray(cv) ? cv : raw === undefined ? [] : [raw];
  return list.filter(
    (v) => !(v instanceof PdfRef) || (v.num !== old.behind?.num && v.num !== old.front?.num),
  );
}

/** A page with no Triya content left: our streams, resources and data go, its own content stays. */
export async function clearPage(
  e: Edit,
  pageNum: number,
  page: PdfDict,
  now: string,
): Promise<boolean> {
  const old = await readTriya(e, page);
  if (!old.behind && !old.front) return false;
  const own = await ownStreams(e, page, old);
  const next = new Map(page);
  if (own.length === 1 && own[0] instanceof PdfRef) next.set('Contents', own[0]);
  else if (own.length) next.set('Contents', own);
  else next.delete('Contents');
  const res = await dictCopy(e, page.get('Resources'));
  for (const key of ['XObject', 'Properties', 'ExtGState', 'Font']) {
    const d = await dictCopy(e, res.get(key));
    for (const k of [...d.keys()]) if (OURS.test(k)) d.delete(k);
    if (d.size) res.set(key, d);
    else res.delete(key);
  }
  next.set('Resources', res);
  await withPrivate(e, next, (priv) => priv.delete('Content'), now);
  next.set('LastModified', PdfString.of(now));
  e.put(pageNum, next);
  return true;
}
