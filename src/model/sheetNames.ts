// Sheet names (M15-10, D-86, ADR-036 Amendment 2 decision 6): a sheet number
// per page, written as a standard page label (/PageLabels, ISO 32000-1
// §12.4.2) so other viewers show "P-101" in their page box, and an optional
// sheet title ("Ground floor piping plan") kept in Triya data. Pure: the
// number-tree rules, the table's number ranges, reading a box on every page
// (where the box lands on another page), and the Triya data in the catalog.
//
//   catalog /PieceInfo << /TriyaPDF << /LastModified (D:…)
//     /Private << … /Sheets << /V 1 /Pages [ << /N (P-101) /T (Title) >> … ] >> >> >> >>
//
// The /Pages array has one entry per page in page order and is written again,
// with /PageLabels, after every page insert, delete or move (PDFium moves
// neither). Another editor may reorder pages without knowing it: a title is
// then found by its page's sheet number (unique numbers only).
import { D, N, PdfString, isDict, nameOf, type PdfDict, type PdfValue } from './pdf/objects';

/** One page's sheet name: '' for none. */
export interface SheetName {
  number: string;
  title: string;
}

export const NO_SHEET: SheetName = { number: '', title: '' };

/** The longest sheet number and title kept (a page box and a thumbnail caption are short). */
export const MAX_NUMBER = 64;
export const MAX_TITLE = 256;

/** A page label's numbering style (/S): decimal, upper and lower roman, upper and lower letters. */
export type Style = 'D' | 'R' | 'r' | 'A' | 'a';

export interface LabelRange {
  /** 0-based index of the range's first page. */
  start: number;
  style?: Style;
  prefix?: string;
  /** The first page's number (default 1). */
  first?: number;
}

const ROMAN: [number, string][] = [
  [1000, 'M'],
  [900, 'CM'],
  [500, 'D'],
  [400, 'CD'],
  [100, 'C'],
  [90, 'XC'],
  [50, 'L'],
  [40, 'XL'],
  [10, 'X'],
  [9, 'IX'],
  [5, 'V'],
  [4, 'IV'],
  [1, 'I'],
];

function roman(n: number): string {
  let out = '';
  // A hostile /St (a million) must not make a megabyte string.
  let left = Math.min(n, 100_000);
  for (const [v, s] of ROMAN)
    while (left >= v) {
      out += s;
      left -= v;
    }
  return out;
}

/** A, B, … Z, AA, BB, … (the PDF rule: the letter repeated). */
function letters(n: number): string {
  const k = Math.min(Math.floor((n - 1) / 26) + 1, 64);
  return String.fromCharCode(65 + ((n - 1) % 26)).repeat(k);
}

export function numberIn(style: Style | undefined, n: number): string {
  if (!Number.isFinite(n) || n < 1) return style === 'D' ? String(Math.trunc(n)) : '';
  switch (style) {
    case 'D':
      return String(n);
    case 'R':
      return roman(n);
    case 'r':
      return roman(n).toLowerCase();
    case 'A':
      return letters(n);
    case 'a':
      return letters(n).toLowerCase();
    default:
      return '';
  }
}

/** Each page's label as a viewer shows it (the page number where no range covers a page). */
export function labelsOf(ranges: readonly LabelRange[], pageCount: number): string[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const out: string[] = [];
  let k = -1;
  for (let i = 0; i < pageCount; i++) {
    while (k + 1 < sorted.length && (sorted[k + 1]?.start ?? Infinity) <= i) k++;
    const r = sorted[k];
    if (!r) {
      out.push(String(i + 1));
      continue;
    }
    out.push(`${r.prefix ?? ''}${numberIn(r.style, (r.first ?? 1) + i - r.start)}`);
  }
  return out;
}

