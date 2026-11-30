// Spike S36 (M15-02, D-86): Page Marks (header, footer, page numbers,
// watermark) as page content on their own layers.
//
//  - Text is shaped with HarfBuzz in a font that ships with the app and
//    embedded as a Type0 subset, by the comment-font pipeline (D-52:
//    layout.ts, appearance.ts `content` and `fontObjects`). One font object
//    per face serves every page; its subset holds every glyph the marks use on
//    any page plus the digits, so the usual update after a page insert,
//    delete or move (new numbers) rewrites no font.
//  - Each mark is drawn upright as the page is displayed (/Rotate and an
//    offset /CropBox are followed), in the page's Front stream
//    (pageContent.ts), inside `/OC /<its layer> BDC … EMC`.
//  - One layer per mark, listed under the label "Page marks" in /Order. Print
//    only and screen only are the layer's /Usage with /AS (layers.ts).
//  - The settings are kept in the catalog's Triya data (/PieceInfo
//    /TriyaPDF /Private /PageMarks), so Update and Remove work later and after
//    a page operation the fields are drawn again (`updateMarks`).
import type { FaceStore } from '../../src/workers/render/commentFonts/faces.ts';
import {
  content,
  fontObjects,
  type Rgb,
} from '../../src/workers/render/commentFonts/appearance.ts';
import { layout, type Face } from '../../src/workers/render/commentFonts/layout.ts';
import { libraryFamily } from '../../src/model/fonts/library.ts';
import { invertAffine, thenAffine } from '../../src/model/compare/material.ts';
import {
  D,
  N,
  PdfRef,
  PdfStream,
  PdfString,
  isDict,
  nameOf,
  numOf,
  type PdfDict,
  type PdfValue,
} from '../../src/model/pdf/objects.ts';
import { catalog, dictCopy, type Edit } from './edit.ts';
import { addGroups, groupDict, type Usage } from './layers.ts';
import {
  pageBox,
  readTriya,
  resName,
  writePage,
  matrixText,
  type MarkDrawing,
} from './pageContent.ts';
import { keepImports } from './keep.ts';
import { displayedSize, toDisplay } from './placement.ts';

export type Spot =
  | 'top-left'
  | 'top-centre'
  | 'top-right'
  | 'bottom-left'
  | 'bottom-centre'
  | 'bottom-right'
  | 'centre'
  | 'diagonal';

export interface MarkSpec {
  id: string;
  /** The layer's name ("Header", "Footer", "Watermark"). */
  name: string;
  kind: 'Header' | 'Footer' | 'Watermark';
  /** Text with fields: {page} {total} {sheet} {date} {file}. */
  text?: string;
  /** An RGB image (8 bits per channel), drawn `imageWidth` points wide. */
  image?: { pixels: Uint8Array; width: number; height: number; imageWidth: number };
  spot: Spot;
  /** Font family id from the app's library, and size in points. */
  family: string;
  size: number;
  colour: Rgb;
  opacity: number;
  usage: Usage;
  /** Distance from the page edge, points. */
  margin: number;
  /** Pages (0-based) it goes on; all when absent. */
  pages?: number[];
}

export interface FieldValues {
  /** Each page's sheet name (page label), or its number. */
  sheets: string[];
  date: string;
  file: string;
}

/** The text a mark shows on page `i` of `total`. */
export function fill(template: string, i: number, total: number, f: FieldValues): string {
  return template
    .replaceAll('{page}', String(i + 1))
    .replaceAll('{total}', String(total))
    .replaceAll('{sheet}', f.sheets[i] ?? String(i + 1))
    .replaceAll('{date}', f.date)
    .replaceAll('{file}', f.file);
}

const DIGITS = '0123456789';

interface Prepared {
  primary: Face;
  fallbacks: Face[];
  synthetic: Map<Face, { bold: boolean; italic: boolean }>;
  sub: Awaited<ReturnType<FaceStore['prepare']>>['sub'];
}

interface MarkState {
  spec: MarkSpec;
  layer: PdfRef;
  image: PdfRef | null;
  gs: PdfRef | null;
}

