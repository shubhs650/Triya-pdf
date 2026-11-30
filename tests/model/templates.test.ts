// M15-13 (D-87): the engineering templates' geometry. Pure: what the Work
// worker draws and the dialog previews.
import { describe, expect, it } from 'vitest';
import {
  MAJOR_EVERY,
  SHARED_FIELDS,
  SKETCH_MIN_SIDE,
  SPACING_POINTS,
  TEMPLATE_KINDS,
  TITLE_FIELDS,
  drawingOps,
  gridArea,
  marginOf,
  num,
  spacingOf,
  spacingsOf,
  templateDrawing,
  templateFits,
  type Rect,
  type Segment,
} from '../../src/model/templates/geometry';

const MM = 72 / 25.4;
const A4: [number, number] = [595.28, 841.89];
const A3L: [number, number] = [1190.55, 841.89];
const LETTER: [number, number] = [612, 792];

const close = (a: number, b: number, eps = 1e-6) => Math.abs(a - b) <= eps;
const inside = ([x, y, w, h]: Rect, [ox, oy, ow, oh]: Rect, eps = 1e-6) =>
  x >= ox - eps && y >= oy - eps && x + w <= ox + ow + eps && y + h <= oy + oh + eps;
const overlap = ([ax, ay, aw, ah]: Rect, [bx, by, bw, bh]: Rect, eps = 1e-6) =>
  ax + eps < bx + bw && bx + eps < ax + aw && ay + eps < by + bh && by + eps < ay + ah;
const vertical = (s: Segment) => close(s[0], s[2]);
const horizontal = (s: Segment) => close(s[1], s[3]);
const sorted = (v: number[]) => [...v].sort((a, b) => a - b);
const gaps = (v: number[]) =>
  sorted(v)
    .slice(1)
    .map((x, i) => x - (sorted(v)[i] ?? 0));

describe('spacings', () => {
  it('grids offer 5 mm, 10 mm and ¼ in; engineering paper 2 mm and 0.2 in', () => {
    expect(spacingsOf('square')).toEqual(['mm5', 'mm10', 'in025']);
    expect(spacingsOf('dot')).toEqual(['mm5', 'mm10', 'in025']);
    expect(spacingsOf('isometric')).toEqual(['mm5', 'mm10', 'in025']);
    expect(spacingsOf('engineering')).toEqual(['mm2', 'in02']);
    expect(spacingsOf('blank')).toEqual([]);
    expect(spacingsOf('sketch')).toEqual([]);
    expect(SPACING_POINTS.mm5).toBeCloseTo(14.1732, 4);
    expect(SPACING_POINTS.mm10).toBeCloseTo(28.3465, 4);
    expect(SPACING_POINTS.in025).toBe(18);
    expect(SPACING_POINTS.in02).toBe(14.4);
    expect(SPACING_POINTS.mm2).toBeCloseTo(5.6693, 4);
  });

  it('a spacing the template does not offer falls back to its first', () => {
    expect(spacingOf({ kind: 'square', spacing: 'mm10' })).toBe('mm10');
    expect(spacingOf({ kind: 'square', spacing: 'mm2' })).toBe('mm5');
    expect(spacingOf({ kind: 'engineering', spacing: 'mm5' })).toBe('mm2');
    expect(spacingOf({ kind: 'engineering' })).toBe('mm2');
    expect(spacingOf({ kind: 'sketch', spacing: 'mm5' })).toBeNull();
  });

  it('every kind is listed once, blank first', () => {
    expect(TEMPLATE_KINDS[0]).toBe('blank');
    expect(new Set(TEMPLATE_KINDS).size).toBe(TEMPLATE_KINDS.length);
  });
});