/** "P-101" → prefix "P-", number 101; null when the label does not end in a plain number. */
function splitNumber(label: string): { prefix: string; n: number } | null {
  const m = /^(.*?)([1-9]\d{0,8})$/u.exec(label);
  if (!m) return null;
  return { prefix: m[1] ?? '', n: Number(m[2]) };
}

/**
 * The fewest ranges that give each page `numbers[i]` as its label (pages with
 * '' show their page number): a run of one prefix with consecutive numbers is
 * one range ("P-101", "P-102" → /P (P-) /S /D /St 101), anything else a
 * one-page free name ("Cover").
 */
export function rangesFor(numbers: readonly string[]): LabelRange[] {
  const out: LabelRange[] = [];
  let i = 0;
  while (i < numbers.length) {
    const label = numbers[i] ?? '';
    if (label === '') {
      out.push({ start: i, style: 'D', first: i + 1 });
      let j = i + 1;
      while (j < numbers.length && numbers[j] === '') j++;
      i = j;
      continue;
    }
    const s = splitNumber(label);
    if (!s) {
      out.push({ start: i, prefix: label });
      i++;
      continue;
    }
    let j = i + 1;
    while (j < numbers.length) {
      const t = splitNumber(numbers[j] ?? '');
      if (t?.prefix !== s.prefix || t.n !== s.n + (j - i)) break;
      j++;
    }
    out.push({ start: i, style: 'D', first: s.n, ...(s.prefix ? { prefix: s.prefix } : {}) });
    i = j;
  }
  // A plain run that the one before already continues is left out.
  return out.filter((r, k) => {
    const prev = out[k - 1];
    if (!prev || r.prefix !== undefined || prev.prefix !== undefined) return true;
    return !(
      r.style === 'D' &&
      prev.style === 'D' &&
      (r.first ?? 1) === (prev.first ?? 1) + (r.start - prev.start)
    );
  });
}

/** The /PageLabels number tree: one leaf (/Nums), which starts at page 0. */
export function numberTree(ranges: readonly LabelRange[]): PdfDict {
  const nums: PdfValue[] = [];
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    const d: PdfDict = new Map();
    if (r.style) d.set('S', N(r.style));
    if (r.prefix !== undefined && r.prefix !== '') d.set('P', PdfString.of(r.prefix));
    if (r.first !== undefined && r.first !== 1) d.set('St', r.first);
    nums.push(r.start, d);
  }
  if (nums[0] !== 0) nums.unshift(0, D({ S: N('D') }));
  return D({ Nums: nums });
}

/** One /PageLabels range dictionary as read (`start` from its key). */
export function rangeOf(start: number, d: PdfDict): LabelRange {
  const s = nameOf(d.get('S'));
  const p = d.get('P');
  const st = d.get('St');
  return {
    start,
    ...(s === 'D' || s === 'R' || s === 'r' || s === 'A' || s === 'a' ? { style: s } : {}),
    ...(p instanceof PdfString ? { prefix: p.text() } : {}),
    ...(typeof st === 'number' && Number.isInteger(st) && st >= 1 ? { first: st } : {}),
  };
}

// ------------------------------------------------------------------ the table's rules

/** A sheet number or title as typed: one line, no control characters, trimmed, capped. */
export function cleanText(text: string, max: number): string {
  return (
    text
      // eslint-disable-next-line no-control-regex -- control characters are what is removed
      .replace(/[\u0000-\u001f\u007f\u2028\u2029]+/gu, ' ')
      .replace(/\s+/gu, ' ')
      .trim()
      .slice(0, max)
  );
}

export const cleanSheet = (s: SheetName): SheetName => ({
  number: cleanText(s.number, MAX_NUMBER),
  title: cleanText(s.title, MAX_TITLE),
});

/**
 * A number range (the table's Fill): `pages` (0-based, in order) get `prefix`
 * and consecutive numbers from `start` ("101"; "001" keeps three digits).
 * Null when `start` is not a whole number of at most nine digits.
 */
