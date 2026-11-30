import { describe, expect, it } from 'vitest';
import {
  EDGE_MARGIN,
  bringBackMoves,
  groupsOf,
  isOffPage,
  type Box,
  type Item,
} from '../../src/model/offPage';

const A3 = { width: 1190.55, height: 841.89 };
const box = (x: number, y: number, w: number, h: number): Box => ({ x, y, w, h });
const moved = (r: Box, m: { dx: number; dy: number }): Box => ({
  ...r,
  x: r.x + m.dx,
  y: r.y + m.dy,
});
const inside = (r: Box, p: typeof A3) =>
  r.x >= 0 && r.y >= 0 && r.x + r.w <= p.width && r.y + r.h <= p.height;

describe('off-page markups (M15-08, D-85, Q27)', () => {
  it('a markup wholly off any side is outside the page', () => {
    expect(isOffPage(box(1200, 100, 50, 20), A3)).toBe(true); // right
    expect(isOffPage(box(-60, 100, 50, 20), A3)).toBe(true); // left
    expect(isOffPage(box(100, -40, 20, 20), A3)).toBe(true); // above
    expect(isOffPage(box(100, 900, 20, 20), A3)).toBe(true); // below
  });

  it('one that crosses an edge, or lies on the page, is not', () => {
    expect(isOffPage(box(1160, 100, 60, 40), A3)).toBe(false);
    expect(isOffPage(box(-10, -10, 20, 20), A3)).toBe(false);
    expect(isOffPage(box(100, 100, 20, 20), A3)).toBe(false);
  });

  it('one that only touches an edge from outside is off the page', () => {
    expect(isOffPage(box(A3.width, 100, 20, 20), A3)).toBe(true);
    expect(isOffPage(box(100, -20, 20, 20), A3)).toBe(true);
  });

  it('nearby markups make one group, distant ones their own', () => {
    const items: Item[] = [
      { id: 'a', rect: box(1300, 100, 50, 20) },
      { id: 'b', rect: box(1300, 140, 50, 20) }, // 20 pt below a
      { id: 'c', rect: box(100, 1000, 20, 20) }, // far below the page
      { id: 'd', rect: box(1360, 175, 30, 10) }, // near b, not a
    ];
    const groups = groupsOf(items).map((g) => g.map((i) => i.id));
    expect(groups).toEqual([['a', 'b', 'd'], ['c']]);
  });
});

describe('bringing off-page markups back (M15-08)', () => {
  it('moves a markup right of the page just inside, with the margin', () => {
    const r = box(1303.9, 224, 198.4, 51);
    const [m] = bringBackMoves([{ id: 't', rect: r }], A3);
    expect(m).toBeDefined();
    if (!m) return;
    const to = moved(r, m);
    expect(to.x + to.w).toBeCloseTo(A3.width - EDGE_MARGIN);
    expect(m.dy).toBe(0);
    expect(inside(to, A3)).toBe(true);
  });

  it('moves a markup below the page up, and one above it down', () => {
    const below = box(170, 900, 20, 20);
    const above = box(500, -113, 20, 20);
    const moves = bringBackMoves(
      [
        { id: 'below', rect: below },
        { id: 'above', rect: above },
      ],
      A3,
    );
    const by = new Map(moves.map((m) => [m.id, m]));
    const b = by.get('below');
    const a = by.get('above');
    expect(b && moved(below, b).y + below.h).toBeCloseTo(A3.height - EDGE_MARGIN);
    expect(b?.dx).toBe(0);
    expect(a && moved(above, a).y).toBeCloseTo(EDGE_MARGIN);
  });

  it('keeps the spacing inside a group', () => {
    const a = box(1300, 100, 50, 20);
    const b = box(1320, 140, 50, 20);
    const moves = bringBackMoves(
      [
        { id: 'a', rect: a },
        { id: 'b', rect: b },
      ],
      A3,
    );
    expect(moves).toHaveLength(2);
    const [ma, mb] = moves;
    expect(ma?.dx).toBe(mb?.dx);
    expect(ma?.dy).toBe(mb?.dy);
    if (ma && mb) {
      expect(inside(moved(a, ma), A3)).toBe(true);
      expect(inside(moved(b, mb), A3)).toBe(true);
    }
  });

  it('leaves markups on the page and across an edge where they are', () => {
    const moves = bringBackMoves(
      [
        { id: 'on', rect: box(100, 100, 20, 20) },
        { id: 'edge', rect: box(1160, 100, 60, 40) },
        { id: 'off', rect: box(1250, 100, 20, 20) },
      ],
      A3,
    );
    expect(moves.map((m) => m.id)).toEqual(['off']);
  });

  it('centres a group bigger than the page on that axis', () => {
    // A box wider than the page that crosses it is on the page.
    expect(isOffPage(box(-2000, 100, 3000, 20), A3)).toBe(false);
    const wide = box(1300, 100, 2000, 20);
    const [m] = bringBackMoves([{ id: 'w', rect: wide }], A3);
    expect(m && wide.x + m.dx).toBeCloseTo((A3.width - 2000) / 2);
    expect(m?.dy).toBe(0);
  });

  it('a corner case: off both right and bottom moves on both axes', () => {
    const r = box(1300, 900, 40, 40);
    const [m] = bringBackMoves([{ id: 'c', rect: r }], A3);
    expect(m && inside(moved(r, m), A3)).toBe(true);
    expect(m?.dx).toBeLessThan(0);
    expect(m?.dy).toBeLessThan(0);
  });

  it('nothing off the page: no moves', () => {
    expect(bringBackMoves([{ id: 'x', rect: box(1, 1, 5, 5) }], A3)).toEqual([]);
  });
});
