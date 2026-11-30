// Sheet names (M15-10, D-86): the number-tree writer, the range rules, boxes
// on other pages and the stored Triya data. Written before the code (TDD).
import { describe, expect, it } from 'vitest';
import {
  boxOnPage,
  cleanText,
  clipBox,
  findSheet,
  labelsOf,
  mergeSheets,
  numberIn,
  numberRange,
  numberTree,
  pieceInfoWith,
  rangeOf,
  rangesFor,
  readStored,
  remapSheets,
  storedValue,
  turnBox,
  type SheetName,
} from '../../src/model/sheetNames';
import { D, N, PdfString, isDict, serialize, type PdfDict } from '../../src/model/pdf/objects';

const sheets = (...n: string[]): SheetName[] => n.map((number) => ({ number, title: '' }));

describe('page label numbers', () => {
  it('writes every style', () => {
    expect(numberIn('D', 12)).toBe('12');
    expect(numberIn('R', 1994)).toBe('MCMXCIV');
    expect(numberIn('r', 4)).toBe('iv');
    expect(numberIn('A', 28)).toBe('BB');
    expect(numberIn('a', 3)).toBe('c');
    expect(numberIn(undefined, 5)).toBe('');
  });
  it('caps hostile starts', () => {
    expect(numberIn('R', 1e9).length).toBeLessThan(200);
    expect(numberIn('A', 1e9).length).toBeLessThanOrEqual(64);
  });
});

describe('rangesFor (the fewest ranges)', () => {
  it('makes one range of a prefix with consecutive numbers', () => {
    expect(rangesFor(['P-101', 'P-102', 'P-103'])).toEqual([
      { start: 0, style: 'D', first: 101, prefix: 'P-' },
    ]);
  });
  it('makes free names and keeps plain page numbers', () => {
    const labels = ['Cover', 'P-101', 'P-102', '', '', 'E-201', 'D-301'];
    const r = rangesFor(labels);
    expect(r).toEqual([
      { start: 0, prefix: 'Cover' },
      { start: 1, style: 'D', first: 101, prefix: 'P-' },
      { start: 3, style: 'D', first: 4 },
      { start: 5, style: 'D', first: 201, prefix: 'E-' },
      { start: 6, style: 'D', first: 301, prefix: 'D-' },
    ]);
    expect(labelsOf(r, labels.length)).toEqual([
      'Cover',
      'P-101',
      'P-102',
      '4',
      '5',
      'E-201',
      'D-301',
    ]);
  });
  it('round-trips every case (gaps, leading zeros, repeats, a 2,000-sheet run)', () => {
    const cases: string[][] = [
      ['A-001', 'A-002', 'A-010', 'A-011'],
      ['P-101', 'P-103', 'P-104'],
      ['X', 'X', 'X'],
      ['1', '2', '3'],
      ['', 'G-001', ''],
      ['P-101A', 'P-101B'],
      ['Ü-1', 'Ü-2'],
      Array.from({ length: 2000 }, (_, i) => `S-${String(1001 + i)}`),
    ];
    for (const c of cases) {
      const want = c.map((l, i) => (l === '' ? String(i + 1) : l));
      expect(labelsOf(rangesFor(c), c.length)).toEqual(want);
    }
    expect(rangesFor(cases[7] ?? [])).toHaveLength(1);
  });
  it('drops a plain run that continues the one before', () => {
    expect(rangesFor(['1', '2', '', ''])).toEqual([{ start: 0, style: 'D', first: 1 }]);
  });
});

describe('numberTree', () => {
  it('starts at page 0 and leaves defaults out', () => {
    const tree = numberTree([{ start: 1, style: 'D', prefix: 'P-', first: 101 }]);
    expect(serialize(tree)).toBe('<</Nums [0 <</S /D>> 1 <</S /D /P (P-) /St 101>>]>>');
  });
  it('reads a range dictionary back', () => {
    expect(rangeOf(4, D({ S: N('r'), P: PdfString.of('A-'), St: 7 }))).toEqual({
      start: 4,
      style: 'r',
      prefix: 'A-',
      first: 7,
    });
    expect(rangeOf(0, D({ S: N('Q'), St: -3 }))).toEqual({ start: 0 });
  });
});