export function numberRange(
  pages: readonly number[],
  prefix: string,
  start: string,
): Map<number, string> | null {
  const s = start.trim();
  if (!/^\d{1,9}$/u.test(s)) return null;
  const first = Number(s);
  const width = s.length;
  const out = new Map<number, string>();
  pages.forEach((p, i) => {
    const n = String(first + i).padStart(width, '0');
    out.set(p, cleanText(`${prefix}${n}`, MAX_NUMBER));
  });
  return out;
}

/** Whether the document has anything to keep: a number or a title on some page. */
export const hasSheets = (names: readonly SheetName[]): boolean =>
  names.some((s) => s.number !== '' || s.title !== '');

/**
 * The page a typed sheet number names (0-based), or null: the same text,
 * then the same ignoring case and spaces. The first page wins when two share it.
 */
export function findSheet(names: readonly SheetName[], text: string): number | null {
  const want = text.trim();
  if (want === '') return null;
  const exact = names.findIndex((s) => s.number !== '' && s.number === want);
  if (exact >= 0) return exact;
  const key = (s: string) => s.replace(/\s+/gu, '').toLocaleLowerCase();
  const k = key(want);
  const loose = names.findIndex((s) => s.number !== '' && key(s.number) === k);
  return loose >= 0 ? loose : null;
}

/** The names after a page operation: `map[old] = new index` (−1: deleted); new pages have none. */
export function remapSheets(
  names: readonly SheetName[],
  map: readonly number[],
  pageCount: number,
): SheetName[] {
  const out: SheetName[] = Array.from({ length: pageCount }, () => NO_SHEET);
  names.forEach((s, old) => {
    const to = map[old];
    if (to !== undefined && to >= 0 && to < pageCount) out[to] = s;
  });
  return out;
}

// ------------------------------------------------------------------ boxes on other pages

/** A box in the viewer's page space: points from the page's top-left corner, before its /Rotate. */
export interface PageBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface Size {
  width: number;
  height: number;
}

/**
 * Where a box drawn on one page lies on another: it keeps its distance from
 * the page corner nearest to it, so a title block in the bottom-right corner
 * is found on an A1 sheet and an A3 sheet alike. Pages of the same size get
 * the same box.
 */
export function boxOnPage(box: PageBox, from: Size, to: Size): PageBox {
  const right = box.x + box.width / 2 > from.width / 2;
  const bottom = box.y + box.height / 2 > from.height / 2;
  const x = right ? to.width - (from.width - box.x) : box.x;
  const y = bottom ? to.height - (from.height - box.y) : box.y;
  return { x, y, width: box.width, height: box.height };
}

/**
 * A box in the unturned page space (`w` × `h`) as it lies on the page as
 * shown, turned `q` quarter turns clockwise (the OCR raster's space).
 */
export function turnBox(box: PageBox, q: number, w: number, h: number): PageBox {
  switch (((q % 4) + 4) % 4) {
    case 1:
      return { x: h - box.y - box.height, y: box.x, width: box.height, height: box.width };
    case 2:
      return {
        x: w - box.x - box.width,
        y: h - box.y - box.height,
        width: box.width,
        height: box.height,
      };
    case 3:
      return { x: box.y, y: w - box.x - box.width, width: box.height, height: box.width };
    default:
      return { ...box };
  }
}

/** The part of `box` on a `size` page (null: none of it). */
export function clipBox(box: PageBox, size: Size): PageBox | null {
  const x0 = Math.max(0, box.x);
  const y0 = Math.max(0, box.y);
  const x1 = Math.min(size.width, box.x + box.width);
  const y1 = Math.min(size.height, box.y + box.height);
  return x1 - x0 >= 1 && y1 - y0 >= 1 ? { x: x0, y: y0, width: x1 - x0, height: y1 - y0 } : null;
}

// ------------------------------------------------------------------ reading the stored names

