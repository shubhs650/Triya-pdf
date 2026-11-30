// Engineering templates for File › New (M15-13, D-87, ADR-036 decision 8).
// Pure geometry, shared by the Work worker (which draws it as vector content)
// and the dialog's previews: square and dot grids, engineering paper, an
// isometric grid and a sketch sheet with a title block of form fields.
//
// Coordinates are PDF user space in points: origin at the bottom left, y up.

export type TemplateKind = 'blank' | 'square' | 'dot' | 'engineering' | 'isometric' | 'sketch';

export const TEMPLATE_KINDS: readonly TemplateKind[] = [
  'blank',
  'square',
  'dot',
  'engineering',
  'isometric',
  'sketch',
];

/** Grid spacings: 5 mm, 10 mm and ¼ in; engineering paper's 2 mm and 0.2 in squares. */
export type GridSpacing = 'mm5' | 'mm10' | 'in025' | 'mm2' | 'in02';

const MM = 72 / 25.4;

export const SPACING_POINTS: Record<GridSpacing, number> = {
  mm5: 5 * MM,
  mm10: 10 * MM,
  in025: 18,
  mm2: 2 * MM,
  in02: 14.4,
};

/** The spacings each template offers, the first being the default. */
export function spacingsOf(kind: TemplateKind): readonly GridSpacing[] {
  switch (kind) {
    case 'square':
    case 'dot':
    case 'isometric':
      return ['mm5', 'mm10', 'in025'];
    case 'engineering':
      return ['mm2', 'in02'];
    case 'blank':
    case 'sketch':
      return [];
  }
}

/** Engineering paper: a heavy line every five squares. */
export const MAJOR_EVERY = 5;

export type TitleBlockPlace = 'side' | 'bottom';

export interface TemplateSpec {
  kind: TemplateKind;
  /** The grid spacing (grids, engineering paper); the template's first when absent or not offered. */
  spacing?: GridSpacing;
  /** The sketch sheet's title block: down the right side or across the bottom. */
  titleBlock?: TitleBlockPlace;
}

/** The spacing actually used: the spec's own when the template offers it, else its default. */
export function spacingOf(spec: TemplateSpec): GridSpacing | null {
  const offered = spacingsOf(spec.kind);
  if (spec.spacing && offered.includes(spec.spacing)) return spec.spacing;
  return offered[0] ?? null;
}

/** A sketch sheet needs room for its frame and title block: both sides at least this long. */
export const SKETCH_MIN_SIDE = 105 * MM;

/** Whether `spec` can be drawn on a `width` × `height` page. */
export function templateFits(spec: TemplateSpec, width: number, height: number): boolean {
  if (spec.kind !== 'sketch') return true;
  return Math.min(width, height) >= SKETCH_MIN_SIDE - 1e-6;
}

// ---------------------------------------------------------------------------
// Drawing

export type Point = readonly [number, number];
export type Segment = readonly [number, number, number, number];
/** x, y (bottom left), width, height. */
export type Rect = readonly [number, number, number, number];

/** The title block's fields, in the order they are laid out and tabbed through. */
export const TITLE_FIELDS = [
  'project',
  'title',
  'drawnBy',
  'date',
  'scale',
  'revision',
  'sheet',
] as const;
export type TitleField = (typeof TITLE_FIELDS)[number];

/**
 * Fields that hold one value for the whole document (one field, a widget on
 * every page); the others are each page's own.
 */
export const SHARED_FIELDS: ReadonlySet<TitleField> = new Set(['project', 'drawnBy', 'date']);

export interface TitleCell {
  field: TitleField;
  /** The cell, inside the title block's lines. */
  cell: Rect;
  /** The label's baseline start. */
  label: Point;
  /** The form field's rectangle. */
  box: Rect;
  /** The field's text size. */
  fontSize: number;
}

export interface TemplateDrawing {
  /** Thin grid lines. */
  minor: Segment[];
  /** Heavy grid lines (engineering paper). */
  major: Segment[];
  /** Dot centres. */
  dots: Point[];
  /** The sketch sheet's frame. */
  frame: Rect | null;
  /** The title block's lines. */
  blockLines: Segment[];
  cells: TitleCell[];
}

const empty = (): TemplateDrawing => ({
  minor: [],
  major: [],
  dots: [],
  frame: null,
  blockLines: [],
  cells: [],
});

/** Grids keep 10 mm from the edge, less on a small page. */
export function marginOf(width: number, height: number): number {
  return Math.min(10 * MM, Math.min(width, height) / 10);
}

/**
 * The area a grid of `stepX` × `stepY` cells covers: as many whole cells as fit
 * inside the margins, centred on the page. Null when not one cell fits.
 */
export function gridArea(
  width: number,
  height: number,
  stepX: number,
  stepY: number,
): { x: number; y: number; nx: number; ny: number } | null {
  const m = marginOf(width, height);
  // The epsilon keeps a page that is a whole number of cells from losing one to float error.
  const nx = Math.floor((width - 2 * m) / stepX + 1e-9);
  const ny = Math.floor((height - 2 * m) / stepY + 1e-9);
  if (nx < 1 || ny < 1) return null;
  return { x: (width - nx * stepX) / 2, y: (height - ny * stepY) / 2, nx, ny };
}

