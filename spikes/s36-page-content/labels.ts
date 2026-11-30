// Spike S36 (M15-02, D-86): sheet numbers as standard page labels. Pure.
//
// /PageLabels is a number tree keyed by the 0-based index of a range's first
// page (ISO 32000-1 §12.4.2). Each range has an optional numbering style
// (/S: /D 1 2 3, /R I II, /r i ii, /A A B, /a a b), an optional prefix (/P)
// and a start (/St, default 1). A page's label is the prefix followed by its
// number in the style; a range without /S has no number, so a one-page range
// with only /P gives that page a free name ("Cover", "G-001A").
//
// `rangesFor` turns the labels a person wants, page by page, into the fewest
// ranges: runs of "prefix + consecutive decimal number" become one range
// ("P-101", "P-102", "P-103" → /P (P-) /S /D /St 101), anything else a
// one-page free name. `labelsOf` reads them back the way a viewer does.
import {
  D,
  N,
  PdfRef,
  PdfString,
  type PdfDict,
  type PdfValue,
} from '../../src/model/pdf/objects.ts';
import { catalog, type Edit } from './edit.ts';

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
  for (const [v, s] of ROMAN)
    while (n >= v) {
      out += s;
      n -= v;
    }
  return out;
}

/** A, B, … Z, AA, BB, … (the PDF rule: the letter repeated). */
function letters(n: number): string {
  const k = Math.floor((n - 1) / 26) + 1;
  return String.fromCharCode(65 + ((n - 1) % 26)).repeat(k);
}

export function numberIn(style: Style | undefined, n: number): string {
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

/** Each page's label, as a viewer shows it (null where no range covers a page: the page number). */
export function labelsOf(ranges: readonly LabelRange[], pageCount: number): string[] {
  const sorted = [...ranges].sort((a, b) => a.start - b.start);
  const out: string[] = [];
  for (let i = 0; i < pageCount; i++) {
    let r: LabelRange | undefined;
    for (const x of sorted) if (x.start <= i) r = x;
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

/** The fewest ranges that give each page `labels[i]` (pages with '' keep their page number). */
export function rangesFor(labels: readonly string[]): LabelRange[] {
  const out: LabelRange[] = [];
  let i = 0;
  while (i < labels.length) {
    const label = labels[i] ?? '';
    if (label === '') {
      // A plain page number: a decimal range that continues the page count.
      out.push({ start: i, style: 'D', first: i + 1 });
      let j = i + 1;
      while (j < labels.length && labels[j] === '') j++;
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
    while (j < labels.length) {
      const t = splitNumber(labels[j] ?? '');
      if (t?.prefix !== s.prefix || t.n !== s.n + (j - i)) break;
      j++;
    }
    out.push({ start: i, style: 'D', first: s.n, ...(s.prefix ? { prefix: s.prefix } : {}) });
    i = j;
  }
  // Drop ranges that the one before already continues (a plain run after a plain run).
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

/** The /PageLabels number tree (one leaf: /Nums; a 2,000-sheet set is still one small array). */
export function numberTree(ranges: readonly LabelRange[]): PdfDict {
  const nums: PdfValue[] = [];
  for (const r of [...ranges].sort((a, b) => a.start - b.start)) {
    const d: PdfDict = new Map();
    if (r.style) d.set('S', N(r.style));
    if (r.prefix !== undefined && r.prefix !== '') d.set('P', PdfString.of(r.prefix));
    if (r.first !== undefined && r.first !== 1) d.set('St', r.first);
    nums.push(r.start, d);
  }
  // A tree must start at page 0: a page before the first range keeps its number.
  if (nums[0] !== 0) nums.unshift(0, D({ S: N('D') }));
  return D({ Nums: nums });
}

/**
 * Writes /PageLabels for `labels` (one per page) into the catalog, or into
 * its own object when the file keeps it indirect. PDFium neither writes nor
 * moves page labels: after a page insert, delete or move the app writes them
 * again from the sheet names it keeps per page, in the same undo step.
 */
export async function setPageLabels(e: Edit, labels: readonly string[]): Promise<LabelRange[]> {
  const ranges = rangesFor(labels);
  const tree = numberTree(ranges);
  const cat = await catalog(e);
  const cur = cat.dict.get('PageLabels');
  if (cur instanceof PdfRef) e.put(cur.num, tree);
  else {
    cat.dict.set('PageLabels', tree);
    e.put(cat.ref.num, cat.dict);
  }
  return ranges;
}