describe('the table', () => {
  it('fills a number range, keeping the typed width', () => {
    expect([...(numberRange([1, 2, 3], 'P-', '101') ?? [])]).toEqual([
      [1, 'P-101'],
      [2, 'P-102'],
      [3, 'P-103'],
    ]);
    expect(numberRange([0, 1], 'A-', '009')?.get(1)).toBe('A-010');
    expect(numberRange([0], 'A-', 'x1')).toBeNull();
    expect(numberRange([0], 'A-', '')).toBeNull();
  });
  it('cleans typed text to one line', () => {
    expect(cleanText('  GA\nPlan\t L1 ', 64)).toBe('GA Plan L1');
    expect(cleanText('x'.repeat(100), 64)).toHaveLength(64);
  });
  it('finds a sheet by its number', () => {
    const names = sheets('Cover', 'P-101', 'P-102', '');
    expect(findSheet(names, 'P-102')).toBe(2);
    expect(findSheet(names, ' p-101 ')).toBe(1);
    expect(findSheet(names, 'P-999')).toBeNull();
    expect(findSheet(names, '')).toBeNull();
  });
  it('follows pages through an operation', () => {
    const names = sheets('A', 'B', 'C');
    // Delete page 2, then a new page at the front.
    expect(remapSheets(names, [1, -1, 2], 3).map((s) => s.number)).toEqual(['', 'A', 'C']);
  });
});

describe('boxes on other pages', () => {
  const a3 = { width: 1190.55, height: 841.89 };
  const a1 = { width: 2383.94, height: 1683.78 };
  it('keeps the distance from the nearest corner', () => {
    const box = { x: 1000, y: 760, width: 150, height: 30 };
    expect(boxOnPage(box, a3, a3)).toEqual(box);
    const on = boxOnPage(box, a3, a1);
    expect(on.x).toBeCloseTo(a1.width - (a3.width - 1000));
    expect(on.y).toBeCloseTo(a1.height - (a3.height - 760));
    expect(boxOnPage({ x: 10, y: 10, width: 20, height: 20 }, a3, a1)).toEqual({
      x: 10,
      y: 10,
      width: 20,
      height: 20,
    });
  });
  it('turns a box with the page', () => {
    const box = { x: 10, y: 20, width: 30, height: 40 };
    // A 100 × 200 page turned once is 200 × 100: the top-left corner goes top-right.
    expect(turnBox(box, 1, 100, 200)).toEqual({ x: 140, y: 10, width: 40, height: 30 });
    expect(turnBox(box, 2, 100, 200)).toEqual({ x: 60, y: 140, width: 30, height: 40 });
    expect(turnBox(box, 3, 100, 200)).toEqual({ x: 20, y: 60, width: 40, height: 30 });
    expect(turnBox(box, 0, 100, 200)).toEqual(box);
  });
  it('clips a box to the page', () => {
    expect(clipBox({ x: -5, y: 5, width: 10, height: 10 }, { width: 50, height: 50 })).toEqual({
      x: 0,
      y: 5,
      width: 5,
      height: 10,
    });
    expect(clipBox({ x: 60, y: 5, width: 10, height: 10 }, { width: 50, height: 50 })).toBeNull();
  });
});

describe('stored names', () => {
  const names: SheetName[] = [
    { number: 'G-001', title: 'General notes' },
    { number: 'P-101', title: 'Ground floor' },
    { number: '', title: '' },
    { number: 'P-102', title: 'First floor' },
  ];
  const stored = readStored(storedValue(names) ?? undefined);

  it('writes and reads one entry per page', () => {
    expect(stored).toEqual(names);
    expect(storedValue([{ number: '', title: '' }])).toBeNull();
    expect(readStored(D({ V: 2, Pages: [] }))).toBeNull();
  });
  it('takes numbers from the labels, a label that is the page number being none', () => {
    expect(mergeSheets(['G-001', 'P-101', '3', 'P-102'], stored)).toEqual(names);
    expect(mergeSheets([null, null], null)).toEqual(sheets('', ''));
    expect(mergeSheets(['i', '2'], null)).toEqual(sheets('i', ''));
  });
  it('lets a title follow its number when another editor moved the pages', () => {
    const moved = mergeSheets(['P-102', 'G-001', 'P-101', '4'], stored);
    expect(moved.map((s) => s.title)).toEqual(['First floor', 'General notes', 'Ground floor', '']);
  });
  it('keeps other data in /PieceInfo', () => {
    const other: PdfDict = D({ Other: D({ Private: 1 }) });
    const withOurs = pieceInfoWith(other, storedValue(names), 'D:20261130000000Z');
    expect(isDict(withOurs?.get('Other'))).toBe(true);
    const back = pieceInfoWith(withOurs ?? undefined, null, 'D:20261130000000Z');
    expect(back && [...back.keys()]).toEqual(['Other']);
    expect(pieceInfoWith(undefined, null, 'D:x')).toBeNull();
    // A comparison file's own data stays, with its type.
    const cmp = D({
      TriyaPDF: D({ Private: D({ Type: N('TriyaComparison'), V: 1, Data: 1 }) }),
    });
    const both = pieceInfoWith(cmp, storedValue(names), 'D:x');
    const priv = (both?.get('TriyaPDF') as PdfDict).get('Private') as PdfDict;
    expect(serialize(priv.get('Type') ?? null)).toBe('/TriyaComparison');
    expect(priv.has('Data') && priv.has('Sheets')).toBe(true);
  });
});