/** Stored settings, as written to the catalog. */
function specDict(m: MarkState, fontRefs: PdfRef[]): PdfDict {
  const s = m.spec;
  const d = D({
    Id: PdfString.of(s.id),
    Nm: PdfString.of(s.name),
    K: N(s.kind),
    Spot: N(s.spot),
    Fam: PdfString.of(s.family),
    Sz: s.size,
    C: [...s.colour],
    O: s.opacity,
    U: N(s.usage),
    Mg: s.margin,
    L: m.layer,
    Fonts: fontRefs,
  });
  if (s.text !== undefined) d.set('T', PdfString.of(s.text));
  if (m.image) d.set('Img', m.image);
  if (s.image) d.set('ImgW', s.image.imageWidth);
  if (s.pages) d.set('Pg', s.pages);
  if (m.gs) d.set('GS', m.gs);
  return d;
}

/** The marks' settings read back from the catalog (Update, Remove, after a page operation). */
export async function readMarks(e: Edit): Promise<{ states: MarkState[]; fonts: PdfRef[] } | null> {
  const cat = await catalog(e);
  const pi = await e.resolve(cat.dict.get('PieceInfo'));
  const tp = isDict(pi) ? await e.resolve(pi.get('TriyaPDF')) : undefined;
  const priv = isDict(tp) ? await e.resolve(tp.get('Private')) : undefined;
  const pm = isDict(priv) ? await e.resolve(priv.get('PageMarks')) : undefined;
  if (!Array.isArray(pm)) return null;
  const states: MarkState[] = [];
  let fonts: PdfRef[] = [];
  for (const v of pm) {
    const d = await e.resolve(v);
    if (!isDict(d)) continue;
    const str = (k: string): string => {
      const x = d.get(k);
      return x instanceof PdfString ? x.text() : '';
    };
    const nums = (k: string): number[] => {
      const x = d.get(k);
      return Array.isArray(x) ? x.map((y) => numOf(y) ?? 0) : [];
    };
    const layer = d.get('L');
    if (!(layer instanceof PdfRef)) continue;
    const f = d.get('Fonts');
    if (Array.isArray(f)) fonts = f.filter((x): x is PdfRef => x instanceof PdfRef);
    const img = d.get('Img');
    const gs = d.get('GS');
    const spec: MarkSpec = {
      id: str('Id'),
      name: str('Nm'),
      kind: (nameOf(d.get('K')) ?? 'Header') as MarkSpec['kind'],
      spot: (nameOf(d.get('Spot')) ?? 'centre') as Spot,
      family: str('Fam'),
      size: numOf(d.get('Sz')) ?? 10,
      colour: nums('C') as Rgb,
      opacity: numOf(d.get('O')) ?? 1,
      usage: (nameOf(d.get('U')) ?? 'both') as Usage,
      margin: numOf(d.get('Mg')) ?? 20,
      ...(d.has('T') ? { text: str('T') } : {}),
      ...(d.has('Pg') ? { pages: nums('Pg') } : {}),
    };
    if (img instanceof PdfRef) {
      const o = await e.get(img);
      const w = o instanceof PdfStream ? (numOf(o.dict.get('Width')) ?? 1) : 1;
      const h = o instanceof PdfStream ? (numOf(o.dict.get('Height')) ?? 1) : 1;
      spec.image = {
        pixels: new Uint8Array(0),
        width: w,
        height: h,
        imageWidth: numOf(d.get('ImgW')) ?? 50,
      };
    }
    states.push({
      spec,
      layer,
      image: img instanceof PdfRef ? img : null,
      gs: gs instanceof PdfRef ? gs : null,
    });
  }
  return { states, fonts };
}

export interface MarksStats {
  pages: number;
  /** Bytes of the embedded font objects (all faces). */
  fontBytes: number;
  /** Whether the font objects had to be written (false: the glyphs were all there). */
  fontsWritten: boolean;
  /** Bytes of the Front streams (compressed), all pages. */
  streamBytes: number;
  ms: { shape: number; pages: number };
}

