// The page corpus (M15-02, spike S36, D-82, D-86; rule 13: self-made only).
// Targets and sources for Import as layer, Page Marks and Sheet names, each
// with a manifest entry saying what it holds and what a test should find.
//
// Files (`Synthetic PDF Corpus/pages/`):
//   01 a six-sheet A3 drawing set (general notes, three plans, electrical,
//      a detail): no page labels, no layers; the main target
//   02 an overlay source with its own layers (Grid, Columns, Notes off by
//      default, Setting-out nested under Columns) on page 1, and the same
//      drawing on a turned page (/Rotate 90) on page 2
//   03 an A4 letterhead: vector logo, an image logo and a company block; a
//      source to place behind a page
//   04 placement edge cases: a turned target page (/Rotate 90) and a page
//      whose /CropBox is offset inside a larger /MediaBox
//   05 page labels already in the file: a free name, roman, decimal, a prefix
//      with a start, and a second free name
//   06 a target that already has layers (so new groups join /OCProperties)
//   07 the six-sheet set with sheet names already written as Triya PDF writes
//      them (M15-10): /PageLabels and the titles in the catalog's Triya data
//   08 three "scanned" sheets: image only, no text (Read from Title Block
//      offers OCR in the box)
//   09 a set of mixed sheet sizes (A3, A1, A2, A3), each title block in the
//      bottom-right corner: a box drawn on one sheet is found on all of them
//   10 page labels the hard way: an indirect /PageLabels with /Kids, a
//      Unicode prefix, letters, and a first range that does not start at 0
//   and, made at test time only (not committed), a 500-page set (`bigSet`).

import { Canvas } from '../comparison-corpus/canvas.ts';
import { Doc, MM, num, pdfString, type PageSpec } from '../comparison-corpus/pdf.ts';
import {
  frame,
  SHEETS,
  TB_W,
  titleBlock,
  type Sheet,
  type TitleBlock,
} from '../comparison-corpus/sheet.ts';
import { renderGray } from '../scanned.ts';
import { PdfString, serialize } from '../../../src/model/pdf/objects.ts';
import {
  numberTree,
  pieceInfoWith,
  rangesFor,
  storedValue,
} from '../../../src/model/sheetNames.ts';

export interface PageInfo {
  /** 1-based page number. */
  page: number;
  /** Media box in points [x0 y0 x1 y1]. */
  mediaBox: [number, number, number, number];
  cropBox?: [number, number, number, number];
  rotate: number;
  /** The drawing number in the title block (what a sheet table would read), if any. */
  drawingNo?: string;
  title?: string;
  /** The page label the file defines (05, 07, 10). */
  label?: string;
  /** The sheet title Triya data holds (07). */
  sheetTitle?: string;
  /**
   * Where a person draws Read from Title Block's boxes (M15-10): round the
   * drawing number's value and round the two title lines, in the viewer's
   * page space (points from the top-left corner, before /Rotate).
   */
  numberBox?: Box;
  titleBox?: Box;
  /** The page is an image only: no text (08). */
  scanned?: boolean;
}

/** A box in the viewer's page space (points from the page's top-left corner). */
export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * The title block's number and title boxes on a sheet (comparison-corpus
 * `titleBlock`: bottom right, 10 mm from the bottom and right borders; the
 * number's value at 3 mm above the cell's foot, 4 mm high; the title's two
 * lines at 36 and 41.5 mm). The boxes leave the cells' small captions out.
 */
export function titleBoxes(s: Sheet): { numberBox: Box; titleBox: Box } {
  const x = s.w - 10 - TB_W;
  const top = (mm: number) => r3((s.h - mm) * MM);
  return {
    numberBox: { x: r3((x + 1) * MM), y: top(19.5), width: r3(108 * MM), height: r3(8.5 * MM) },
    titleBox: { x: r3((x + 1) * MM), y: top(55.5), width: r3(108 * MM), height: r3(10.5 * MM) },
  };
}

export interface LayerInfo {
  name: string;
  /** Shown in the file's default configuration. */
  on: boolean;
  /** The name of the layer it is nested under in /Order, if any. */
  parent?: string;
  /** What it draws, for a test that switches it. */
  draws: string;
}

export interface PageFile {
  file: string;
  title: string;
  purpose: string;
  pages: PageInfo[];
  layers: LayerInfo[];
  bytes: Uint8Array;
}

const INFO = (title: string) => ({
  title,
  author: 'Triya PDF corpus generator',
  subject: 'Page corpus (M15-02), self-made',
  creationDate: 'D:20261130000000Z',
  modDate: 'D:20261130000000Z',
});

const r3 = (n: number): number => Math.round(n * 1000) / 1000;

