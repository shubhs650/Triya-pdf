// Page Marks (M15-12, D-86, ADR-036 Amendment 2 decision 4): headers and
// footers, page numbers and watermarks written as page content on their own
// layer. Pure: the settings, the fields a mark's text holds, where a mark goes
// on a page, a page range kept with its pages after a page operation, and the
// settings as they are stored in the catalog's Triya data.
//
//   catalog /PieceInfo /TriyaPDF /Private /PageMarks <<
//     /V 1 /Dt (30 Nov 2026) /Fn (plan.pdf) /Fonts [ (key) 40 0 R … ]
//     /Sets [ << /K /Footer /L 20 0 R /T [ /BC (Page {page} of {total}) … ]
//               /Fam (inter) /Sz 9 /C [0 0 0] /O 1 /U /Both /Mg 28.35 /Pg [0 1 2]
//               /Img 41 0 R /ImgS 42 /ImgAt /TR /W /Centre >> … ] >>
//
// One set per kind, each on its own layer. The date and the file name are the
// ones taken when the marks were made or last updated (Update takes them
// again); a page operation draws the fields again with the same date.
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
} from './pdf/objects';

export type MarkKind = 'headerFooter' | 'pageNumbers' | 'watermark';
export const MARK_KINDS: readonly MarkKind[] = ['headerFooter', 'pageNumbers', 'watermark'];

/** The six header and footer spots. */
export type Spot =
  'top-left' | 'top-centre' | 'top-right' | 'bottom-left' | 'bottom-centre' | 'bottom-right';
export const SPOTS: readonly Spot[] = [
  'top-left',
  'top-centre',
  'top-right',
  'bottom-left',
  'bottom-centre',
  'bottom-right',
];

/** Where a watermark goes. */
export type WatermarkPlace = 'centre' | 'diagonal';

/** Shown on screen and printed, printed only, or on screen only (the layer's /Usage, S36 finding 1). */
export type MarkUsage = 'both' | 'print' | 'screen';

export type Rgb = [number, number, number];

export interface MarkImage {
  /** The image XObject's object number once written (null: the picked file, not written yet). */
  ref: number | null;
  /** Its pixel size. */
  px: [number, number];
  /**
   * How big it is drawn: a header or footer image's height in points, a
   * watermark image's width as a share of the page's width (0–1).
   */
  size: number;
  /** A header or footer image's spot. */
  spot?: Spot;
}

export interface MarkSet {
  kind: MarkKind;
  /** Text with fields per spot (headers and footers; page numbers use one spot). */
  texts: Partial<Record<Spot, string>>;
  /** A watermark's text. */
  watermark?: string;
  place?: WatermarkPlace;
  image?: MarkImage;
  /** A font family of the app's library (only fonts that ship with the app). */
  family: string;
  /** Points. */
  size: number;
  colour: Rgb;
  /** 0–1. */
  opacity: number;
  usage: MarkUsage;
  /** Distance of headers and footers from the page edge, points. */
  margin: number;
  /** Pages (0-based) it goes on; null: every page, also pages added later. */
  pages: number[] | null;
  /** Its layer's object number once written. */
  layer?: number;
  /** Its opacity's graphics state object once written (opacity below 1). */
  state?: number;
}

/** What the fields stand for when a mark is drawn. */
export interface FieldValues {
  /** Each page's sheet number ('' when it has none: the page number is used). */
  sheets: readonly string[];
  date: string;
  file: string;
}

/** The fields a mark's text can hold, in the order the Insert field menu lists them. */
export const FIELDS = ['page', 'total', 'sheet', 'date', 'file'] as const;
export type Field = (typeof FIELDS)[number];
export const fieldToken = (f: Field): string => `{${f}}`;

/** The text a mark shows on page `i` (0-based) of `total`. */
export function fillFields(text: string, i: number, total: number, f: FieldValues): string {
  return text.replace(/\{(page|total|sheet|date|file)\}/gu, (_m, k: Field) => {
    switch (k) {
      case 'page':
        return String(i + 1);
      case 'total':
        return String(total);
      case 'sheet':
        return f.sheets[i]?.trim() ? (f.sheets[i] ?? '') : String(i + 1);
      case 'date':
        return f.date;
      default:
        return f.file;
    }
  });
}

/** Whether a mark's text changes with the page order (its pages must be drawn again after a page operation). */
export const followsPages = (text: string): boolean => /\{(page|total|sheet)\}/u.test(text);

export const DEFAULT_FAMILY = 'inter';
const MM = 72 / 25.4;

/** The default texts of a new set, from the main thread (rule 11). */
export interface DefaultWords {
  /** Page numbers' text, e.g. "Page {page} of {total}". */
  pageNumbers: string;
  /** A watermark's text, e.g. "DRAFT". */
  watermark: string;
}