/** Glyph ids each font object already holds (its /W), by Type0 object number. */
async function heldGlyphs(e: Edit, type0: PdfRef): Promise<Set<number>> {
  const t0 = await e.get(type0);
  const df = isDict(t0) ? t0.get('DescendantFonts') : undefined;
  const cid = Array.isArray(df) ? await e.resolve(df[0]) : undefined;
  const w = isDict(cid) ? await e.resolve(cid.get('W')) : undefined;
  const out = new Set<number>();
  if (!Array.isArray(w)) return out;
  for (let i = 0; i + 1 < w.length; i += 2) {
    const start = numOf(w[i]) ?? 0;
    const widths = w[i + 1];
    if (Array.isArray(widths)) widths.forEach((_, k) => out.add(start + k));
  }
  return out;
}

/**
 * Draws the marks on every page they cover. With `existing` (an update after a
 * page operation, or Update), the layers, image and font objects are reused
 * and rewritten in place; otherwise they are made.
 */
export async function applyMarks(
  e: Edit,
  faces: FaceStore,
  specs: readonly MarkSpec[],
  fields: FieldValues,
  now: string,
  existing?: { states: MarkState[]; fonts: PdfRef[] },
): Promise<MarksStats> {
  const t0 = performance.now();
  const pages = await e.r.pages();
  const total = pages.length;
  // Layers (and images, opacity states) once.
  const states: MarkState[] = [];
  const newGroups: { ref: PdfRef; on: boolean; usage: Usage }[] = [];
  for (const spec of specs) {
    const old = existing?.states.find((s) => s.spec.id === spec.id);
    const layer = old?.layer ?? e.add(groupDict(spec.name, spec.usage));
    if (!old) newGroups.push({ ref: layer, on: true, usage: spec.usage });
    let image = old?.image ?? null;
    if (spec.image?.pixels.length && !image)
      image = e.stream(
        {
          Type: N('XObject'),
          Subtype: N('Image'),
          Width: spec.image.width,
          Height: spec.image.height,
          ColorSpace: N('DeviceRGB'),
          BitsPerComponent: 8,
        },
        spec.image.pixels,
      );
    const gs =
      old?.gs ??
      (spec.opacity < 1
        ? e.add(D({ Type: N('ExtGState'), ca: spec.opacity, CA: spec.opacity }))
        : null);
    states.push({ spec, layer, image, gs });
  }
  if (newGroups.length)
    await addGroups(e, newGroups, [[PdfString.of('Page marks'), ...newGroups.map((g) => g.ref)]]);

  // Shape every page's text first: the union of glyphs makes one subset per face.
  const fam = (id: string) => {
    const f = libraryFamily(id);
    if (!f) throw new Error(`font family ${id}`);
    return f;
  };
  const allText =
    specs.map((s) => s.text ?? '').join(' ') +
    DIGITS +
    fields.sheets.join(' ') +
    fields.date +
    fields.file;
  const prepared = new Map<string, Prepared>();
  for (const s of specs)
    if (s.text !== undefined && !prepared.has(s.family))
      prepared.set(s.family, await faces.prepare(fam(s.family), false, false, allText));
  interface Drawn {
    page: number;
    st: MarkState;
    ops: string;
    names: Map<Face, string>;
  }
  const drawn: Drawn[] = [];
  const union = new Map<Face, Map<number, string>>();
  const addUsage = (u: Map<Face, Map<number, string>>) => {
    for (const [f, m] of u) {
      const all = union.get(f) ?? new Map<number, string>();
      union.set(f, all);
      for (const [g, t] of m) if (!all.has(g) || (t && !all.get(g))) all.set(g, t);
    }
  };
  // The digits are always in the subset, so new page numbers never need a new font.
  for (const p of prepared.values()) {
    const lines = layout(DIGITS, p.primary, p.fallbacks, 10, 1e6);
    addUsage(
      content(lines, {
        textBox: [0, 0, 1e4, 20],
        text: [0, 0, 0],
        align: 0,
        valign: 0,
        size: 10,
        lineHeight: 1.18,
        primary: p.primary,
        synthetic: p.synthetic,
      }).usage,
    );
  }
  for (let i = 0; i < total; i++) {
    const pg = pages[i];
    if (!pg) continue;
    const page = (await e.get(pg.num)) as PdfDict;
    const box = await pageBox(e, page);
    const { w: W, h: H } = displayedSize(box.crop, box.rotate);
    // Displayed space with y up (origin bottom-left as seen) → user space.
    const up = thenAffine([1, 0, 0, -1, 0, H], invertAffine(toDisplay(box.crop, box.rotate)));
    for (const st of states) {
      const s = st.spec;
      if (s.pages && !s.pages.includes(i)) continue;
      const parts: string[] = [`${matrixText(up)} cm`];
      if (st.gs) parts.push(`/${resName('G', st.gs)} gs`);
      let names = new Map<Face, string>();
      if (s.text !== undefined) {
        const p = prepared.get(s.family);
        if (!p) continue;
        const text = fill(s.text, i, total, fields);
        const lines = layout(text, p.primary, p.fallbacks, s.size, 1e6);
        const width = Math.max(...lines.map((l) => l.width), 1) + 2;
        const height = lines.length * s.size * 1.18 + 2;
        const { x, y, turn } = spotAt(s.spot, W, H, width, height, s.margin);
        const c = content(lines, {
          textBox: [-width / 2, -height / 2, width / 2, height / 2],
          text: s.colour,
          align: 1,
          valign: 1,
          size: s.size,
          lineHeight: 1.18,
          primary: p.primary,
          synthetic: p.synthetic,
        });
        addUsage(c.usage);
        names = c.names;
        const rad = (turn * Math.PI) / 180;
        parts.push(
          `${matrixText([Math.cos(rad), Math.sin(rad), -Math.sin(rad), Math.cos(rad), x, y])} cm`,
          c.ops.replace(/\n/g, ' '),
        );
      } else if (s.image && st.image) {
        const iw = s.image.imageWidth;
        const ih = (iw * s.image.height) / s.image.width;
        const { x, y } = spotAt(s.spot, W, H, iw, ih, s.margin);
        parts.push(
          `${matrixText([iw, 0, 0, ih, x - iw / 2, y - ih / 2])} cm /${resName('I', st.image)} Do`,
        );
      }
      drawn.push({ page: i, st, ops: parts.join(' '), names });
    }
  }
  const t1 = performance.now();

  // Font objects: one set per face, written only when they lack a glyph now used.
  const faceList = [...union.keys()];
  let fontRefs: PdfRef[] = existing?.fonts ?? [];
  let fontsWritten = false;
  let fontBytes = 0;
  let need = fontRefs.length !== faceList.length;
  if (!need)
    for (let k = 0; k < faceList.length; k++) {
      const ref = fontRefs[k];
      const face = faceList[k];
      if (!ref || !face) throw new Error('font list');
      const held = await heldGlyphs(e, ref);
      if ([...(union.get(face)?.keys() ?? [])].some((g) => !held.has(g))) need = true;
    }
  if (need) {
    const sub = [...prepared.values()][0]?.sub;
    if (!sub) throw new Error('no subsetter');
    const refs: PdfRef[] = [];
    for (let k = 0; k < faceList.length; k++) {
      const face = faceList[k];
      if (!face) throw new Error('font list');
      const old = fontRefs[k];
      const nums = old
        ? { type0: old.num, ...(await descendantNums(e, old)) }
        : (() => {
            const first = e.alloc();
            for (let j = 0; j < 4; j++) e.alloc();
            return first;
          })();
      const r = fontObjects(face, union.get(face) ?? new Map(), nums, sub, { italic: false });
      for (const o of r.objects) {
        e.putSerialized(o);
        fontBytes += o.length;
      }
      refs.push(r.type0);
    }
    fontRefs = refs;
    fontsWritten = true;
  }
  const fontOf = new Map(
    faceList.map((f, k) => {
      const ref = fontRefs[k];
      if (!ref) throw new Error('font list');
      return [f, ref] as const;
    }),
  );

  // The pages.
  let streamBytes = 0;
  const byPage = new Map<number, Drawn[]>();
  for (const d of drawn) byPage.set(d.page, [...(byPage.get(d.page) ?? []), d]);
  for (let i = 0; i < total; i++) {
    const pg = pages[i];
    const list = byPage.get(i) ?? [];
    if (!pg) continue;
    const page = (await e.get(pg.num)) as PdfDict;
    const marks: MarkDrawing[] = list.map((d) => {
      let ops = d.ops;
      const fonts: PdfRef[] = [];
      for (const [face, name] of d.names) {
        const ref = fontOf.get(face);
        if (!ref) continue;
        ops = ops.replaceAll(`/${name} `, `/${resName('F', ref)} `);
        fonts.push(ref);
      }
      return {
        id: d.st.spec.id,
        layer: d.st.layer,
        kind: d.st.spec.kind,
        ops,
        fonts,
        images: d.st.image && !d.st.spec.text ? [d.st.image] : [],
        states: d.st.gs ? [d.st.gs] : [],
      };
    });
    const t = await readTriya(e, page);
    if (!marks.length && !t.marks.length) continue;
    const next = await writePage(e, pg.num, page, {
      imports: t.imports,
      marks,
      stateFor: await keepImports(e, page),
      now,
    });
    const front = next.get('Contents');
    const last = Array.isArray(front) ? front[front.length - 1] : undefined;
    const fs = last instanceof PdfRef ? await e.get(last) : undefined;
    if (fs instanceof PdfStream) streamBytes += fs.raw.length;
  }

  // The settings, for Update, Remove and the automatic update.
  const cat = await catalog(e);
  const pi = await dictCopy(e, cat.dict.get('PieceInfo'));
  const tp = await dictCopy(e, pi.get('TriyaPDF'));
  const priv = await dictCopy(e, tp.get('Private'));
  priv.set(
    'PageMarks',
    states.map((s) => specDict(s, fontRefs)),
  );
  tp.set('Private', priv);
  tp.set('LastModified', PdfString.of(now));
  pi.set('TriyaPDF', tp);
  cat.dict.set('PieceInfo', pi);
  e.put(cat.ref.num, cat.dict);
  return {
    pages: byPage.size,
    fontBytes,
    fontsWritten,
    streamBytes,
    ms: { shape: t1 - t0, pages: performance.now() - t1 },
  };
}