describe('grid area', () => {
  it('keeps 10 mm from the edge, less on a small page', () => {
    expect(marginOf(...A4)).toBeCloseTo(10 * MM);
    expect(marginOf(100, 200)).toBe(10);
  });

  it('holds whole cells only, centred on the page', () => {
    const a = gridArea(...A4, 10 * MM, 10 * MM);
    // (210 − 20) / 10 = 19 columns; (297 − 20) / 10 = 27.7 → 27 rows.
    expect(a).toMatchObject({ nx: 19, ny: 27 });
    expect(a?.x).toBeCloseTo(10 * MM);
    expect(a?.y).toBeCloseTo((A4[1] - 27 * 10 * MM) / 2);
  });

  it('is null when not one cell fits', () => {
    expect(gridArea(36, 36, 30, 30)).toBeNull();
    expect(gridArea(36, 36, 28.35, 28.35)).toMatchObject({ nx: 1, ny: 1 });
  });
});

describe('square grid', () => {
  for (const spacing of ['mm5', 'mm10', 'in025'] as const)
    it(`${spacing}: lines every step, ending on the grid's edge`, () => {
      const step = SPACING_POINTS[spacing];
      for (const [w, h] of [A4, A3L, LETTER]) {
        const d = templateDrawing({ kind: 'square', spacing }, w, h);
        const area = gridArea(w, h, step, step);
        if (!area) throw new Error('no area');
        const v = d.minor.filter(vertical);
        const hz = d.minor.filter(horizontal);
        expect(v).toHaveLength(area.nx + 1);
        expect(hz).toHaveLength(area.ny + 1);
        expect(d.major).toEqual([]);
        expect(d.dots).toEqual([]);
        for (const g of gaps(v.map((s) => s[0]))) expect(g).toBeCloseTo(step, 6);
        for (const g of gaps(hz.map((s) => s[1]))) expect(g).toBeCloseTo(step, 6);
        // Every line inside the margins, and the grid centred.
        const m = marginOf(w, h);
        for (const [x0, y0, x1, y1] of d.minor)
          for (const [x, y] of [
            [x0, y0],
            [x1, y1],
          ] as const) {
            expect(x).toBeGreaterThanOrEqual(m - 1e-6);
            expect(x).toBeLessThanOrEqual(w - m + 1e-6);
            expect(y).toBeGreaterThanOrEqual(m - 1e-6);
            expect(y).toBeLessThanOrEqual(h - m + 1e-6);
          }
        const xs = v.map((s) => s[0]);
        expect(Math.min(...xs) + Math.max(...xs)).toBeCloseTo(w, 6);
      }
    });
});

describe('dot grid', () => {
  it('one dot on every crossing of the square grid', () => {
    const d = templateDrawing({ kind: 'dot', spacing: 'mm5' }, ...A4);
    const a = gridArea(...A4, 5 * MM, 5 * MM);
    if (!a) throw new Error('no area');
    expect(d.dots).toHaveLength((a.nx + 1) * (a.ny + 1));
    expect(d.minor).toEqual([]);
    const xs = [...new Set(d.dots.map(([x]) => num(x)))].map(Number);
    for (const g of gaps(xs)) expect(g).toBeCloseTo(5 * MM, 2);
  });
});

describe('engineering paper', () => {
  for (const spacing of ['mm2', 'in02'] as const)
    it(`${spacing}: a heavy line every five squares, whole heavy squares only`, () => {
      const step = SPACING_POINTS[spacing];
      const d = templateDrawing({ kind: 'engineering', spacing }, ...LETTER);
      const big = step * MAJOR_EVERY;
      const a = gridArea(...LETTER, big, big);
      if (!a) throw new Error('no area');
      expect(d.major.filter(vertical)).toHaveLength(a.nx + 1);
      expect(d.major.filter(horizontal)).toHaveLength(a.ny + 1);
      expect(d.minor.filter(vertical)).toHaveLength(a.nx * (MAJOR_EVERY - 1));
      expect(d.minor.filter(horizontal)).toHaveLength(a.ny * (MAJOR_EVERY - 1));
      for (const g of gaps(d.major.filter(vertical).map((s) => s[0])))
        expect(g).toBeCloseTo(big, 6);
      const all = [...d.minor, ...d.major].filter(vertical).map((s) => s[0]);
      for (const g of gaps(all)) expect(g).toBeCloseTo(step, 6);
    });

  it('0.2 in squares: heavy lines an inch apart', () => {
    const d = templateDrawing({ kind: 'engineering', spacing: 'in02' }, ...LETTER);
    for (const g of gaps(d.major.filter(vertical).map((s) => s[0]))) expect(g).toBeCloseTo(72, 6);
  });
});

