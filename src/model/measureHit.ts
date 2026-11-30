// Where a click selects a measurement (bug fix after M14, D-74, D-78): what the
// sheet shows of it, not only the points the annotation plugin hit-tests. The
// plugin gives a Line, Polyline or Polygon a hit stroke along its points, and a
// Stamp none at all once its image is hidden (M14-05, M14-07), so a click on an
// Angle, Radius, Diameter or Count, on a caption, on a Length's dimension line
// set beside its points, or inside a filled Area never selected it. These are
// the shapes that take the click, in EmbedPDF page points (y down), as the
// Render worker draws them (measureAppearance.ts). Pure.
import { dimensionGeometry, leaderOf } from './dimension';
import { DEFAULT_COUNT_SIZE, countSymbol } from './measureCount';
import { arcSamples, curveDrawing, isCurveTool } from './measureCurve';
import { corners, type Pt } from './measureGeometry';
import {
  captionPlace,
  captionSize,
  estimateWidth,
  isAreaTool,
  metaOf,
  mirror,
  mirroredHoles,
} from './measureMarkup';
import { measurePoints, type MeasureShape } from './measurement';

export interface MeasureHit {
  /** Open or closed lines whose stroke takes a click. */
  strokes: Pt[][];
  /** Shapes whose inside takes a click: each one or more outlines, even-odd (an Area's cutouts stay out). */
  fills: Pt[][][];
  /** Circles whose inside takes a click (a Count's circle). */
  circles: { c: Pt; r: number }[];
}

const closed = (pts: readonly Pt[]): Pt[] => {
  const first = pts[0];
  return first ? [...pts, first] : [];
};

/**
 * What takes a click on a measurement: null for anything that is not one (the
 * plugin's own hit area is enough there). `a` is the annotation object, with
 * its file data already added for a measurement read from a file.
 */
export function measureHit(a: MeasureShape & { contents?: string | undefined }): MeasureHit | null {
  const meta = metaOf(a);
  if (!meta) return null;
  const pts = measurePoints(a);
  const first = pts[0];
  if (!first) return null;
  const out: MeasureHit = { strokes: [], fills: [], circles: [] };
  const leader = leaderOf(a);
  if (meta.tool === 'length') {
    const g = dimensionGeometry(first, pts[1] ?? first, leader, true);
    out.strokes.push([g.start, g.end], g.leaders[0], g.leaders[1]);
  } else if (isCurveTool(meta.tool)) {
    const d = curveDrawing(meta.tool, pts, meta.shape ? { shape: meta.shape } : {});
    if (d) {
      out.strokes.push(...d.lines.map(([p, q]) => [p, q]));
      out.strokes.push(...d.arcs.map(arcSamples));
    } else {
      out.strokes.push(pts);
    }
  } else if (meta.tool === 'count') {
    const sym = countSymbol(meta.sym ?? 'circle', first, meta.size ?? DEFAULT_COUNT_SIZE, -1);
    if (sym.circle) out.circles.push(sym.circle);
    out.fills.push(...sym.closed.map((c) => [c]));
    out.strokes.push(...sym.closed.map(closed), ...sym.open);
  } else if (isAreaTool(meta.tool)) {
    const holes = meta.holes ?? [];
    out.strokes.push(closed(pts), ...holes.map(closed));
    // A see-through fill is part of what is drawn: a click inside it selects
    // (a filled comment does the same). Without a fill, the outline only.
    if (meta.fill && pts.length > 2) out.fills.push([pts, ...holes]);
  } else {
    out.strokes.push(pts);
  }
  // The caption (a Count's number unless it is hidden, Q11).
  const text = meta.tool === 'count' && meta.hideN ? '' : (a.contents ?? '');
  if (text.trim()) {
    const lines = text.split('\n');
    const { width, height } = captionSize(
      Math.max(...lines.map((l) => estimateWidth(l))),
      lines.length,
    );
    const box = captionPlace(meta, pts.map(mirror), leader, width, height, mirroredHoles(meta));
    out.fills.push([corners(box).map(mirror)]);
  }
  return out;
}
