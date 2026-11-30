// Spike S36 (M15-02, D-82): where an imported page goes. Pure.
//
// PDFium's form of a page (FPDF_NewXObjectFromPage) draws the page as it is
// displayed: its /BBox is the source's crop box in the source's user space and
// its /Matrix turns that into a box [0 0 W H] (W × H the displayed size, y up),
// so a source with /Rotate or an offset /CropBox needs nothing more here.
//
// A placement is given in the target page's displayed space (points, y down,
// origin at the top-left of the visible page, after /Rotate): the centre of
// the imported page, its scale and a turn clockwise as seen. That is what the
// on-page preview drags and the dialog's numbers show; the matrix written into
// the page follows from it and from the target page's /CropBox and /Rotate.
import {
  applyAffine,
  invertAffine,
  thenAffine,
  type Affine,
} from '../../src/model/compare/material.ts';

export type { Affine };
export type Box = [number, number, number, number];

export interface Placement {
  /** Centre of the imported page on the target page, displayed space (points, y down). */
  cx: number;
  cy: number;
  /** 1 = full size. */
  scale: number;
  /** Degrees, clockwise as displayed. */
  rotation: number;
}

/** The target page's user space → its displayed space (y down, origin top-left). */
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
  // Form output (y up) → the source as displayed (y down), centred on the origin.
  let m: Affine = [1, 0, 0, -1, -src.w / 2, src.h / 2];
  m = thenAffine(m, [p.scale, 0, 0, p.scale, 0, 0]);
  // Clockwise as seen: in a y-down space that is the usual rotation matrix.
  m = thenAffine(m, [cos, sin, -sin, cos, 0, 0]);
  m = thenAffine(m, [1, 0, 0, 1, p.cx, p.cy]);
  return clean(thenAffine(m, invertAffine(toDisplay(crop, rotate))));
}

/** Centred on the target page at a scale that fits it whole (the dialog's default). */
export function fitCentre(
  src: { w: number; h: number },
  crop: Box,
  rotate: number,
  rotation = 0,
): Placement {
  const t = displayedSize(crop, rotate);
  const turned = ((rotation % 180) + 180) % 180 === 90;
  const sw = turned ? src.h : src.w;
  const sh = turned ? src.w : src.h;
  return { cx: t.w / 2, cy: t.h / 2, scale: Math.min(t.w / sw, t.h / sh), rotation };
}

/** Where the corners of the placed form land in the target's displayed space (for the preview). */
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
