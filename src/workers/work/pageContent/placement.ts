// Where Triya PDF's own page content goes (M15-12, M15-11; ADR-036 Amendment
// 2, spike S36). Pure. A page's displayed space is the page as shown: after
// its /CropBox and /Rotate, points, origin top-left, y down.
import {
  applyAffine,
  invertAffine,
  thenAffine,
  type Affine,
} from '../../../model/compare/material';

export type { Affine };
export type Box = [number, number, number, number];

export interface Placement {
  /** Centre of the placed page on the target page, displayed space (points, y down). */
  cx: number;
  cy: number;
  /** 1 = full size. */
  scale: number;
  /** Degrees, clockwise as displayed. */
  rotation: number;
}

/** The page's user space → its displayed space (y down, origin top-left). */
export function toDisplay(crop: Box, rotate: number): Affine {
  const [x0, y0, x1, y1] = crop;
  switch (((rotate % 360) + 360) % 360) {
    case 90:
      return [0, 1, 1, 0, -y0, -x0];
    case 180:
      return [-1, 0, 0, 1, x1, -y0];
    case 270:
      return [0, -1, -1, 0, y1, x1];
    default:
      return [1, 0, 0, -1, -x0, y1];
  }
}

/** The displayed size of a page. */
export function displayedSize(crop: Box, rotate: number): { w: number; h: number } {
  const w = crop[2] - crop[0];
  const h = crop[3] - crop[1];
  return ((rotate % 180) + 180) % 180 === 90 ? { w: h, h: w } : { w, h };
}

/** Displayed space with y up (origin bottom-left as seen) → the page's user space. */
export function upright(crop: Box, rotate: number): Affine {
  const { h } = displayedSize(crop, rotate);
  return clean(thenAffine([1, 0, 0, -1, 0, h], invertAffine(toDisplay(crop, rotate))));
}

/**
 * The matrix (`cm`) that draws a form of displayed size `src` (its output box
 * [0 0 w h], y up) at `p` on a target page with `crop` and `rotate`.
 */
export function placementMatrix(
  src: { w: number; h: number },
  p: Placement,
  crop: Box,
  rotate: number,
): Affine {
  const rad = (p.rotation * Math.PI) / 180;
  const cos = Math.cos(rad);
  const sin = Math.sin(rad);
  let m: Affine = [1, 0, 0, -1, -src.w / 2, src.h / 2];
  m = thenAffine(m, [p.scale, 0, 0, p.scale, 0, 0]);
  m = thenAffine(m, [cos, sin, -sin, cos, 0, 0]);
  m = thenAffine(m, [1, 0, 0, 1, p.cx, p.cy]);
  return clean(thenAffine(m, invertAffine(toDisplay(crop, rotate))));
}

/** Where a placed form's corners land in the target's displayed space. */
export function placedCorners(
  src: { w: number; h: number },
  p: Placement,
  crop: Box,
  rotate: number,
): [number, number][] {
  const m = thenAffine(placementMatrix(src, p, crop, rotate), toDisplay(crop, rotate));
  return [
    [0, src.h],
    [src.w, src.h],
    [src.w, 0],
    [0, 0],
  ].map(
    ([x = 0, y = 0]) =>
      applyAffine(m, x, y).map((v) => Math.round(v * 1000) / 1000) as [number, number],
  );
}

const clean = (m: Affine): Affine =>
  m.map((v) => (Math.abs(v) < 1e-9 ? 0 : Math.round(v * 1e6) / 1e6)) as Affine;

const fmt = (n: number): string => {
  const r = Math.round(n * 10000) / 10000;
  return Object.is(r, -0) ? '0' : String(r);
};
export const matrixText = (m: Affine): string => m.map(fmt).join(' ');