const ISSUE = {
  rev: 'B',
  date: '2026-11-30',
  status: 'FOR REVIEW',
  drawn: 'TPDF',
  checked: 'TPDF',
  approved: '-',
  revisions: [
    { rev: 'A', date: '2026-11-20', desc: 'FIRST ISSUE', by: 'TP', chk: 'TP' },
    { rev: 'B', date: '2026-11-30', desc: 'PAGE CORPUS (SELF-MADE)', by: 'TP', chk: 'TP' },
  ],
};

function tb(title: [string, string], no: string, sheet: string, scale = '1:100'): TitleBlock {
  return { project: 'TRIYA PDF PAGE CORPUS', title, drawingNo: no, scale, sheet, ...ISSUE };
}

/** Deterministic pseudo-random numbers (LCG). */
function rng(seed: number): () => number {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 2 ** 32;
  };
}

/** A plan: a column grid, walls of rooms and some pipe runs, varied by `seed`. */
function planDrawing(c: Canvas, x0: number, y0: number, w: number, h: number, seed: number): void {
  const rand = rng(seed);
  const cols = 6;
  const rows = 4;
  const gx = w / cols;
  const gy = h / rows;
  // Grid lines, dash-dot, with bubbles.
  c.save().stroke(0.45).width(0.18).dash([6, 1.5, 1, 1.5]);
  for (let i = 0; i <= cols; i++) c.line(x0 + i * gx, y0 - 6, x0 + i * gx, y0 + h + 6);
  for (let j = 0; j <= rows; j++) c.line(x0 - 6, y0 + j * gy, x0 + w + 6, y0 + j * gy);
  c.strokePath().solid();
  for (let i = 0; i <= cols; i++) {
    c.circle(x0 + i * gx, y0 + h + 10, 3.5).strokePath();
    c.fillGray(0.2).text('F1', 2.5, x0 + i * gx, y0 + h + 8.75, String(i + 1), 'center');
  }
  for (let j = 0; j <= rows; j++) {
    c.circle(x0 - 10, y0 + j * gy, 3.5).strokePath();
    c.text('F1', 2.5, x0 - 10, y0 + j * gy - 1.25, String.fromCharCode(65 + j), 'center');
  }
  c.restore();
  // Rooms: rectangles on the grid.
  c.save().stroke(0).width(0.5);
  for (let k = 0; k < 6; k++) {
    const i = Math.floor(rand() * (cols - 1));
    const j = Math.floor(rand() * (rows - 1));
    const sw = 1 + Math.floor(rand() * 2);
    const sh = 1 + Math.floor(rand() * 2);
    c.rect(x0 + i * gx + 1, y0 + j * gy + 1, sw * gx - 2, sh * gy - 2);
  }
  c.strokePath().restore();
  // Pipe runs in blue.
  c.save().strokeRgb(0.1, 0.3, 0.75).width(0.6);
  for (let k = 0; k < 3; k++) {
    const pts: [number, number][] = [];
    let x = x0 + rand() * w * 0.3;
    let y = y0 + rand() * h;
    pts.push([x, y]);
    for (let s = 0; s < 4; s++) {
      if (s % 2 === 0) x = Math.min(x0 + w, x + rand() * w * 0.35);
      else y = Math.max(y0, Math.min(y0 + h, y + (rand() - 0.5) * h * 0.6));
      pts.push([x, y]);
    }
    c.polyline(pts).strokePath();
  }
  c.restore();
}

/** Notes text, as a general-notes sheet has. */
function notes(c: Canvas, x: number, y: number, lines: string[]): void {
  c.save().fillGray(0);
  c.text('F2', 4, x, y, 'GENERAL NOTES');
  lines.forEach((l, i) => c.text('F1', 2.5, x, y - 9 - i * 5, `${String(i + 1)}. ${l}`));
  c.restore();
}

const SET: { no: string; title: [string, string]; kind: 'notes' | 'plan' | 'detail' }[] = [
  { no: 'G-001', title: ['GENERAL NOTES', 'AND DRAWING LIST'], kind: 'notes' },
  { no: 'P-101', title: ['GROUND FLOOR', 'PIPING PLAN'], kind: 'plan' },
  { no: 'P-102', title: ['FIRST FLOOR', 'PIPING PLAN'], kind: 'plan' },
  { no: 'P-103', title: ['ROOF', 'PIPING PLAN'], kind: 'plan' },
  { no: 'E-201', title: ['GROUND FLOOR', 'LIGHTING LAYOUT'], kind: 'plan' },
  { no: 'D-301', title: ['TYPICAL', 'SUPPORT DETAILS'], kind: 'detail' },
];