/** A new set's settings (the dialog's first values). */
export function defaultSet(
  kind: MarkKind,
  words: DefaultWords = { pageNumbers: '', watermark: '' },
): MarkSet {
  const base = {
    kind,
    texts: {},
    family: DEFAULT_FAMILY,
    colour: [0, 0, 0] as Rgb,
    usage: 'both' as MarkUsage,
    margin: Math.round(10 * MM * 100) / 100,
    pages: null,
  };
  switch (kind) {
    case 'pageNumbers':
      return {
        ...base,
        texts: { 'bottom-right': words.pageNumbers },
        size: 9,
        opacity: 1,
      };
    case 'watermark':
      return {
        ...base,
        watermark: words.watermark,
        place: 'diagonal',
        size: 96,
        colour: [0.8, 0, 0],
        opacity: 0.25,
      };
    default:
      return { ...base, size: 9, opacity: 1 };
  }
}

/** Whether a set draws anything at all. */
export function setDraws(s: MarkSet): boolean {
  if (s.image) return true;
  if (s.kind === 'watermark') return (s.watermark ?? '').trim() !== '';
  return SPOTS.some((p) => (s.texts[p] ?? '').trim() !== '');
}

// ------------------------------------------------------------------ geometry

export interface Placed {
  /** The centre of the mark, the page as displayed with y up (origin bottom-left). */
  x: number;
  y: number;
  /** Degrees, counter-clockwise as displayed. */
  turn: number;
}

/**
 * Where a mark of size `w` × `h` goes on a page shown `W` × `H`: a header or
 * footer spot `margin` from the edges, the centre, or along the page's
 * diagonal from bottom-left to top-right.
 */