describe('isometric grid', () => {
  for (const spacing of ['mm5', 'mm10', 'in025'] as const)
    it(`${spacing}: vertical lines and lines at ±30°, equilateral triangles`, () => {
      const side = SPACING_POINTS[spacing];
      const dx = (side * Math.sqrt(3)) / 2;
      for (const [w, h] of [A4, A3L]) {
        const d = templateDrawing({ kind: 'isometric', spacing }, w, h);
        const a = gridArea(w, h, dx, side);
        if (!a) throw new Error('no area');
        const box: Rect = [a.x, a.y, a.nx * dx, a.ny * side];
        const v = d.minor.filter(vertical);
        expect(v).toHaveLength(a.nx + 1);
        for (const g of gaps(v.map((s) => s[0]))) expect(g).toBeCloseTo(dx, 6);
        const slanted = d.minor.filter((s) => !vertical(s));
        expect(slanted.length).toBeGreaterThan(0);
        let up = 0;
        let down = 0;
        for (const [x0, y0, x1, y1] of slanted) {
          const angle = (Math.atan2(y1 - y0, x1 - x0) * 180) / Math.PI;
          expect(Math.abs(angle)).toBeCloseTo(30, 6);
          if (angle > 0) up++;
          else down++;
          // Inside the grid area; both ends on its edge.
          for (const [x, y] of [
            [x0, y0],
            [x1, y1],
          ] as const) {
            expect(inside([x, y, 0, 0], box)).toBe(true);
            const onEdge =
              close(x, box[0], 1e-4) ||
              close(x, box[0] + box[2], 1e-4) ||
              close(y, box[1], 1e-4) ||
              close(y, box[1] + box[3], 1e-4);
            expect(onEdge).toBe(true);
          }
        }
        expect(up).toBe(down);
        // Each +30° line meets each vertical line on a lattice point: every
        // `side` up a vertical line, shifted by half a side on odd columns.
        for (const [x0, y0, x1, y1] of slanted.filter((s) => s[3] > s[1])) {
          const t = (y1 - y0) / (x1 - x0);
          for (let i = 0; i <= a.nx; i++) {
            const x = a.x + i * dx;
            if (x < x0 - 1e-6 || x > x1 + 1e-6) continue;
            const y = y0 + (x - x0) * t;
            const k = (y - a.y - (i % 2 ? side / 2 : 0)) / side;
            expect(Math.abs(k - Math.round(k))).toBeLessThan(1e-6);
          }
        }
      }
    });
});