/** One A3 sheet of the set (paper mm drawn into `c`). */
function setSheet(
  c: Canvas,
  s: Sheet,
  i: number,
  total: number,
  no: string,
  title: [string, string],
  kind: string,
): void {
  const box = frame(c, s);
  titleBlock(c, s, tb(title, no, `${String(i + 1)} OF ${String(total)}`));
  if (kind === 'notes')
    notes(c, box.x + 10, box.y + box.h - 15, [
      'ALL DIMENSIONS ARE IN MILLIMETRES UNLESS NOTED OTHERWISE.',
      'THIS SET IS SELF-MADE FOR TESTING SHEET NAMES AND PAGE MARKS.',
      'SHEET NUMBERS ARE IN THE TITLE BLOCK, BOTTOM RIGHT.',
      'DO NOT SCALE FROM THIS DRAWING.',
    ]);
  else if (kind === 'plan') planDrawing(c, box.x + 25, box.y + 95, 300, 150, 100 + i);
  else {
    c.save().stroke(0).width(0.5);
    for (let k = 0; k < 3; k++) {
      const x = box.x + 30 + k * 110;
      c.rect(x, box.y + 120, 80, 100).strokePath();
      c.line(x + 40, box.y + 120, x + 40, box.y + 220).strokePath();
      c.circle(x + 40, box.y + 200, 12).strokePath();
      c.fillGray(0).text('F2', 3.5, x + 40, box.y + 110, `DETAIL ${String(k + 1)}`, 'center');
    }
    c.restore();
  }
}

function pageOf(s: Sheet, content: string, extra: Partial<PageSpec> = {}): PageSpec {
  return { width: r3(s.w * MM), height: r3(s.h * MM), content, ...extra };
}

const box = (s: Sheet): [number, number, number, number] => [0, 0, r3(s.w * MM), r3(s.h * MM)];

// ------------------------------------------------------------------ 01 sheet set

function file01(): PageFile {
  const s = SHEETS.A3;
  const doc = new Doc();
  const pages: PageInfo[] = [];
  SET.forEach((sh, i) => {
    const c = new Canvas();
    setSheet(c, s, i, SET.length, sh.no, sh.title, sh.kind);
    doc.addPage(pageOf(s, c.toString()));
    pages.push({
      page: i + 1,
      mediaBox: box(s),
      rotate: 0,
      drawingNo: sh.no,
      title: sh.title.join(' '),
      ...titleBoxes(s),
    });
  });
  return {
    file: '01_sheet_set_A3_6_sheets.pdf',
    title: 'Six-sheet A3 drawing set, no page labels, no layers',
    purpose:
      'Main target: Import as layer, Page Marks (fields), Sheet names read from the title block (drawing number bottom right).',
    pages,
    layers: [],
    bytes: doc.finish(INFO('TP-PC-001 Drawing set'), 'pages-01'),
  };
}

// ------------------------------------------------------------------ 02 overlay source with layers

const OVERLAY_LAYERS: LayerInfo[] = [
  { name: 'Grid', on: true, draws: 'red dash-dot grid lines and bubbles' },
  { name: 'Columns', on: true, draws: 'red filled squares at grid crossings' },
  { name: 'Setting-out', on: true, parent: 'Columns', draws: 'red crosses at column centres' },
  { name: 'Notes', on: false, draws: 'red text "STRUCTURAL OVERLAY - NOTES LAYER"' },
];

/** The structural overlay drawn into `c` (paper mm), each part inside its layer's BDC. */
function overlayDrawing(c: Canvas, x0: number, y0: number): void {
  const cols = 6;
  const rows = 4;
  const gx = 50;
  const gy = 37.5;
  c.raw('/OC /Lgrid BDC').save().strokeRgb(0.85, 0.1, 0.1).width(0.25).dash([6, 1.5, 1, 1.5]);
  for (let i = 0; i <= cols; i++) c.line(x0 + i * gx, y0 - 8, x0 + i * gx, y0 + rows * gy + 8);
  for (let j = 0; j <= rows; j++) c.line(x0 - 8, y0 + j * gy, x0 + cols * gx + 8, y0 + j * gy);
  c.strokePath().solid();
  for (let i = 0; i <= cols; i++) c.circle(x0 + i * gx, y0 + rows * gy + 12, 4).strokePath();
  c.fillRgb(0.85, 0.1, 0.1);
  for (let i = 0; i <= cols; i++)
    c.text('F2', 3, x0 + i * gx, y0 + rows * gy + 10.5, `S${String(i + 1)}`, 'center');
  c.restore().raw('EMC');
  c.raw('/OC /Lcol BDC').save().fillRgb(0.85, 0.1, 0.1);
  for (let i = 0; i <= cols; i++)
    for (let j = 0; j <= rows; j++) c.rect(x0 + i * gx - 2.5, y0 + j * gy - 2.5, 5, 5);
  c.fillPath().restore().raw('EMC');
  c.raw('/OC /Lset BDC').save().strokeRgb(0.85, 0.1, 0.1).width(0.18);
  for (let i = 0; i <= cols; i++)
    for (let j = 0; j <= rows; j++) {
      const x = x0 + i * gx;
      const y = y0 + j * gy;
      c.line(x - 5, y - 5, x + 5, y + 5).line(x - 5, y + 5, x + 5, y - 5);
    }
  c.strokePath().restore().raw('EMC');
  c.raw('/OC /Lnotes BDC').save().fillRgb(0.85, 0.1, 0.1);
  c.text('F2', 5, x0, y0 - 20, 'STRUCTURAL OVERLAY - NOTES LAYER');
  c.restore().raw('EMC');
}

