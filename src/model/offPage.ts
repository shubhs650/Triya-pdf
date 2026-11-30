// Markups outside the page (M15-08, D-85, ADR-036, Q27): which markups lie
// wholly off their page, and the moves that bring them back. Pure geometry in
// page points with a top-left origin, as the annotation plugin gives rects.
//
// "Outside the page" means no part of the markup is on the page: it cannot be
// seen or clicked there. A markup that only crosses an edge is still on the
// page and is left alone. Nothing moves on its own: the Comments pane shows the
// count and the page menu's Bring off-page markups back moves them.
//
// Bringing back keeps spacing: markups that lie near each other off the page
// (their boxes within GROUP_GAP points) move together as one group, by the
// smallest shift that puts the group's box inside the page with a margin. A
// group larger than the page is centred on it on that axis.

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Size {
  width: number;
  height: number;
}

/** Points between off-page markups that still make one group. */
export const GROUP_GAP = 36;
/** Points kept between a brought-back group and the page edge (less on a tiny page). */
export const EDGE_MARGIN = 18;

/** True when no part of `r` is on the page (a box that only touches an edge is off it). */
export function isOffPage(r: Box, page: Size): boolean {
  return r.x + r.w <= 0 || r.y + r.h <= 0 || r.x >= page.width || r.y >= page.height;
}

export interface Item {
  id: string;
  rect: Box;
}

export interface Move {
  id: string;
  dx: number;
  dy: number;
}

function near(a: Box, b: Box, gap: number): boolean {
  return (
    a.x - gap <= b.x + b.w &&
    b.x - gap <= a.x + a.w &&
    a.y - gap <= b.y + b.h &&
    b.y - gap <= a.y + a.h
  );
}

function boundsOf(boxes: readonly Box[]): Box {
  const x0 = Math.min(...boxes.map((b) => b.x));
  const y0 = Math.min(...boxes.map((b) => b.y));
  const x1 = Math.max(...boxes.map((b) => b.x + b.w));
  const y1 = Math.max(...boxes.map((b) => b.y + b.h));
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 };
}

/** The off-page items grouped by nearness (each group in input order; groups by first item). */
export function groupsOf(items: readonly Item[], gap = GROUP_GAP): Item[][] {
  const parent = items.map((_, i) => i);
  const find = (i: number): number => {
    let r = i;
    while (parent[r] !== r) r = parent[r] ?? r;
    return r;
  };
  for (let i = 0; i < items.length; i++)
    for (let j = i + 1; j < items.length; j++) {
      const a = items[i];
      const b = items[j];
      if (a && b && near(a.rect, b.rect, gap)) {
        const ri = find(i);
        const rj = find(j);
        if (ri !== rj) parent[Math.max(ri, rj)] = Math.min(ri, rj);
      }
    }
  const groups = new Map<number, Item[]>();
  items.forEach((it, i) => {
    const r = find(i);
    const g = groups.get(r);
    if (g) g.push(it);
    else groups.set(r, [it]);
  });
  return [...groups.values()];
}

/** The shift along one axis that puts [start, start + size] inside [0, extent] with a margin. */
function shift(start: number, size: number, extent: number, margin: number): number {
  if (size + 2 * margin > extent) return (extent - size) / 2 - start;
  const lo = margin;
  const hi = extent - margin - size;
  const to = Math.min(hi, Math.max(lo, start));
  return to - start;
}

/**
 * The moves that bring a page's off-page markups back (items that are on the
 * page are ignored). Each group of nearby markups moves by one shift, so their
 * spacing is kept.
 */
export function bringBackMoves(items: readonly Item[], page: Size): Move[] {
  const off = items.filter((it) => isOffPage(it.rect, page));
  const margin = Math.min(EDGE_MARGIN, page.width / 20, page.height / 20);
  const moves: Move[] = [];
  for (const group of groupsOf(off)) {
    const b = boundsOf(group.map((g) => g.rect));
    const dx = shift(b.x, b.w, page.width, margin);
    const dy = shift(b.y, b.h, page.height, margin);
    for (const g of group) moves.push({ id: g.id, dx, dy });
  }
  return moves;
}