describe('sketch sheet', () => {
  for (const place of ['side', 'bottom'] as const)
    for (const [name, size] of [
      ['A4', A4],
      ['A3 landscape', A3L],
      ['Letter', LETTER],
    ] as const)
      it(`${place} title block on ${name}: every field in its own cell, inside the frame`, () => {
        const [w, h] = size;
        const d = templateDrawing({ kind: 'sketch', titleBlock: place }, w, h);
        const frame = d.frame;
        if (!frame) throw new Error('no frame');
        expect(frame[0]).toBeCloseTo(10 * MM);
        expect(frame[2]).toBeCloseTo(w - 20 * MM);
        expect(d.cells.map((c) => c.field)).toEqual([...TITLE_FIELDS]);
        for (const c of d.cells) {
          expect(inside(c.cell, frame)).toBe(true);
          expect(inside(c.box, c.cell)).toBe(true);
          // The label sits above the field, inside the cell.
          expect(c.label[1]).toBeGreaterThan(c.box[1] + c.box[3]);
          expect(c.label[1]).toBeLessThan(c.cell[1] + c.cell[3]);
          expect(c.box[3]).toBeGreaterThanOrEqual(c.fontSize * 1.4);
        }
        for (const [i, a] of d.cells.entries())
          for (const b of d.cells.slice(i + 1)) expect(overlap(a.cell, b.cell)).toBe(false);
        expect(d.minor).toEqual([]);
        expect(d.dots).toEqual([]);
        if (place === 'bottom') {
          // Along the bottom of the frame, its full width.
          const top = Math.max(...d.cells.map((c) => c.cell[1] + c.cell[3]));
          expect(Math.min(...d.cells.map((c) => c.cell[1]))).toBeCloseTo(frame[1]);
          expect(top - frame[1]).toBeCloseTo(22 * MM);
          expect(Math.max(...d.cells.map((c) => c.cell[0] + c.cell[2]))).toBeCloseTo(
            frame[0] + frame[2],
          );
        } else {
          // Down the right side: one column, its line the frame's full height.
          const xs = new Set(d.cells.map((c) => num(c.cell[0])));
          expect(xs.size).toBe(1);
          const right = d.cells.map((c) => c.cell[0] + c.cell[2]);
          for (const r of right) expect(r).toBeCloseTo(frame[0] + frame[2]);
          expect(
            d.blockLines.some((s) => vertical(s) && close(Math.abs(s[3] - s[1]), frame[3])),
          ).toBe(true);
          const title = d.cells.find((c) => c.field === 'title');
          expect(title?.cell[3]).toBeCloseTo(22 * MM);
        }
      });

  it('needs pages at least 105 mm on each side', () => {
    expect(templateFits({ kind: 'sketch' }, ...A4)).toBe(true);
    expect(templateFits({ kind: 'sketch' }, SKETCH_MIN_SIDE, SKETCH_MIN_SIDE)).toBe(true);
    expect(templateFits({ kind: 'sketch' }, 100 * MM, 300 * MM)).toBe(false);
    expect(templateFits({ kind: 'square' }, 36, 36)).toBe(true);
    const d = templateDrawing({ kind: 'sketch' }, 100 * MM, 300 * MM);
    expect(d.frame).toBeNull();
    expect(d.cells).toEqual([]);
  });

  it('project, drawn by and date are one field for the whole document', () => {
    expect([...SHARED_FIELDS].sort()).toEqual(['date', 'drawnBy', 'project']);
  });
});

describe('content stream', () => {
  it('draws thin and heavy lines, round-capped dots and the frame', () => {
    const eng = drawingOps(templateDrawing({ kind: 'engineering' }, ...A4));
    expect(eng).toMatch(/^q [\d.]+ [\d.]+ [\d.]+ RG 0\.3 w 0 J$/m);
    expect(eng).toMatch(/^q [\d.]+ [\d.]+ [\d.]+ RG 0\.8 w 0 J$/m);
    expect(eng.match(/ l$/gm)?.length).toBe(
      templateDrawing({ kind: 'engineering' }, ...A4).minor.length +
        templateDrawing({ kind: 'engineering' }, ...A4).major.length,
    );
    const dots = drawingOps(templateDrawing({ kind: 'dot', spacing: 'mm10' }, ...A4));
    expect(dots).toContain(' w 1 J');
    expect(dots).toMatch(/^([\d.]+) ([\d.]+) m \1 \2 l$/m);
    const sketch = drawingOps(templateDrawing({ kind: 'sketch', titleBlock: 'bottom' }, ...A4));
    expect(sketch).toMatch(/ re S Q$/m);
    // Balanced q/Q, numbers without exponents.
    for (const ops of [eng, dots, sketch]) {
      expect(ops.match(/\bq\b/g)?.length).toBe(ops.match(/\bQ\b/g)?.length);
      expect(ops).not.toMatch(/e[+-]?\d/);
    }
    expect(drawingOps(templateDrawing({ kind: 'blank' }, ...A4))).toBe('');
  });

  it('numbers have at most three decimals and never "-0"', () => {
    expect(num(1.23456)).toBe('1.235');
    expect(num(-0.0001)).toBe('0');
    expect(num(1e-9)).toBe('0');
    expect(num(14400)).toBe('14400');
  });
});