function file02(): PageFile {
  const s = SHEETS.A3;
  const doc = new Doc();
  const ocg = OVERLAY_LAYERS.map((l) => doc.w.add(`<< /Type /OCG /Name ${pdfString(l.name)} >>`));
  const [grid = 0, col = 0, set = 0, note = 0] = ocg;
  const props = `/Properties << /Lgrid ${String(grid)} 0 R /Lcol ${String(col)} 0 R /Lset ${String(set)} 0 R /Lnotes ${String(note)} 0 R >>`;
  const c = new Canvas();
  overlayDrawing(c, 45, 95);
  c.save()
    .fillGray(0)
    .text('F2', 4, 45, 270, 'STRUCTURAL OVERLAY S-501 (SOURCE, 4 LAYERS)')
    .restore();
  doc.addPage(pageOf(s, c.toString(), { extraResources: props }));
  // The same drawing on a turned page: portrait media box, /Rotate 90.
  const t = new Canvas();
  t.raw(`0 1 -1 0 ${num(s.h * MM)} 0 cm`);
  overlayDrawing(t, 45, 95);
  t.save()
    .fillGray(0)
    .text('F2', 4, 45, 270, 'STRUCTURAL OVERLAY S-501, TURNED PAGE (/Rotate 90)')
    .restore();
  doc.addPage({
    width: r3(s.h * MM),
    height: r3(s.w * MM),
    rotate: 90,
    content: t.toString(),
    extraResources: props,
  });
  const ref = (n: number) => `${String(n)} 0 R`;
  const ocp = `/OCProperties << /OCGs [${ocg.map(ref).join(' ')}] /D << /Name (Default) /BaseState /ON /OFF [${ref(note)}] /Order [${ref(grid)} ${ref(col)} [${ref(set)}] ${ref(note)}] >> >>`;
  return {
    file: '02_overlay_source_4_layers.pdf',
    title: 'Structural overlay with its own layers (source)',
    purpose:
      'Import source: its four layers must come in as sub-layers of the new layer, Notes still off and Setting-out still nested under Columns. Page 2 is the same drawing on a /Rotate 90 page.',
    pages: [
      { page: 1, mediaBox: box(s), rotate: 0, drawingNo: 'S-501' },
      { page: 2, mediaBox: [0, 0, r3(s.h * MM), r3(s.w * MM)], rotate: 90, drawingNo: 'S-501' },
    ],
    layers: OVERLAY_LAYERS,
    bytes: doc.finish(INFO('TP-PC-002 Structural overlay'), 'pages-02', ocp),
  };
}

// ------------------------------------------------------------------ 03 letterhead

/** A 24 × 24 RGB logo (a blue ring on white with an orange square), deterministic. */
export function logoPixels(): Uint8Array {
  const n = 24;
  const px = new Uint8Array(n * n * 3);
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const d = Math.hypot(x - 11.5, y - 11.5);
      const o = (y * n + x) * 3;
      let rgb: [number, number, number] = [255, 255, 255];
      if (d > 7 && d < 11) rgb = [30, 80, 190];
      if (Math.abs(x - 11.5) < 3.5 && Math.abs(y - 11.5) < 3.5) rgb = [235, 120, 30];
      px.set(rgb, o);
    }
  return px;
}