function squareGrid(width: number, height: number, step: number, majorEvery: number) {
  const d = empty();
  // Engineering paper ends on a heavy line: whole major squares only.
  const big = step * majorEvery;
  const area = gridArea(width, height, big, big);
  if (!area) return d;
  const nx = area.nx * majorEvery;
  const ny = area.ny * majorEvery;
  const x1 = area.x + nx * step;
  const y1 = area.y + ny * step;
  for (let i = 0; i <= nx; i++) {
    const x = area.x + i * step;
    (majorEvery > 1 && i % majorEvery === 0 ? d.major : d.minor).push([x, area.y, x, y1]);
  }
  for (let j = 0; j <= ny; j++) {
    const y = area.y + j * step;
    (majorEvery > 1 && j % majorEvery === 0 ? d.major : d.minor).push([area.x, y, x1, y]);
  }
  return d;
}

function dotGrid(width: number, height: number, step: number) {
  const d = empty();
  const area = gridArea(width, height, step, step);
  if (!area) return d;
  for (let j = 0; j <= area.ny; j++)
    for (let i = 0; i <= area.nx; i++) d.dots.push([area.x + i * step, area.y + j * step]);
  return d;
}

const TAN30 = Math.tan(Math.PI / 6);

/**
 * Isometric grid: equilateral triangles of side `side`, with vertical lines
 * and lines at +30° and −30°. Vertical lines are `side`·√3/2 apart; every
 * line ends on the grid's edge.
 */
function isometricGrid(width: number, height: number, side: number) {
  const d = empty();
  const dx = (side * Math.sqrt(3)) / 2;
  const area = gridArea(width, height, dx, side);
  if (!area) return d;
  const { x: x0, y: y0, nx, ny } = area;
  const x1 = x0 + nx * dx;
  const y1 = y0 + ny * side;
  for (let i = 0; i <= nx; i++) {
    const x = x0 + i * dx;
    d.minor.push([x, y0, x, y1]);
  }
  // y = y0 ± (x − x0)·tan30 + k·side, clipped to the area.
  const w = x1 - x0;
  const rise = w * TAN30;
  const eps = 1e-6;
  for (const sign of [1, -1] as const) {
    const kMin = Math.ceil((sign > 0 ? -rise : 0) / side - eps);
    const kMax = Math.floor((sign > 0 ? ny * side : ny * side + rise) / side + eps);
    for (let k = kMin; k <= kMax; k++) {
      const c = y0 + k * side;
      const yAt = (x: number) => c + sign * (x - x0) * TAN30;
      const xAt = (y: number) => x0 + (sign * (y - c)) / TAN30;
      // Enter and leave through the left/right sides or the bottom/top.
      let xa = x0;
      let xb = x1;
      const lo = sign > 0 ? xAt(y0) : xAt(y1);
      const hi = sign > 0 ? xAt(y1) : xAt(y0);
      xa = Math.max(xa, lo);
      xb = Math.min(xb, hi);
      if (xb - xa <= eps) continue;
      d.minor.push([xa, yAt(xa), xb, yAt(xb)]);
    }
  }
  return d;
}

/** The sketch sheet: a frame 10 mm in from the edge, a title block at the side or bottom. */
export const SKETCH_MARGIN = 10 * MM;
/** One row of the title block. */
export const TITLE_ROW = 11 * MM;
/** The side title block's width (less on a narrow page). */
export const TITLE_SIDE_WIDTH = 60 * MM;
const LABEL_SIZE = 6;
const LABEL_INSET = 2;
const FIELD_SIZE = 10;

function cellOf(field: TitleField, cell: Rect): TitleCell {
  const [x, y, w, h] = cell;
  const top = y + h;
  const labelBase = top - LABEL_INSET - LABEL_SIZE * 0.8;
  const boxTop = labelBase - 1.5;
  const tall = h > TITLE_ROW * 1.5;
  return {
    field,
    cell,
    label: [x + LABEL_INSET + 1, labelBase],
    box: [x + LABEL_INSET, y + 1.5, w - 2 * LABEL_INSET, boxTop - y - 1.5],
    fontSize: tall ? 12 : FIELD_SIZE,
  };
}

