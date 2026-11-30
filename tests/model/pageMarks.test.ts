// Page Marks (M15-12, D-86): the fields, where a mark goes, ranges kept with
// their pages after a page operation, and the stored settings.
import { describe, expect, it } from 'vitest';
import {
  defaultSet,
  fillFields,
  followsPages,
  imageSize,
  placeMark,
  readStored,
  remapPages,
  setDraws,
  storedValue,
  type MarkSet,
} from '../../src/model/pageMarks';
import { PdfRef, isDict } from '../../src/model/pdf/objects';

const fields = { sheets: ['', 'P-101', 'P-102'], date: '30 Nov 2026', file: 'plan.pdf' };

describe('fields', () => {
  it('fills the page, total, sheet, date and file name', () => {
    expect(fillFields('Page {page} of {total}', 1, 3, fields)).toBe('Page 2 of 3');
    expect(fillFields('{sheet} · {file} · {date}', 1, 3, fields)).toBe(
      'P-101 · plan.pdf · 30 Nov 2026',
    );
  });
  it('uses the page number for a page without a sheet number', () => {
    expect(fillFields('Sheet {sheet}', 0, 3, fields)).toBe('Sheet 1');
  });
  it('leaves other braces alone', () => {
    expect(fillFields('{pages} {x} {page}', 2, 3, fields)).toBe('{pages} {x} 3');
  });
  it('knows which texts change with the page order', () => {
    expect(followsPages('Page {page}')).toBe(true);
    expect(followsPages('{sheet}')).toBe(true);
    expect(followsPages('Issued {date}, {file}')).toBe(false);
  });
});

describe('where a mark goes', () => {
  // A3 landscape, a 100 × 10 mark, 20 pt from the edges.
  const W = 1190.55;
  const H = 841.89;
  it('puts header and footer spots inside the margin', () => {
    expect(placeMark('top-left', W, H, 100, 10, 20)).toEqual({ x: 70, y: H - 25, turn: 0 });
    expect(placeMark('top-centre', W, H, 100, 10, 20)).toEqual({ x: W / 2, y: H - 25, turn: 0 });
    expect(placeMark('bottom-right', W, H, 100, 10, 20)).toEqual({ x: W - 70, y: 25, turn: 0 });
  });
  it('centres a watermark, or turns it along the diagonal', () => {
    expect(placeMark('centre', W, H, 300, 80, 20)).toEqual({ x: W / 2, y: H / 2, turn: 0 });
    const d = placeMark('diagonal', W, H, 300, 80, 20);
    expect(d.turn).toBeCloseTo(35.27, 1);
    expect(placeMark('diagonal', 595, 842, 1, 1, 0).turn).toBeCloseTo(54.75, 1);
  });
  it('sizes images by height in a header and by page width as a watermark', () => {
    const logo: MarkSet = {
      ...defaultSet('headerFooter'),
      image: { ref: 1, px: [400, 100], size: 20 },
    };
    expect(imageSize(logo, 595)).toEqual({ w: 80, h: 20 });
    const wm: MarkSet = {
      ...defaultSet('watermark'),
      image: { ref: 1, px: [200, 100], size: 0.5 },
    };
    expect(imageSize(wm, 600)).toEqual({ w: 300, h: 150 });
  });
});

describe('pages after a page operation', () => {
  it('keeps every page as every page', () => {
    expect(remapPages(null, [0, -1, 1])).toBeNull();
  });
  it('follows the sheets and drops deleted ones', () => {
    // Page 1 deleted, a page inserted at the front: old 0 → 1, old 2 → 2.
    expect(remapPages([0, 1, 2], [1, -1, 2])).toEqual([1, 2]);
    // Pages moved: 2 → 0, 0 → 1, 1 → 2.
    expect(remapPages([2], [1, 2, 0])).toEqual([0]);
  });
});

describe('stored settings', () => {
  it('reads back what is written', () => {
    const footer: MarkSet = {
      ...defaultSet('pageNumbers', { pageNumbers: 'Page {page} of {total}', watermark: '' }),
      texts: { 'bottom-centre': 'Sheet {sheet} – page {page} of {total}', 'top-right': '{file}' },
      colour: [0.2, 0.4, 0.6],
      usage: 'print',
      pages: [0, 2],
      layer: 20,
    };
    const wm: MarkSet = {
      ...defaultSet('watermark', { pageNumbers: '', watermark: 'DRAFT' }),
      usage: 'screen',
      layer: 21,
      image: { ref: 41, px: [640, 200], size: 0.4 },
    };
    const v = storedValue({
      sets: [footer, wm],
      date: '30 Nov 2026',
      file: 'plan.pdf',
      fonts: new Map([['inter-regular.ttf@', 40]]),
    });
    expect(isDict(v)).toBe(true);
    const sets = v?.get('Sets');
    const back = readStored(v ?? undefined, Array.isArray(sets) ? sets : []);
    expect(back?.date).toBe('30 Nov 2026');
    expect(back?.file).toBe('plan.pdf');
    expect(back?.fonts.get('inter-regular.ttf@')).toBe(40);
    expect(back?.sets).toEqual([footer, wm]);
    expect(v?.get('Fonts')).toContainEqual(new PdfRef(40));
  });
  it('writes nothing when there are no marks', () => {
    expect(storedValue({ sets: [], date: '', file: '', fonts: new Map() })).toBeNull();
  });
  it('knows a set that draws nothing', () => {
    expect(setDraws(defaultSet('headerFooter'))).toBe(false);
    expect(setDraws({ ...defaultSet('headerFooter'), texts: { 'top-left': ' ' } })).toBe(false);
    expect(setDraws({ ...defaultSet('headerFooter'), texts: { 'top-left': 'A' } })).toBe(true);
  });
});