function file03(): PageFile {
  const w = 210;
  const h = 297;
  const doc = new Doc();
  const img = doc.w.add({
    dict: '<< /Type /XObject /Subtype /Image /Width 24 /Height 24 /ColorSpace /DeviceRGB /BitsPerComponent 8 >>',
    stream: logoPixels(),
  });
  const c = new Canvas();
  // Vector logo: two overlapping rings, and a rule across the top.
  c.save().strokeRgb(0.12, 0.31, 0.75).width(1.2);
  c.circle(25, 272, 8).strokePath().circle(35, 272, 8).strokePath();
  c.fillRgb(0.12, 0.31, 0.75).text('F2', 5, 50, 268, 'TRIYA ENGINEERING (SAMPLE)');
  c.fillGray(0.35).text(
    'F1',
    2.6,
    50,
    261,
    'A self-made letterhead for the page corpus. No real company.',
  );
  c.strokeRgb(0.92, 0.47, 0.12).width(0.8).line(15, 255, 195, 255).strokePath();
  c.fillGray(0.35).text(
    'F1',
    2.4,
    15,
    15,
    'Page corpus 03 - letterhead source - place behind a page',
  );
  c.restore();
  c.raw(`q ${num(18 * MM)} 0 0 ${num(18 * MM)} ${num(180 * MM)} ${num(263 * MM)} cm /Logo Do Q`);
  doc.addPage({
    width: r3(w * MM),
    height: r3(h * MM),
    content: c.toString(),
    extraResources: `/XObject << /Logo ${String(img)} 0 R >>`,
  });
  return {
    file: '03_letterhead_A4.pdf',
    title: 'A4 letterhead with a vector logo and an image logo (source)',
    purpose:
      'Import source to place behind a page, with opacity and tint; the image logo tests images inside the imported form.',
    pages: [{ page: 1, mediaBox: [0, 0, r3(w * MM), r3(h * MM)], rotate: 0 }],
    layers: [],
    bytes: doc.finish(INFO('TP-PC-003 Letterhead'), 'pages-03'),
  };
}

// ------------------------------------------------------------------ 04 placement edge cases

function file04(): PageFile {
  const s = SHEETS.A3;
  const doc = new Doc();
  // Page 1: a landscape sheet stored portrait, turned for display.
  const t = new Canvas();
  t.raw(`0 1 -1 0 ${num(s.h * MM)} 0 cm`);
  setSheet(t, s, 0, 2, 'X-401', ['TURNED PAGE', '/ROTATE 90'], 'plan');
  doc.addPage({ width: r3(s.h * MM), height: r3(s.w * MM), rotate: 90, content: t.toString() });
  // Page 2: the sheet drawn 40 mm in from the media box corner, cropped to it.
  const c = new Canvas();
  c.raw(`1 0 0 1 ${num(40 * MM)} ${num(30 * MM)} cm`);
  setSheet(c, s, 1, 2, 'X-402', ['CROP BOX OFFSET', '40 MM, 30 MM'], 'plan');
  const crop: [number, number, number, number] = [
    r3(40 * MM),
    r3(30 * MM),
    r3((40 + s.w) * MM),
    r3((30 + s.h) * MM),
  ];
  doc.addPage({
    width: r3((s.w + 80) * MM),
    height: r3((s.h + 60) * MM),
    content: `0.9 g 0 0 ${num((s.w + 80) * MM)} ${num((s.h + 60) * MM)} re f 0 g\n${c.toString()}`,
    extra: `/CropBox [${crop.map(num).join(' ')}]`,
  });
  return {
    file: '04_turned_and_cropped_targets.pdf',
    title: 'Placement edge cases: a /Rotate 90 page and an offset /CropBox',
    purpose:
      'Import and page-mark placement must follow the page as displayed: on page 1 the media box is portrait and turned; on page 2 the visible page starts 40 mm, 30 mm into a larger grey media box.',
    pages: [
      { page: 1, mediaBox: [0, 0, r3(s.h * MM), r3(s.w * MM)], rotate: 90, drawingNo: 'X-401' },
      {
        page: 2,
        mediaBox: [0, 0, r3((s.w + 80) * MM), r3((s.h + 60) * MM)],
        cropBox: crop,
        rotate: 0,
        drawingNo: 'X-402',
      },
    ],
    layers: [],
    bytes: doc.finish(INFO('TP-PC-004 Placement edge cases'), 'pages-04'),
  };
}

// ------------------------------------------------------------------ 05 existing page labels

/** The labels file 05 defines, page by page. */
export const LABELS_05 = ['Cover', 'i', 'ii', 'iii', '1', '2', '3', 'A-7', 'A-8', 'Index'];

function file05(): PageFile {
  const doc = new Doc();
  const w = r3(210 * MM);
  const h = r3(297 * MM);
  LABELS_05.forEach((label, i) => {
    const c = new Canvas();
    c.save().fillGray(0).text('F2', 12, 105, 160, label, 'center');
    c.fillGray(0.4).text(
      'F1',
      4,
      105,
      140,
      `page ${String(i + 1)} of ${String(LABELS_05.length)}`,
      'center',
    );
    c.text(
      'F1',
      3,
      105,
      125,
      "Your viewer's page box should show the big text above.",
      'center',
    ).restore();
    doc.addPage({ width: w, height: h, content: c.toString() });
  });
  // Ranges: Cover (free name), i-iii (roman from 1), 1-3 (decimal), A-7, A-8 (prefix, start 7), Index.
  const nums =
    '/PageLabels << /Nums [0 << /P (Cover) >> 1 << /S /r >> 4 << /S /D >> 7 << /S /D /P (A-) /St 7 >> 9 << /P (Index) >>] >>';
  return {
    file: '05_existing_page_labels.pdf',
    title: 'Page labels already in the file',
    purpose:
      'Reading: every range kind (free name, roman, decimal, prefix with a start). Each page prints the label a viewer should show.',
    pages: LABELS_05.map((label, i) => ({ page: i + 1, mediaBox: [0, 0, w, h], rotate: 0, label })),
    layers: [],
    bytes: doc.finish(INFO('TP-PC-005 Page labels'), 'pages-05', nums),
  };
}