function sketchSheet(width: number, height: number, place: TitleBlockPlace) {
  const d = empty();
  if (!templateFits({ kind: 'sketch' }, width, height)) return d;
  const m = SKETCH_MARGIN;
  const fx = m;
  const fy = m;
  const fw = width - 2 * m;
  const fh = height - 2 * m;
  d.frame = [fx, fy, fw, fh];
  const r = TITLE_ROW;
  if (place === 'bottom') {
    // Two rows across the bottom: project and title, then the five short fields.
    const top = fy + 2 * r;
    d.blockLines.push([fx, top, fx + fw, top], [fx, fy + r, fx + fw, fy + r]);
    const split = fx + fw * 0.4;
    d.blockLines.push([split, fy + r, split, top]);
    d.cells.push(cellOf('project', [fx, fy + r, split - fx, r]));
    d.cells.push(cellOf('title', [split, fy + r, fx + fw - split, r]));
    const rest: TitleField[] = ['drawnBy', 'date', 'scale', 'revision', 'sheet'];
    const cw = fw / rest.length;
    rest.forEach((f, i) => {
      const x = fx + i * cw;
      if (i > 0) d.blockLines.push([x, fy, x, fy + r]);
      d.cells.push(cellOf(f, [x, fy, cw, r]));
    });
  } else {
    // A column down the right side, the full height of the frame; the fields
    // stacked at its foot (the title two rows tall), the rest left for notes.
    const cw = Math.min(TITLE_SIDE_WIDTH, fw * 0.35);
    const x = fx + fw - cw;
    d.blockLines.push([x, fy, x, fy + fh]);
    const rows: [TitleField, number][] = [
      ['sheet', 1],
      ['revision', 1],
      ['scale', 1],
      ['date', 1],
      ['drawnBy', 1],
      ['title', 2],
      ['project', 1],
    ];
    let y = fy;
    for (const [f, n] of rows) {
      const h = n * r;
      d.cells.push(cellOf(f, [x, y, cw, h]));
      y += h;
      d.blockLines.push([x, y, x + cw, y]);
    }
    // Laid out bottom-up; listed in the fields' own order.
    d.cells.sort((a, b) => TITLE_FIELDS.indexOf(a.field) - TITLE_FIELDS.indexOf(b.field));
  }
  return d;
}

/** What a page of `width` × `height` points shows for `spec`. */
export function templateDrawing(
  spec: TemplateSpec,
  width: number,
  height: number,
): TemplateDrawing {
  const spacing = spacingOf(spec);
  const step = spacing ? SPACING_POINTS[spacing] : 0;
  switch (spec.kind) {
    case 'blank':
      return empty();
    case 'square':
      return squareGrid(width, height, step, 1);
    case 'engineering':
      return squareGrid(width, height, step, MAJOR_EVERY);
    case 'dot':
      return dotGrid(width, height, step);
    case 'isometric':
      return isometricGrid(width, height, step);
    case 'sketch':
      return sketchSheet(width, height, spec.titleBlock ?? 'side');
  }
}

// ---------------------------------------------------------------------------
// Content stream

/** The drawing's look: soft blue-grey grids, a black frame and title block. */
export const TEMPLATE_STYLE = {
  minor: { rgb: [0.68, 0.75, 0.82], width: 0.3 },
  major: { rgb: [0.42, 0.52, 0.62], width: 0.8 },
  dot: { rgb: [0.42, 0.48, 0.55], width: 1.3 },
  frame: { rgb: [0, 0, 0], width: 1 },
  block: { rgb: [0, 0, 0], width: 0.5 },
  label: { grey: 0.35, size: LABEL_SIZE },
} as const;

/** A number for a content stream: at most 3 decimals, no exponent, no "-0". */
export function num(n: number): string {
  const r = Math.round(n * 1000) / 1000;
  return Object.is(r, -0) ? '0' : String(r);
}

const rgb = (c: readonly number[]): string => c.map(num).join(' ');

function strokeSegments(
  out: string[],
  segs: readonly Segment[],
  colour: readonly number[],
  w: number,
) {
  if (!segs.length) return;
  out.push(`q ${rgb(colour)} RG ${num(w)} w 0 J`);
  for (const [x0, y0, x1, y1] of segs) out.push(`${num(x0)} ${num(y0)} m ${num(x1)} ${num(y1)} l`);
  out.push('S Q');
}

/**
 * The drawing's lines and dots as content stream operators (the labels are
 * text, set by the Work worker in a font shipped with the app). Dots are
 * zero-length lines with round caps, which every viewer draws as a filled
 * circle (ISO 32000-1 8.5.3.2).
 */
export function drawingOps(d: TemplateDrawing): string {
  const s = TEMPLATE_STYLE;
  const out: string[] = [];
  strokeSegments(out, d.minor, s.minor.rgb, s.minor.width);
  strokeSegments(out, d.major, s.major.rgb, s.major.width);
  if (d.dots.length) {
    out.push(`q ${rgb(s.dot.rgb)} RG ${num(s.dot.width)} w 1 J`);
    for (const [x, y] of d.dots) out.push(`${num(x)} ${num(y)} m ${num(x)} ${num(y)} l`);
    out.push('S Q');
  }
  if (d.frame) {
    const [x, y, w, h] = d.frame;
    out.push(
      `q ${rgb(s.frame.rgb)} RG ${num(s.frame.width)} w 0 j ${num(x)} ${num(y)} ${num(w)} ${num(h)} re S Q`,
    );
  }
  strokeSegments(out, d.blockLines, s.block.rgb, s.block.width);
  return out.join('\n');
}