/** A font's four other object numbers (rewritten in place with a larger subset). */
async function descendantNums(
  e: Edit,
  type0: PdfRef,
): Promise<{ cid: number; desc: number; file: number; tounicode: number }> {
  const t0 = await e.get(type0);
  const df = isDict(t0) ? t0.get('DescendantFonts') : undefined;
  const cidRef = Array.isArray(df) ? df[0] : undefined;
  const tu = isDict(t0) ? t0.get('ToUnicode') : undefined;
  const cid = await e.resolve(cidRef);
  const fd = isDict(cid) ? cid.get('FontDescriptor') : undefined;
  const desc = await e.resolve(fd);
  const ff = isDict(desc) ? desc.get('FontFile2') : undefined;
  const ref = (v: PdfValue | undefined): number => (v instanceof PdfRef ? v.num : e.alloc());
  return { cid: ref(cidRef), desc: ref(fd), file: ref(ff), tounicode: ref(tu) };
}

/** Where a mark's centre goes (displayed space, y up) and its turn. */
export function spotAt(
  spot: Spot,
  W: number,
  H: number,
  w: number,
  h: number,
  margin: number,
): { x: number; y: number; turn: number } {
  const left = margin + w / 2;
  const right = W - margin - w / 2;
  const top = H - margin - h / 2;
  const bottom = margin + h / 2;
  switch (spot) {
    case 'top-left':
      return { x: left, y: top, turn: 0 };
    case 'top-centre':
      return { x: W / 2, y: top, turn: 0 };
    case 'top-right':
      return { x: right, y: top, turn: 0 };
    case 'bottom-left':
      return { x: left, y: bottom, turn: 0 };
    case 'bottom-centre':
      return { x: W / 2, y: bottom, turn: 0 };
    case 'bottom-right':
      return { x: right, y: bottom, turn: 0 };
    case 'diagonal':
      return { x: W / 2, y: H / 2, turn: (Math.atan2(H, W) * 180) / Math.PI };
    default:
      return { x: W / 2, y: H / 2, turn: 0 };
  }
}