// ------------------------------------------------------------------ 06 target with layers

const TARGET_LAYERS: LayerInfo[] = [
  { name: 'A-WALLS', on: true, draws: 'the black room outlines' },
  { name: 'M-PIPING', on: true, draws: 'the blue pipe runs' },
];

function file06(): PageFile {
  const s = SHEETS.A3;
  const doc = new Doc();
  const [walls = 0, pipe = 0] = TARGET_LAYERS.map((l) =>
    doc.w.add(`<< /Type /OCG /Name ${pdfString(l.name)} >>`),
  );
  const props = `/Properties << /W ${String(walls)} 0 R /P ${String(pipe)} 0 R >>`;
  const pages: PageInfo[] = [];
  for (let i = 0; i < 2; i++) {
    const c = new Canvas();
    frame(c, s);
    titleBlock(
      c,
      s,
      tb(
        ['LAYERED TARGET', `SHEET ${String(i + 1)}`],
        `L-60${String(i + 1)}`,
        `${String(i + 1)} OF 2`,
      ),
    );
    const plan = new Canvas();
    planDrawing(plan, 70, 120, 300, 150, 600 + i);
    // Walls and grid on A-WALLS, the blue pipe runs on M-PIPING (split at the blue colour).
    const text = plan.toString();
    const cut = text.indexOf('0.1 0.3 0.75 RG');
    const pre = text.lastIndexOf('q', cut);
    c.raw(`/OC /W BDC\n${text.slice(0, pre)}\nEMC\n/OC /P BDC\n${text.slice(pre)}\nEMC`);
    doc.addPage(pageOf(s, c.toString(), { extraResources: props }));
    pages.push({ page: i + 1, mediaBox: box(s), rotate: 0, drawingNo: `L-60${String(i + 1)}` });
  }
  const ref = (n: number) => `${String(n)} 0 R`;
  const ocp = `/OCProperties << /OCGs [${ref(walls)} ${ref(pipe)}] /D << /Name (Default) /Order [${ref(walls)} ${ref(pipe)}] >> >>`;
  return {
    file: '06_target_with_2_layers.pdf',
    title: 'A target that already has layers',
    purpose:
      'New layers (an import, page marks) must join the existing /OCProperties: both old layers stay, listed first.',
    pages,
    layers: TARGET_LAYERS,
    bytes: doc.finish(INFO('TP-PC-006 Layered target'), 'pages-06', ocp),
  };
}

// ------------------------------------------------------------------ 07 sheet names written

/** The six-sheet set with sheet names as Triya PDF writes them (M15-10, D-86). */
function file07(): PageFile {
  const s = SHEETS.A3;
  const doc = new Doc();
  const pages: PageInfo[] = [];
  const names = SET.map((sh) => ({ number: sh.no, title: titleCase(sh.title.join(' ')) }));
  SET.forEach((sh, i) => {
    const c = new Canvas();
    setSheet(c, s, i, SET.length, sh.no, sh.title, sh.kind);
    doc.addPage(pageOf(s, c.toString()));
    pages.push({
      page: i + 1,
      mediaBox: box(s),
      rotate: 0,
      drawingNo: sh.no,
      title: sh.title.join(' '),
      label: sh.no,
      sheetTitle: names[i]?.title ?? '',
      ...titleBoxes(s),
    });
  });
  const tree = serialize(numberTree(rangesFor(names.map((n) => n.number))));
  const piece = pieceInfoWith(undefined, storedValue(names), 'D:20261130000000Z');
  const extra = `/PageLabels ${tree}${piece ? ` /PieceInfo ${serialize(piece)}` : ''}`;
  return {
    file: '07_sheet_names_written.pdf',
    title: 'The six-sheet set with sheet names already written',
    purpose:
      'Reading back: page labels G-001, P-101 … D-301 (one range for P-101 to P-103) and the titles in the catalog Triya data; the page box, thumbnails and Go to page use them; a page delete or move must keep each title with its sheet.',
    pages,
    layers: [],
    bytes: doc.finish(INFO('TP-PC-007 Sheet names written'), 'pages-07', extra),
  };
}

/** "GROUND FLOOR PIPING PLAN" → "Ground floor piping plan" (a title as a person types it). */
function titleCase(t: string): string {
  const low = t.toLowerCase();
  return low.charAt(0).toUpperCase() + low.slice(1);
}

