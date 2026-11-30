// What takes the click that selects a measurement (model/measureHit.ts): the
// lines, arcs, symbol, see-through fill and caption the sheet shows, in
// EmbedPDF page points (y down). Test first for the pure geometry.
import { describe, expect, it } from 'vitest';
import type { Pt } from '../../src/model/measureGeometry';
import { measureHit, type MeasureHit } from '../../src/model/measureHit';

const LINE = 4;
const POLYGON = 7;
const POLYLINE = 8;
const STAMP = 13;
const P = (x: number, y: number): Pt => ({ x, y });

/** The hit shapes of a measurement (fails the test when there are none). */
function hitOf(a: Parameters<typeof measureHit>[0]): MeasureHit {
  const hit = measureHit(a);
  if (!hit) throw new Error('no hit shapes');
  return hit;
}

/** Item `i` of a list (fails the test when it is missing). */
function nth<T>(xs: readonly T[] | undefined, i: number): T {
  const v = xs?.[i];
  if (v === undefined) throw new Error(`no item ${String(i)}`);
  return v;
}

/** A fill's first outline. */
const outline = (hit: MeasureHit, i: number): Pt[] => nth(nth(hit.fills, i), 0);

/** Whether `p` is inside the bounds of `box`. */
const inBox = (box: readonly Pt[], p: Pt): boolean => {
  const xs = box.map((q) => q.x);
  const ys = box.map((q) => q.y);
  return (
    p.x >= Math.min(...xs) &&
    p.x <= Math.max(...xs) &&
    p.y >= Math.min(...ys) &&
    p.y <= Math.max(...ys)
  );
};

describe('measureHit', () => {
  it('is null for anything that is not a measurement (the plugin hit-tests it)', () => {
    expect(measureHit({ type: LINE, linePoints: { start: P(0, 0), end: P(10, 0) } })).toBeNull();
    expect(measureHit({ type: STAMP, measure: { tool: 'nope' } })).toBeNull();
    expect(measureHit({ type: STAMP, measure: { tool: 'angle' } })).toBeNull();
  });

  it('a Length: its line and its caption above it', () => {
    const hit = hitOf({
      type: LINE,
      linePoints: { start: P(100, 100), end: P(200, 100) },
      measure: { tool: 'length' },
      contents: '4.93 m',
    });
    expect(nth(hit.strokes, 0)).toEqual([P(100, 100), P(200, 100)]);
    expect(hit.fills).toHaveLength(1);
    const box = outline(hit, 0);
    expect(box).toHaveLength(4);
    // Above the line on the page (smaller y), over its middle.
    expect(inBox(box, P(150, 95))).toBe(true);
    expect(Math.max(...box.map((q) => q.y))).toBeLessThanOrEqual(100.5);
  });

  it('a Length set beside its points: the dimension line and both leader lines', () => {
    const hit = hitOf({
      type: LINE,
      linePoints: { start: P(100, 100), end: P(200, 100) },
      leader: { ll: 30, lle: 3, llo: 0 },
      measure: { tool: 'length' },
    });
    const dim = nth(hit.strokes, 0);
    // The dimension line, level, 30 pt off the points (the side is dimensionGeometry's).
    expect(Math.abs(nth(dim, 0).y - 100)).toBeCloseTo(30, 6);
    expect(nth(dim, 0).y).toBeCloseTo(nth(dim, 1).y, 6);
    expect(nth(nth(hit.strokes, 1), 0)).toEqual(P(100, 100));
    expect(nth(nth(hit.strokes, 2), 0)).toEqual(P(200, 100));
    // No caption without a value.
    expect(hit.fills).toEqual([]);
  });

  it('a Polylength or Perimeter: its vertices', () => {
    const pts = [P(0, 0), P(50, 0), P(50, 50)];
    expect(
      hitOf({ type: POLYLINE, vertices: pts, measure: { tool: 'polylength' } }).strokes,
    ).toEqual([pts]);
  });

  it('an Area: its outline and cutouts; the inside only when it is filled', () => {
    const pts = [P(0, 0), P(100, 0), P(100, 100), P(0, 100)];
    const hole = [P(40, 40), P(60, 40), P(60, 60)];
    const open = hitOf({ type: POLYGON, vertices: pts, measure: { tool: 'area', holes: [hole] } });
    expect(open.strokes).toEqual([
      [...pts, P(0, 0)],
      [...hole, P(40, 40)],
    ]);
    expect(open.fills).toEqual([]);
    const filled = hitOf({
      type: POLYGON,
      vertices: pts,
      measure: { tool: 'area', fill: '#FF0000', holes: [hole] },
      contents: '18.60 m²',
    });
    // The fill with its cutout (even-odd), then the caption on its own.
    expect(nth(filled.fills, 0)).toEqual([pts, hole]);
    expect(filled.fills).toHaveLength(2);
  });

  it('an Angle: both arms and its arc', () => {
    const hit = hitOf({
      type: STAMP,
      measure: { tool: 'angle', pts: [P(100, 0), P(0, 0), P(0, 100)] },
    });
    expect(hit.strokes.slice(0, 2)).toEqual([
      [P(100, 0), P(0, 0)],
      [P(0, 0), P(0, 100)],
    ]);
    const arc = nth(hit.strokes, 2);
    expect(arc.length).toBeGreaterThan(2);
    // On a circle round the corner.
    const r = Math.hypot(nth(arc, 0).x, nth(arc, 0).y);
    for (const p of arc) expect(Math.hypot(p.x, p.y)).toBeCloseTo(r, 6);
  });

  it('a Radius: its line and the circle', () => {
    const hit = hitOf({
      type: STAMP,
      measure: { tool: 'radius', pts: [P(100, 100), P(150, 100)] },
    });
    expect(hit.strokes.some((s) => s.length === 2 && s[0]?.x === 100 && s[0].y === 100)).toBe(true);
    const ring = hit.strokes.find((s) => s.length > 2) ?? [];
    expect(ring.length).toBeGreaterThan(2);
    for (const p of ring) expect(Math.hypot(p.x - 100, p.y - 100)).toBeCloseTo(50, 6);
  });

  it('a Count: its symbol, and its number unless the number is hidden', () => {
    const circle = hitOf({
      type: STAMP,
      measure: { tool: 'count', pts: [P(50, 50)], sym: 'circle', size: 12, n: 1, group: 'Door' },
      contents: 'Door 1',
    });
    expect(circle.circles).toEqual([{ c: P(50, 50), r: 6 }]);
    expect(circle.fills).toHaveLength(1);
    // The number to the right of the symbol.
    expect(Math.min(...outline(circle, 0).map((q) => q.x))).toBeGreaterThan(50);
    const square = hitOf({
      type: STAMP,
      measure: { tool: 'count', pts: [P(50, 50)], sym: 'square', size: 12, hideN: true },
      contents: 'Door 1',
    });
    expect(square.circles).toEqual([]);
    expect(square.fills).toHaveLength(1);
    expect(inBox(outline(square, 0), P(50, 50))).toBe(true);
  });

  it("an Area's caption: in the middle of the shape", () => {
    const hit = hitOf({
      type: POLYGON,
      vertices: [P(0, 0), P(100, 0), P(100, 100), P(0, 100)],
      measure: { tool: 'area' },
      contents: '1 m²',
    });
    const box = outline(hit, 0);
    expect(box).toHaveLength(4);
    expect(inBox(box, P(50, 50))).toBe(true);
  });
});
