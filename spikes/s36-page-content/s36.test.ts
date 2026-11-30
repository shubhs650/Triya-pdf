// Spike S36 (M15-02, D-82, D-86): the findings as tests. Pure pieces first
// (placement, page labels, fields, layer order), then the route on the app's
// engine with the page corpus.
import { describe, expect, it } from 'vitest';
import { LABELS_05, pageBytes } from '../../e2e/fixtures/page-corpus/index.ts';
import { PdfRef, PdfString } from '../../src/model/pdf/objects.ts';
import { engine } from '../s34-measure-markups/engine.ts';
import { diff, layersOf, ownStreams, render, triyaOf, withLayers } from './check.ts';
import { labelsOf, numberIn, numberTree, rangesFor } from './labels.ts';
import { mapOrder } from './layers.ts';
import { fill, spotAt } from './marks.ts';
import { FILES, packImport, packLabels } from './pack.ts';
import {
  displayedSize,
  fitCentre,
  placedCorners,
  placementMatrix,
  toDisplay,
} from './placement.ts';
import { Session } from './session.ts';

const A3: [number, number, number, number] = [0, 0, 1190.551, 841.89];

describe('placement (displayed space → user space)', () => {
  it('maps the displayed top-left corner to the right user-space corner for each turn', () => {
    const crop: [number, number, number, number] = [10, 20, 110, 220];
    // The visible top-left as displayed, in user space: (x0,y1) at 0°, (x0,y0) at 90°, (x1,y0) at 180°, (x1,y1) at 270°.
    const want: Record<number, [number, number]> = {
      0: [10, 220],
      90: [10, 20],
      180: [110, 20],
      270: [110, 220],
    };
    for (const r of [0, 90, 180, 270]) {
      const m = toDisplay(crop, r);
      const [x, y] = want[r] ?? [NaN, NaN];
      expect([m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]).toEqual([0, 0]);
    }
    expect(displayedSize(crop, 90)).toEqual({ w: 200, h: 100 });
  });

  it('fits a portrait A4 source centred on an A3 landscape page, upright as displayed', () => {
    const src = { w: 595.28, h: 841.89 };
    const p = fitCentre(src, A3, 0);
    expect(p.scale).toBeCloseTo(1, 3);
    const c = placedCorners(src, p, A3, 0);
    expect(c[0]?.[1]).toBeCloseTo(0, 1); // top-left of the source at the top of the page
    expect((c[0]?.[0] ?? 0) + (c[1]?.[0] ?? 0)).toBeCloseTo(1190.551, 1);
  });

  it('keeps a placement upright as displayed on a turned page and inside an offset crop box', () => {
    const src = { w: 200, h: 100 };
    const p = { cx: 150, cy: 100, scale: 1, rotation: 0 };
    for (const [crop, rot] of [
      [[0, 0, 841.89, 1190.551], 90],
      [[113.386, 85.039, 1303.937, 926.929], 0],
    ] as const) {
      const c = placedCorners(src, p, [...crop], rot);
      expect(c).toEqual([
        [50, 50],
        [250, 50],
        [250, 150],
        [50, 150],
      ]);
    }
  });

  it('turns clockwise as seen and scales about the centre', () => {
    const src = { w: 200, h: 100 };
    const c = placedCorners(src, { cx: 300, cy: 300, scale: 0.5, rotation: 90 }, A3, 0);
    // The source's top-left goes to the top-right after a quarter turn clockwise.
    expect(c[0]).toEqual([325, 250]);
    const m = placementMatrix(src, { cx: 0, cy: 0, scale: 2, rotation: 0 }, A3, 0);
    expect(m[0]).toBe(2);
    expect(m[3]).toBe(2);
  });
});

describe('page labels', () => {
  it('formats the PDF number styles', () => {
    expect([
      numberIn('D', 14),
      numberIn('R', 14),
      numberIn('r', 4),
      numberIn('A', 28),
      numberIn('a', 2),
    ]).toEqual(['14', 'XIV', 'iv', 'BB', 'b']);
  });

  it('makes one range of a run of sheet numbers and free names of the rest', () => {
    const want = ['Cover', 'G-001', 'P-101', 'P-102', 'P-103', 'E-201', 'D-301', 'D-301A'];
    const r = rangesFor(want);
    expect(r).toEqual([
      { start: 0, prefix: 'Cover' },
      { start: 1, style: 'D', first: 1, prefix: 'G-00' },
      { start: 2, style: 'D', first: 101, prefix: 'P-' },
      { start: 5, style: 'D', first: 201, prefix: 'E-' },
      { start: 6, style: 'D', first: 301, prefix: 'D-' },
      { start: 7, prefix: 'D-301A' },
    ]);
    expect(labelsOf(r, want.length)).toEqual(want);
  });

  it('round-trips awkward labels (leading zeros, blanks, plain numbers, a 2,000-sheet run)', () => {
    const cases = [
      ['A-009', 'A-010', 'A-011'],
      ['', '', 'X-1', ''],
      ['1', '2', '3', 'iv', '5'],
      LABELS_05,
      Array.from({ length: 2000 }, (_, i) => `S-${String(1 + i)}`),
    ];
    for (const want of cases)
      expect(labelsOf(rangesFor(want), want.length)).toEqual(
        want.map((l, i) => (l === '' ? String(i + 1) : l)),
      );
    expect(rangesFor(cases[4] ?? [])).toHaveLength(1);
  });

  it('writes a number tree that starts at page 0', () => {
    const t = numberTree([{ start: 2, style: 'D', prefix: 'P-', first: 101 }]);
    const nums = t.get('Nums') as unknown[];
    expect(nums[0]).toBe(0);
    expect(nums[2]).toBe(2);
    expect(((nums[3] as Map<string, unknown>).get('P') as PdfString).text()).toBe('P-');
  });
});