// ------------------------------------------------------------------ 08 scanned sheets

/** Scan resolution: enough for OCR of the 4 mm drawing number, small enough to commit. */
const SCAN_DPI = 100;

/**
 * Three sheets of 01 (P-101 … P-103) rendered by PDFium to gray images and
 * wrapped as image-only pages: no text at all, as a scan of a paper set.
 */
async function file08(): Promise<PageFile> {
  const s = SHEETS.A3;
  const source = file01().bytes;
  const doc = new Doc();
  const pages: PageInfo[] = [];
  for (const [k, i] of [1, 2, 3].entries()) {
    const img = await renderGray(source, i, SCAN_DPI);
    const ref = doc.w.add({
      dict: `<< /Type /XObject /Subtype /Image /Width ${String(img.width)} /Height ${String(img.height)} /ColorSpace /DeviceGray /BitsPerComponent 8 >>`,
      // The writer compresses it (and adds /Filter).
      stream: img.data,
    });
    const w = r3(s.w * MM);
    const h = r3(s.h * MM);
    doc.addPage({
      width: w,
      height: h,
      content: `q ${num(w)} 0 0 ${num(h)} 0 0 cm /Scan Do Q`,
      extraResources: `/XObject << /Scan ${String(ref)} 0 R >>`,
    });
    const sh = SET[i];
    pages.push({
      page: k + 1,
      mediaBox: box(s),
      rotate: 0,
      drawingNo: sh?.no ?? '',
      title: sh?.title.join(' ') ?? '',
      scanned: true,
      ...titleBoxes(s),
    });
  }
  return {
    file: '08_scanned_title_blocks.pdf',
    title: 'Three scanned sheets: images only, no text',
    purpose:
      'Read from Title Block finds no text in the box on any page and offers to recognize it there with OCR: P-101, P-102 and P-103 and their titles.',
    pages,
    layers: [],
    bytes: doc.finish(INFO('TP-PC-008 Scanned sheets'), 'pages-08'),
  };
}

// ------------------------------------------------------------------ 09 mixed sheet sizes

const MIXED: { sheet: Sheet; no: string; title: [string, string] }[] = [
  { sheet: SHEETS.A3, no: 'M-101', title: ['PLANT ROOM', 'GENERAL ARRANGEMENT'] },
  { sheet: SHEETS.A1, no: 'M-102', title: ['PLANT ROOM', 'PIPING LAYOUT'] },
  { sheet: SHEETS.A2, no: 'M-103', title: ['PLANT ROOM', 'SECTIONS'] },
  { sheet: SHEETS.A3, no: 'M-104', title: ['PLANT ROOM', 'DETAILS'] },
];

/** Sheets of different sizes, each title block 10 mm in from the bottom-right corner. */
function file09(): PageFile {
  const doc = new Doc();
  const pages: PageInfo[] = [];
  MIXED.forEach((m, i) => {
    const c = new Canvas();
    const b = frame(c, m.sheet);
    titleBlock(c, m.sheet, tb(m.title, m.no, `${String(i + 1)} OF ${String(MIXED.length)}`));
    planDrawing(c, b.x + 25, b.y + 95, Math.min(300, b.w - 230), 150, 900 + i);
    doc.addPage(pageOf(m.sheet, c.toString()));
    pages.push({
      page: i + 1,
      mediaBox: box(m.sheet),
      rotate: 0,
      drawingNo: m.no,
      title: m.title.join(' '),
      ...titleBoxes(m.sheet),
    });
  });
  return {
    file: '09_mixed_sheet_sizes.pdf',
    title: 'Mixed sheet sizes (A3, A1, A2, A3)',
    purpose:
      'Read from Title Block: a box drawn round the number on the A3 sheet keeps its distance from the bottom-right corner, so the A1 and A2 sheets are read too (M-101 … M-104).',
    pages,
    layers: [],
    bytes: doc.finish(INFO('TP-PC-009 Mixed sheet sizes'), 'pages-09'),
  };
}

// ------------------------------------------------------------------ 10 page labels, the hard way

/** The labels file 10 defines, page by page. */
export const LABELS_10 = ['1', '2', 'Ü-1', 'Ü-2', 'Ü-3', 'A', 'B', 'Ω-10', 'Ω-11'];

/**
 * Page labels written the way other tools may: an indirect /PageLabels root
 * with /Kids (two leaves), no range at page 0 (pages 1 and 2 keep their
 * numbers), a Unicode prefix, upper-case letters, and a prefix with a start.
 */
