// The custom icons of the M15 commands (ADR-010 decision 3, rule 15): drawn here
// in Fluent's Regular line style on the 20-unit grid, with a Filled variant for
// the toggle's pressed state. Fluent has no mouse glyph. Nothing is copied or
// traced from another product's artwork.
import { bar, poly, type Pt } from './draw';
import type { Design } from './m3';

/** A mouse's body: a capsule `r` wide each side of x = 10, from y = 2.5 to 17.5 at r = 5. */
function capsule(r: number): Pt[] {
  const pts: Pt[] = [];
  const top = 2.5 + 5;
  const bottom = 17.5 - 5;
  const n = 12;
  for (let i = 0; i <= n; i++) {
    const t = Math.PI + (Math.PI * i) / n;
    pts.push([10 + r * Math.cos(t), top + r * Math.sin(t)]);
  }
  for (let i = 0; i <= n; i++) {
    const t = (Math.PI * i) / n;
    pts.push([10 + r * Math.cos(t), bottom + r * Math.sin(t)]);
  }
  return pts;
}

export const MOUSE: Design = {
  // A mouse seen from above: the body, the line under the buttons and the wheel.
  // Filled (pressed): the CAD mouse preset is on (status bar, Home › Tools).
  regular: (k) => [
    poly(capsule(5), k) + ' ' + poly(capsule(4), k, true),
    bar([5.5, 9], [14.5, 9], k),
    bar([10, 5], [10, 6.5], k, 1.5),
  ],
  filled: (k) => [poly(capsule(5), k) + ' ' + poly(box8(), k, true) + ' ' + poly(wheel(), k, true)],
};

/** The gap under the buttons, inside the filled body. */
const box8 = (): Pt[] => [
  [6, 8.5],
  [14, 8.5],
  [14, 9.5],
  [6, 9.5],
];

/** The wheel, as a slot in the filled body. */
const wheel = (): Pt[] => [
  [9.25, 4.25],
  [10.75, 4.25],
  [10.75, 7.25],
  [9.25, 7.25],
];

export const M15_DESIGNS: Record<string, { design: Design; large?: true }> = {
  'view.cadMouse': { design: MOUSE },
};