export function placeMark(
  at: Spot | WatermarkPlace,
  W: number,
  H: number,
  w: number,
  h: number,
  margin: number,
): Placed {
  const left = margin + w / 2;
  const right = W - margin - w / 2;
  const top = H - margin - h / 2;
  const bottom = margin + h / 2;
  switch (at) {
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

/** A watermark or header image's drawn size on a page `W` wide (points). */
export function imageSize(s: MarkSet, W: number): { w: number; h: number } {
  const img = s.image;
  if (!img) return { w: 0, h: 0 };
  const [pw, ph] = img.px;
  const ratio = pw > 0 && ph > 0 ? pw / ph : 1;
  if (s.kind === 'watermark') {
    const w = Math.max(1, Math.min(1, img.size) * W);
    return { w, h: w / ratio };
  }
  const h = Math.max(1, img.size);
  return { w: h * ratio, h };
}

// ------------------------------------------------------------------ pages

/** Whether set `s` draws on page `i`. */
export const onPage = (s: Pick<MarkSet, 'pages'>, i: number): boolean =>
  s.pages === null || s.pages.includes(i);

/**
 * A page range after a page operation (`map[old]` = the page's new index, -1
 * when it was deleted): the same sheets keep their marks; "every page" stays
 * every page, so inserted pages get them too.
 */
export function remapPages(
  pages: readonly number[] | null,
  map: readonly number[],
): number[] | null {
  if (pages === null) return null;
  const out = new Set<number>();
  for (const p of pages) {
    const n = map[p];
    if (n !== undefined && n >= 0) out.add(n);
  }
  return [...out].sort((a, b) => a - b);
}

// ------------------------------------------------------------------ stored

export const PAGE_MARKS_KEY = 'PageMarks';

const KIND_NAME: Record<MarkKind, string> = {
  headerFooter: 'HeaderFooter',
  pageNumbers: 'PageNumbers',
  watermark: 'Watermark',
};
const SPOT_NAME: Record<Spot, string> = {
  'top-left': 'TL',
  'top-centre': 'TC',
  'top-right': 'TR',
  'bottom-left': 'BL',
  'bottom-centre': 'BC',
  'bottom-right': 'BR',
};
const USAGE_NAME: Record<MarkUsage, string> = { both: 'Both', print: 'Print', screen: 'Screen' };
const byValue = <K extends string>(m: Record<K, string>, v: string | undefined): K | undefined =>
  (Object.keys(m) as K[]).find((k) => m[k] === v);

export interface StoredMarks {
  sets: MarkSet[];
  /** The date and file name the fields were drawn with. */
  date: string;
  file: string;
  /** Each face's font object (a face key → its Type0 object number). */
  fonts: Map<string, number>;
}

const r4 = (n: number): number => Math.round(n * 10000) / 10000;
const clamp = (v: number, lo: number, hi: number): number => Math.min(hi, Math.max(lo, v));

/** One set as it is stored (`layer` and an image's `ref` must be numbers by then). */
export function setDict(s: MarkSet): PdfDict {
  const d = D({
    K: N(KIND_NAME[s.kind]),
    Fam: PdfString.of(s.family),
    Sz: r4(s.size),
    C: s.colour.map(r4),
    O: r4(s.opacity),
    U: N(USAGE_NAME[s.usage]),
    Mg: r4(s.margin),
  });
  if (s.layer !== undefined) d.set('L', new PdfRef(s.layer));
  if (s.state !== undefined) d.set('GS', new PdfRef(s.state));
  const t: PdfValue[] = [];
  for (const p of SPOTS) {
    const v = s.texts[p];
    if (v !== undefined && v !== '') t.push(N(SPOT_NAME[p]), PdfString.of(v));
  }
  if (t.length) d.set('T', t);
  if (s.watermark !== undefined) d.set('WT', PdfString.of(s.watermark));
  if (s.place) d.set('W', N(s.place === 'diagonal' ? 'Diagonal' : 'Centre'));
  if (s.image?.ref != null) {
    d.set('Img', new PdfRef(s.image.ref));
    d.set('ImgPx', [...s.image.px]);
    d.set('ImgS', r4(s.image.size));
    if (s.image.spot) d.set('ImgAt', N(SPOT_NAME[s.image.spot]));
  }
  if (s.pages) d.set('Pg', [...s.pages]);
  return d;
}

/** A stored set (resolved), or null when it is not one we can read. */
export function readSet(d: PdfDict): MarkSet | null {
  const kind = byValue(KIND_NAME, nameOf(d.get('K')));
  if (!kind) return null;
  const str = (k: string): string | undefined => {
    const v = d.get(k);
    return v instanceof PdfString ? v.text() : undefined;
  };
  const num = (k: string, def: number): number => {
    const v = numOf(d.get(k));
    return v !== undefined && Number.isFinite(v) ? v : def;
  };
  const def = defaultSet(kind);
  const texts: Partial<Record<Spot, string>> = {};
  const t = d.get('T');
  if (Array.isArray(t))
    for (let i = 0; i + 1 < t.length; i += 2) {
      const spot = byValue(SPOT_NAME, nameOf(t[i]));
      const v = t[i + 1];
      if (spot && v instanceof PdfString) texts[spot] = v.text();
    }
  const c = d.get('C');
  const rgb = Array.isArray(c) ? c.filter((x): x is number => typeof x === 'number') : [];
  const colour: Rgb =
    rgb.length === 3
      ? [clamp(rgb[0] ?? 0, 0, 1), clamp(rgb[1] ?? 0, 0, 1), clamp(rgb[2] ?? 0, 0, 1)]
      : def.colour;
  const pg = d.get('Pg');
  const pages = Array.isArray(pg)
    ? pg.filter((x): x is number => typeof x === 'number' && Number.isInteger(x) && x >= 0)
    : null;
  const layer = d.get('L');
  const img = d.get('Img');
  const px = d.get('ImgPx');
  const out: MarkSet = {
    kind,
    texts,
    family: str('Fam') ?? def.family,
    size: clamp(num('Sz', def.size), 1, 1000),
    colour,
    opacity: clamp(num('O', def.opacity), 0, 1),
    usage: byValue(USAGE_NAME, nameOf(d.get('U'))) ?? 'both',
    margin: clamp(num('Mg', def.margin), 0, 1000),
    pages,
  };
  if (layer instanceof PdfRef) out.layer = layer.num;
  const gs = d.get('GS');
  if (gs instanceof PdfRef) out.state = gs.num;
  const wt = str('WT');
  if (wt !== undefined) out.watermark = wt;
  const w = nameOf(d.get('W'));
  if (w) out.place = w === 'Diagonal' ? 'diagonal' : 'centre';
  if (img instanceof PdfRef) {
    const at = byValue(SPOT_NAME, nameOf(d.get('ImgAt')));
    out.image = {
      ref: img.num,
      px:
        Array.isArray(px) && typeof px[0] === 'number' && typeof px[1] === 'number'
          ? [px[0], px[1]]
          : [1, 1],
      size: num('ImgS', kind === 'watermark' ? 0.5 : 28),
      ...(at ? { spot: at } : {}),
    };
  }
  return out;
}

/** The /PageMarks value (null: no marks, the entry goes). */
export function storedValue(m: StoredMarks): PdfDict | null {
  if (m.sets.length === 0) return null;
  const fonts: PdfValue[] = [];
  for (const [key, num] of m.fonts) fonts.push(PdfString.of(key), new PdfRef(num));
  return D({
    V: 1,
    Dt: PdfString.of(m.date),
    Fn: PdfString.of(m.file),
    Fonts: fonts,
    Sets: m.sets.map(setDict),
  });
}

/** The stored marks from a resolved /PageMarks value (its sets resolved), or null. */
export function readStored(v: PdfValue | undefined, sets: readonly PdfValue[]): StoredMarks | null {
  if (!isDict(v)) return null;
  const str = (k: string): string => {
    const x = v.get(k);
    return x instanceof PdfString ? x.text() : '';
  };
  const fonts = new Map<string, number>();
  const f = v.get('Fonts');
  if (Array.isArray(f))
    for (let i = 0; i + 1 < f.length; i += 2) {
      const k = f[i];
      const r = f[i + 1];
      if (k instanceof PdfString && r instanceof PdfRef) fonts.set(k.text(), r.num);
    }
  const out: MarkSet[] = [];
  for (const s of sets) {
    if (!isDict(s)) continue;
    const set = readSet(s);
    // One set per kind: a second one of a kind is not ours to draw.
    if (set && !out.some((o) => o.kind === set.kind)) out.push(set);
  }
  return { sets: out, date: str('Dt'), file: str('Fn'), fonts };
}