function file10(): PageFile {
  const doc = new Doc();
  const w = r3(210 * MM);
  const h = r3(297 * MM);
  LABELS_10.forEach((label, i) => {
    const c = new Canvas();
    c.save().fillGray(0).text('F2', 12, 105, 160, pageText(label), 'center');
    c.fillGray(0.4)
      .text('F1', 4, 105, 140, `page ${String(i + 1)} of ${String(LABELS_10.length)}`, 'center')
      .restore();
    doc.addPage({ width: w, height: h, content: c.toString() });
  });
  const str = (t: string) => serialize(PdfString.of(t));
  const leaf1 = doc.w.add(
    `<< /Limits [2 5] /Nums [2 << /S /D /P ${str('Ü-')} >> 5 << /S /A >>] >>`,
  );
  const leaf2 = doc.w.add(`<< /Limits [7 7] /Nums [7 << /S /D /P ${str('Ω-')} /St 10 >>] >>`);
  const root = doc.w.add(`<< /Kids [${String(leaf1)} 0 R ${String(leaf2)} 0 R] >>`);
  return {
    file: '10_page_labels_kids_unicode.pdf',
    title: 'Page labels the hard way: /Kids, Unicode, letters',
    purpose:
      'Reading: an indirect /PageLabels with two /Kids leaves and no range at page 0, a Unicode prefix (Ü-, Ω- from 10) and letters. Each page prints the label a viewer should show; Sheet Names must read them all and keep them when it writes.',
    pages: LABELS_10.map((label, i) => ({ page: i + 1, mediaBox: [0, 0, w, h], rotate: 0, label })),
    layers: [],
    bytes: doc.finish(
      INFO('TP-PC-010 Page labels with kids'),
      'pages-10',
      `/PageLabels ${String(root)} 0 R`,
    ),
  };
}

/** The label as the page prints it: the standard fonts have no Ω, so it is spelt out. */
const pageText = (label: string): string => label.replace('Ω', 'OMEGA ').replace('Ü', 'UE');

// ------------------------------------------------------------------ 500 pages (test time)

/**
 * An `n`-page A3 set made at test time (not committed): sheet numbers P-1001
 * onwards in the title blocks, no labels, no layers. One shared content
 * stream for the frame and a short one per page, so 500 pages stay small.
 */
export function bigSet(n = 500): Uint8Array {
  const s = SHEETS.A3;
  const doc = new Doc();
  const shared = new Canvas();
  frame(shared, s);
  planDrawing(shared, 45, 115, 300, 150, 7);
  const common = doc.w.add({ dict: '<< >>', stream: shared.toString() });
  for (let i = 0; i < n; i++) {
    const c = new Canvas();
    titleBlock(
      c,
      s,
      tb(
        ['LARGE SET', `SHEET ${String(i + 1)}`],
        `P-${String(1001 + i)}`,
        `${String(i + 1)} OF ${String(n)}`,
      ),
    );
    // Two content streams (set below): the shared drawing, then the page's own title block.
    doc.addPage(pageOf(s, c.toString()));
  }
  const bytes = doc.finish(
    INFO(`TP-PC-500 Large set (${String(n)} pages)`),
    `pages-big-${String(n)}`,
  );
  // Point every page at [shared, own] by a text edit of the page dictionaries.
  const text = Buffer.from(bytes).toString('latin1');
  const out = text.replace(
    /\/Contents (\d+) 0 R/g,
    (_m, own: string) => `/Contents [${String(common)} 0 R ${own} 0 R]`,
  );
  return rebuildXref(Buffer.from(out, 'latin1'));
}

/** Recomputes the classic xref table of a file whose objects moved (a text edit). */
function rebuildXref(buf: Buffer): Uint8Array {
  const text = buf.toString('latin1');
  const xrefAt = text.lastIndexOf('\nxref\n') + 1;
  const offsets = new Map<number, number>();
  for (const m of text.slice(0, xrefAt).matchAll(/(?:^|\n)(\d+) 0 obj\n/g))
    offsets.set(Number(m[1]), m.index + (m[0].startsWith('\n') ? 1 : 0));
  const size = Math.max(...offsets.keys()) + 1;
  let xref = `xref\n0 ${String(size)}\n0000000000 65535 f \n`;
  for (let i = 1; i < size; i++)
    xref += `${String(offsets.get(i) ?? 0).padStart(10, '0')} 00000 n \n`;
  const trailer = text.slice(text.indexOf('trailer', xrefAt), text.indexOf('startxref', xrefAt));
  return Buffer.from(
    `${text.slice(0, xrefAt)}${xref}${trailer}startxref\n${String(xrefAt)}\n%%EOF\n`,
    'latin1',
  );
}

/** Every committed file, in order. */
export async function pageFiles(): Promise<PageFile[]> {
  return [
    file01(),
    file02(),
    file03(),
    file04(),
    file05(),
    file06(),
    file07(),
    await file08(),
    file09(),
    file10(),
  ];
}