/** The Triya data's own key in /PieceInfo, and what our /Private holds for sheets. */
export const APP_KEY = 'TriyaPDF';
export const SHEETS_KEY = 'Sheets';

/** The stored entries (one per page as written), or null when the file has none of ours. */
export function readStored(sheets: PdfValue | undefined): SheetName[] | null {
  if (!isDict(sheets) || sheets.get('V') !== 1) return null;
  const pages = sheets.get('Pages');
  if (!Array.isArray(pages)) return null;
  return pages.map((p) => {
    if (!isDict(p)) return NO_SHEET;
    const n = p.get('N');
    const t = p.get('T');
    return cleanSheet({
      number: n instanceof PdfString ? n.text() : '',
      title: t instanceof PdfString ? t.text() : '',
    });
  });
}

/**
 * Each page's sheet name from what a viewer shows (`labels`: each page's
 * label, null where the file has no /PageLabels) and our stored entries. A
 * label that is just the page number is no sheet number. A title belongs to
 * its page while the stored number still matches; otherwise (pages moved by
 * another editor) it follows its sheet number when that number is unique.
 */
export function mergeSheets(
  labels: readonly (string | null)[],
  stored: readonly SheetName[] | null,
): SheetName[] {
  const numbers = labels.map((l, i) => {
    const s = l === null ? '' : cleanText(l, MAX_NUMBER);
    return s === String(i + 1) ? '' : s;
  });
  if (!stored) return numbers.map((number) => ({ number, title: '' }));
  const byNumber = new Map<string, string | null>();
  for (const s of stored)
    if (s.number !== '' && s.title !== '')
      byNumber.set(s.number, byNumber.has(s.number) ? null : s.title);
  return numbers.map((number, i) => {
    const here = stored[i];
    if (here?.number === number) return { number, title: here.title };
    const title = number === '' ? undefined : byNumber.get(number);
    return { number, title: title ?? '' };
  });
}

/** Our /Sheets value for `names` (null: nothing to keep). */
export function storedValue(names: readonly SheetName[]): PdfDict | null {
  if (!hasSheets(names)) return null;
  return D({
    V: 1,
    Pages: names.map((s) => {
      const d: PdfDict = new Map([['N', PdfString.of(s.number)]]);
      if (s.title !== '') d.set('T', PdfString.of(s.title));
      return d;
    }),
  });
}

/**
 * The catalog's /PieceInfo with our sheets set to `sheets` (null: removed):
 * other applications' entries and our other keys (a comparison file's own
 * data, page marks) are kept. Null when nothing is left.
 */
export function pieceInfoWith(
  pieceInfo: PdfValue | undefined,
  sheets: PdfDict | null,
  modified: string,
): PdfDict | null {
  const copy = (v: PdfValue | undefined): PdfDict =>
    isDict(v) ? new Map(v) : new Map<string, PdfValue>();
  const out = copy(pieceInfo);
  const appDict = copy(out.get(APP_KEY));
  const privDict = copy(appDict.get('Private'));
  if (sheets) privDict.set(SHEETS_KEY, sheets);
  else privDict.delete(SHEETS_KEY);
  // Only our sheets were there: our entry goes.
  const ours = [...privDict.keys()].filter((k) => k !== 'Type' && k !== 'V');
  if (ours.length === 0) out.delete(APP_KEY);
  else {
    if (!privDict.has('Type')) privDict.set('Type', N('TriyaDocument'));
    if (!privDict.has('V')) privDict.set('V', 1);
    appDict.set('Private', privDict);
    appDict.set('LastModified', PdfString.of(modified));
    out.set(APP_KEY, appDict);
  }
  return out.size ? out : null;
}

/** "D:20261130120000Z" for `d` (the /LastModified of §14.5). */
export function pdfDate(d: Date): string {
  const p = (n: number) => String(n).padStart(2, '0');
  return `D:${String(d.getUTCFullYear())}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}Z`;
}