describe('page marks', () => {
  it('fills the fields', () => {
    const f = { sheets: ['G-001', 'P-101'], date: '2026-11-30', file: 'set.pdf' };
    expect(fill('Sheet {sheet} · Page {page} of {total} · {date} · {file}', 1, 2, f)).toBe(
      'Sheet P-101 · Page 2 of 2 · 2026-11-30 · set.pdf',
    );
  });

  it('puts each spot inside the page margin, and the diagonal along the page diagonal', () => {
    expect(spotAt('top-right', 1000, 500, 100, 20, 10)).toEqual({ x: 940, y: 480, turn: 0 });
    expect(spotAt('bottom-left', 1000, 500, 100, 20, 10)).toEqual({ x: 60, y: 20, turn: 0 });
    expect(spotAt('diagonal', 1000, 1000, 10, 10, 0).turn).toBeCloseTo(45, 6);
  });
});

describe('source layers as sub-layers', () => {
  it("maps the source's /Order to the copies, keeps nesting and labels, and lists unlisted groups", () => {
    const map = new Map([
      [5, 50],
      [6, 60],
      [7, 70],
      [8, 80],
    ]);
    const order = [
      new PdfRef(5),
      new PdfRef(6),
      [new PdfRef(7)],
      [PdfString.of('Unused'), new PdfRef(99)],
    ];
    const out = mapOrder(order, map, [5, 6, 7, 8, 99]);
    expect(
      out.map((x) =>
        x instanceof PdfRef
          ? x.num
          : Array.isArray(x)
            ? x.map((y) => (y instanceof PdfRef ? y.num : 's'))
            : 's',
      ),
    ).toEqual([50, 60, [70], 80]);
  });
});

describe('the route on the app engine (page corpus)', () => {
  it('imports as a layer: own content untouched, layer off = the page as it was, data read back, a move is tiny', async () => {
    const e = await engine();
    const p = await packImport(e);
    const own = new Set((await ownStreams(p.original)).flat());
    expect(p.saves.every((s) => s.written.every((n) => !own.has(n)))).toBe(true);
    const L = await layersOf(p.bytes);
    expect(L.order.slice(0, 2)).toEqual([
      'Structural overlay S-501',
      ['Grid', 'Columns', ['Setting-out'], 'Notes'],
    ]);
    expect(L.layers.find((l) => l.name === 'Notes')?.on).toBe(false);
    const offStates = Object.fromEntries(
      ['Structural overlay S-501', 'Letterhead (behind, 35 %)'].map((n) => [
        L.layers.find((l) => l.name === n)?.num ?? -1,
        false,
      ]),
    );
    const [o0, o1] = await render(e, p.original, [0, 1], 0.25);
    const [a0, a1] = await render(e, await withLayers(p.bytes, offStates), [0, 1], 0.25);
    const [on1] = await render(e, p.bytes, [1], 0.25);
    expect(diff(a0 as never, o0 as never)).toBe(0);
    expect(diff(a1 as never, o1 as never)).toBe(0);
    expect(diff(on1 as never, o1 as never)).toBeGreaterThan(0.005);
    const t = await triyaOf(p.bytes);
    expect(t.map((x) => x.imports.length)).toEqual([1, 1, 1, 1, 1, 0]);
    expect(t[2]?.imports[0]?.place.map((v) => Math.round(v * 100) / 100)).toEqual([
      520, 400, 0.6, 10,
    ]);
    // Move or resize: the page and its Triya stream only.
    expect(p.saves[1]?.written.length).toBeLessThanOrEqual(3);
    expect(p.saves[1]?.tail).toBeLessThan(2000);
  }, 60_000);

  it('writes page labels every viewer reads, and PDFium leaves them behind after a page delete', async () => {
    const e = await engine();
    const p = await packLabels(e);
    expect(p.labels).toEqual(['Cover', 'P-101', 'P-102', 'P-103', 'E-201', 'D-301']);
    const s = await Session.open(e, p.bytes);
    s.deletePages([1]);
    // The tree is keyed by page index: without a rewrite, P-101's label moves to the next sheet.
    expect(s.labels()).toEqual(['Cover', 'P-101', 'P-102', 'P-103', 'E-201']);
    await s.close();
    const r = await Session.open(e, pageBytes(FILES.labels));
    expect(r.labels()).toEqual(LABELS_05);
    await r.close();
  }, 60_000);
});
