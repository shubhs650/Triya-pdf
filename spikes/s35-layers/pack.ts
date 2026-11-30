// Spike S35 (M15-01, D-80, D-81): the owner's pack, one file per question.
// Markups are made by the app's own engine (PDFium and EmbedPDF as the
// Render worker runs them, the measurement appearances of S34 and M14), saved
// with Ctrl+S (incremental), then put on layers by `addMarkupLayers`.
//
//   1  markups of every kind on markup layers (show, hide, sub-layers, off by default, no layer)
//   2  lock and print: drawing and markup layers that never print, print only, locked
//   3  save and keep: the file to save in another viewer, then check its layers again
//   4  the file's default written by Triya PDF ("Save as file's default", D-80)
//   5  the same on an encrypted file (password layers-open)
/* eslint-disable @typescript-eslint/no-non-null-assertion -- corpus and pack entries known to exist (spike code) */
import type { PdfDocumentObject } from '@embedpdf/models';
import {
  PdfAnnotationBorderStyle,
  PdfAnnotationLineEnding,
  PdfAnnotationSubtype,
  PdfStandardFont,
  PdfTextAlignment,
  PdfVerticalAlignment,
} from '@embedpdf/models';
import { layerFile, layerFileBytes } from '../../e2e/fixtures/layer-corpus/index.ts';
import { inflateStream } from '../../src/model/pdf/reader.ts';
import { buildPack as buildS34Pack } from '../s34-measure-markups/pack.ts';
import { drawMeasure, type Caption } from '../s34-measure-markups/appearance.ts';
import { open, save, type Engine } from '../s34-measure-markups/engine.ts';
import type { Pt } from '../s34-measure-markups/geometry.ts';
import { addMarkupLayers, type MarkupLayer, type Placed } from './markupLayers.ts';
import { viewCopyBytes } from './viewPatch.ts';

const AUTHOR = 'Spike S35';
const WHEN = new Date('2026-11-30T09:00:00Z');

export interface PackFile {
  file: string;
  question: string;
  bytes: Uint8Array;
  password?: string;
  /** Markups on the file: /NM → layer key (null: no layer), kind, page. */
  markups: { nm: string; layer: string | null; kind: string; page: number }[];
  /** Layer key → group object number (markup layers), from the writer. */
  groups: Record<string, { ocg: number; ocmd?: number; parent?: string }>;
  layers: MarkupLayer[];
  /** Bytes of the update that put the markups on layers. */
  updateBytes: number;
}

class Maker {
  readonly e: Engine;
  readonly doc: PdfDocumentObject;
  readonly placed: Placed[] = [];
  readonly kinds: PackFile['markups'] = [];
  private n = 0;
  private readonly prefix: string;

  constructor(e: Engine, doc: PdfDocumentObject, prefix: string) {
    this.e = e;
    this.doc = doc;
    this.prefix = prefix;
  }

  private h(page: number): number {
    return this.doc.pages[page]!.size.height;
  }

  /** User space (origin bottom-left) → EmbedPDF's top-left page points. */
  ep(page: number, x: number, y: number): { x: number; y: number } {
    return { x, y: this.h(page) - y };
  }

  rect(page: number, x0: number, y0: number, x1: number, y1: number) {
    return { origin: this.ep(page, x0, y1), size: { width: x1 - x0, height: y1 - y0 } };
  }

  async create(
    page: number,
    kind: string,
    layer: string | null,
    annot: Record<string, unknown>,
    context?: unknown,
  ): Promise<string> {
    const id = `${this.prefix}-${String(++this.n).padStart(2, '0')}-${kind.toLowerCase().replace(/\W+/g, '-')}`;
    const full = {
      pageIndex: page,
      id,
      flags: ['print'],
      opacity: 1,
      author: AUTHOR,
      created: WHEN,
      subject: kind,
      ...annot,
    };
    const args: unknown[] = [this.doc, this.doc.pages[page], full, ...(context ? [context] : [])];
    const fn = this.e.native.createPageAnnotation.bind(this.e.native) as (...a: unknown[]) => {
      toPromise(): Promise<unknown>;
    };
    await fn(...args).toPromise();
    this.e.tracker.recordMutation('createPageAnnotation', args);
    if (layer) this.placed.push({ nm: id, layer });
    this.kinds.push({ nm: id, layer, kind, page });
    return id;
  }

  /** Markups that already exist (S34's measurements) put on `layer`. */
  adopt(nm: string, kind: string, page: number, layer: string | null): void {
    if (layer) this.placed.push({ nm, layer });
    this.kinds.push({ nm, layer, kind, page });
  }

  // ---------------------------------------------------------------- kinds

  square(
    page: number,
    layer: string | null,
    x: number,
    y: number,
    w: number,
    h: number,
    color = '#E44234',
    label = 'Square',
  ) {
    return this.create(page, label, layer, {
      type: PdfAnnotationSubtype.SQUARE,
      rect: this.rect(page, x, y, x + w, y + h),
      strokeColor: color,
      strokeWidth: 2,
      strokeStyle: PdfAnnotationBorderStyle.SOLID,
      color: 'transparent',
      contents: `${label} (${layer ?? 'no layer'})`,
    });
  }

  circle(page: number, layer: string | null, x: number, y: number, w: number, h: number) {
    return this.create(page, 'Circle', layer, {
      type: PdfAnnotationSubtype.CIRCLE,
      rect: this.rect(page, x, y, x + w, y + h),
      strokeColor: '#1F6FD1',
      strokeWidth: 2,
      strokeStyle: PdfAnnotationBorderStyle.SOLID,
      color: 'transparent',
      contents: `Circle (${layer ?? 'no layer'})`,
    });
  }

  arrow(page: number, layer: string | null, a: Pt, b: Pt) {
    return this.create(page, 'Arrow', layer, {
      type: PdfAnnotationSubtype.LINE,
      rect: this.rect(
        page,
        Math.min(a.x, b.x) - 10,
        Math.min(a.y, b.y) - 10,
        Math.max(a.x, b.x) + 10,
        Math.max(a.y, b.y) + 10,
      ),
      linePoints: { start: this.ep(page, a.x, a.y), end: this.ep(page, b.x, b.y) },
      lineEndings: { start: PdfAnnotationLineEnding.None, end: PdfAnnotationLineEnding.OpenArrow },
      strokeColor: '#E44234',
      color: 'transparent',
      strokeWidth: 2,
      strokeStyle: PdfAnnotationBorderStyle.SOLID,
      contents: `Arrow (${layer ?? 'no layer'})`,
    });
  }

  poly(page: number, layer: string | null, pts: Pt[], closed: boolean, cloud = false) {
    const xs = pts.map((p) => p.x);
    const ys = pts.map((p) => p.y);
    const kind = closed ? (cloud ? 'Cloud' : 'Polygon') : 'Polyline';
    return this.create(page, kind, layer, {
      type: closed ? PdfAnnotationSubtype.POLYGON : PdfAnnotationSubtype.POLYLINE,
      rect: this.rect(
        page,
        Math.min(...xs) - 12,
        Math.min(...ys) - 12,
        Math.max(...xs) + 12,
        Math.max(...ys) + 12,
      ),
      vertices: pts.map((p) => this.ep(page, p.x, p.y)),
      strokeColor: '#9B2FAE',
      color: 'transparent',
      strokeWidth: 2,
      strokeStyle: cloud ? PdfAnnotationBorderStyle.CLOUDY : PdfAnnotationBorderStyle.SOLID,
      ...(cloud ? { cloudyBorderIntensity: 1 } : {}),
      contents: `${kind} (${layer ?? 'no layer'})`,
    });
  }

  ink(page: number, layer: string | null, x: number, y: number, w: number, h: number) {
    const pts = Array.from({ length: 24 }, (_, i) => ({
      x: x + (w * i) / 23,
      y: y + h / 2 + (h / 2.4) * Math.sin(i / 2.2),
    }));
    return this.create(page, 'Freehand', layer, {
      type: PdfAnnotationSubtype.INK,
      rect: this.rect(page, x - 4, y - 4, x + w + 4, y + h + 4),
      inkList: [{ points: pts.map((p) => this.ep(page, p.x, p.y)) }],
      strokeColor: '#2E8B57',
      color: '#2E8B57',
      strokeWidth: 2.5,
      contents: `Freehand (${layer ?? 'no layer'})`,
    });
  }

  note(page: number, layer: string | null, x: number, y: number) {
    return this.create(page, 'Sticky note', layer, {
      type: PdfAnnotationSubtype.TEXT,
      rect: this.rect(page, x, y, x + 24, y + 24),
      contents: `Sticky note (${layer ?? 'no layer'})`,
      color: '#FFD400',
      strokeColor: '#FFD400',
    });
  }

  textMarkup(
    page: number,
    layer: string | null,
    type: PdfAnnotationSubtype,
    label: string,
    x0: number,
    y0: number,
    x1: number,
    y1: number,
    color: string,
  ) {
    return this.create(page, label, layer, {
      type,
      rect: this.rect(page, x0, y0, x1, y1),
      segmentRects: [this.rect(page, x0, y0, x1, y1)],
      strokeColor: color,
      color,
      opacity: type === PdfAnnotationSubtype.HIGHLIGHT ? 0.5 : 1,
      contents: `${label} (${layer ?? 'no layer'})`,
    });
  }

  /** A text box in the app's own font (Inter), as the Text Box tool draws it (D-52). */
  async textBox(
    page: number,
    layer: string | null,
    x: number,
    y: number,
    w: number,
    h: number,
    text: string,
  ) {
    const id = await this.create(page, 'Text box', layer, {
      type: PdfAnnotationSubtype.FREETEXT,
      rect: this.rect(page, x, y, x + w, y + h),
      contents: text,
      fontFamily: PdfStandardFont.Helvetica,
      fontSize: 10,
      fontColor: '#E44234',
      textAlign: PdfTextAlignment.Left,
      verticalAlign: PdfVerticalAlignment.Top,
      color: 'transparent',
    });
    const caption: Caption = {
      text,
      size: 10,
      color: [0.894, 0.259, 0.204],
      align: 0,
      place: (_w: number, hh: number) => ({
        at: { x: x + w / 2, y: y + h / 2 },
        angle: 0,
        width: w - 6,
        height: hh,
      }),
    };
    const r = await drawMeasure(this.e, this.doc.id, page, id, {
      base: 'own',
      ops: `0.894 0.259 0.204 RG 1 w ${String(x + 0.5)} ${String(y + 0.5)} ${String(w - 1)} ${String(h - 1)} re S`,
      captions: [caption],
      extent: [
        { x, y },
        { x: x + w, y: y + h },
      ],
      margin: 1,
    });
    if (!r.ok) throw new Error(`no appearance on ${id}`);
    return id;
  }

  /** An "APPROVED" stamp drawn in the app's own font (a Stamp keeps its appearance). */
  async stampApproved(page: number, layer: string | null, x: number, y: number) {
    const w = 120;
    const h = 36;
    const id = await this.create(
      page,
      'Stamp',
      layer,
      {
        type: PdfAnnotationSubtype.STAMP,
        rect: this.rect(page, x, y, x + w, y + h),
        contents: 'APPROVED',
      },
      { data: blankPage(w, h).slice().buffer },
    );
    const r = await drawMeasure(this.e, this.doc.id, page, id, {
      base: 'own',
      ops: `0.13 0.55 0.13 RG 2.5 w ${String(x + 2)} ${String(y + 2)} ${String(w - 4)} ${String(h - 4)} re S`,
      captions: [
        {
          text: 'APPROVED',
          size: 16,
          color: [0.13, 0.55, 0.13],
          place: (_w: number, hh: number) => ({
            at: { x: x + w / 2, y: y + h / 2 },
            angle: 0,
            width: w - 8,
            height: hh,
          }),
        },
      ],
      extent: [
        { x, y },
        { x: x + w, y: y + h },
      ],
      margin: 1,
      generate: false,
    });
    if (!r.ok) throw new Error(`no appearance on ${id}`);
    return id;
  }
}

function blankPage(w: number, h: number): Uint8Array {
  const objs = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${String(w)} ${String(h)}] /Resources << >> /Contents 4 0 R >>`,
    '<< /Length 13 >>\nstream\n0 0 m 0 0 l S\nendstream',
  ];
  let out = '%PDF-1.7\n';
  const offs: number[] = [];
  objs.forEach((o, i) => {
    offs.push(out.length);
    out += `${String(i + 1)} 0 obj\n${o}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${String(objs.length + 1)}\n0000000000 65535 f \n${offs.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('')}`;
  out += `trailer\n<< /Size ${String(objs.length + 1)} /Root 1 0 R >>\nstartxref\n${String(xref)}\n%%EOF\n`;
  return Uint8Array.from(out, (c) => c.charCodeAt(0));
}

async function finish(e: Engine, doc: PdfDocumentObject, opened: Uint8Array): Promise<Uint8Array> {
  const s = await save(e, doc, opened);
  await e.native.closeDocument(doc).toPromise();
  e.tracker.closed(doc.id);
  return s.bytes;
}

// ------------------------------------------------------------------ the five files

/** The markup layers of question 1 (D-81: auto layers Markups and Measurements, under one heading). */
export const Q1_LAYERS: MarkupLayer[] = [
  {
    key: 'markups',
    name: 'Markups',
    on: true,
    children: [
      { key: 'site', name: 'Site walk', on: true, membership: 'own' },
      { key: 'client', name: 'Client review', on: true, membership: 'all-on' },
    ],
  },
  { key: 'measure', name: 'Measurements', on: true },
  { key: 'hidden', name: 'Hidden by default', on: false },
];

async function question1(e: Engine): Promise<PackFile> {
  // S34's pack: every measurement kind made by the app (three pages).
  const s34 = await buildS34Pack(e);
  const doc = await open(e, s34.bytes);
  const m = new Maker(e, doc, 's35q1');
  for (const i of s34.items) m.adopt(i.id, `${i.tool} (measurement)`, i.page, 'measure');
  // Page 3 (index 2) has room above the main view and between the views.
  const P = 2;
  await m.square(P, 'markups', 150, 745, 70, 50);
  await m.circle(P, 'markups', 240, 745, 70, 50);
  await m.arrow(P, 'markups', { x: 330, y: 750 }, { x: 410, y: 790 });
  await m.poly(
    P,
    'site',
    [
      { x: 440, y: 750 },
      { x: 520, y: 750 },
      { x: 520, y: 795 },
      { x: 440, y: 795 },
    ],
    true,
    true,
  );
  await m.ink(P, 'site', 545, 748, 80, 45);
  await m.poly(
    P,
    'client',
    [
      { x: 650, y: 750 },
      { x: 690, y: 795 },
      { x: 730, y: 755 },
    ],
    false,
  );
  await m.note(P, 'client', 760, 760);
  await m.textBox(P, 'markups', 320, 300, 150, 40, 'Text box on the Markups layer');
  await m.stampApproved(P, 'markups', 490, 302);
  await m.poly(
    P,
    'hidden',
    [
      { x: 630, y: 300 },
      { x: 700, y: 300 },
      { x: 700, y: 345 },
      { x: 630, y: 345 },
    ],
    true,
  );
  await m.square(P, null, 720, 300, 60, 45, '#555555', 'Square on no layer');
  await m.textMarkup(
    P,
    'markups',
    PdfAnnotationSubtype.HIGHLIGHT,
    'Highlight',
    86,
    696,
    232,
    714,
    '#FFD400',
  );
  await m.textMarkup(
    P,
    'markups',
    PdfAnnotationSubtype.UNDERLINE,
    'Underline',
    130,
    340,
    250,
    358,
    '#1F6FD1',
  );
  await m.textMarkup(
    P,
    'site',
    PdfAnnotationSubtype.STRIKEOUT,
    'Strikeout',
    698,
    485,
    806,
    503,
    '#E44234',
  );
  const bytes = await finish(e, doc, s34.bytes);
  const w = await addMarkupLayers(bytes, 'Markups', Q1_LAYERS, m.placed);
  if (w.missing.length) throw new Error(`markups not found: ${w.missing.join(', ')}`);
  return {
    file: 'S35_1_markups_on_layers.pdf',
    question:
      'Do markups of every kind follow their layer (shown, hidden, sub-layers, off by default, no layer)?',
    bytes: w.bytes,
    markups: m.kinds,
    groups: w.groups,
    layers: Q1_LAYERS,
    updateBytes: w.updateBytes,
  };
}

export const Q2_LAYERS: MarkupLayer[] = [
  { key: 'markups', name: 'Markups', on: true },
  { key: 'screen', name: 'Screen notes (no print)', on: true, print: 'never' },
  { key: 'printonly', name: 'Print stamp (print only)', on: true, print: 'only' },
  { key: 'locked', name: 'Approved (locked)', on: true, locked: true },
];

async function question2(e: Engine): Promise<PackFile> {
  const base = layerFileBytes('01_cad_plan_8_layers.pdf');
  const doc = await open(e, base);
  const m = new Maker(e, doc, 's35q2');
  // A2 plan: free room between the viewport frame, the north arrow and the title block.
  await m.square(0, 'markups', 1340, 560, 110, 70);
  await m.textBox(0, 'screen', 1460, 590, 190, 40, 'Screen note: never printed');
  await m.stampApproved(0, 'printonly', 1480, 520);
  await m.circle(0, 'locked', 1340, 440, 110, 80);
  await m.note(0, 'markups', 1600, 420);
  const bytes = await finish(e, doc, base);
  const w = await addMarkupLayers(bytes, 'Markups', Q2_LAYERS, m.placed);
  return {
    file: 'S35_2_lock_and_print.pdf',
    question:
      'Do never-print, print-only and locked layers behave (drawing layers and markup layers)?',
    bytes: w.bytes,
    markups: m.kinds,
    groups: w.groups,
    layers: Q2_LAYERS,
    updateBytes: w.updateBytes,
  };
}

export const Q3_LAYERS: MarkupLayer[] = [
  { key: 'markups', name: 'Markups', on: true },
  { key: 'measure', name: 'Measurements', on: true },
];

async function question3(e: Engine): Promise<PackFile> {
  const base = layerFileBytes('02_layers_off_by_default.pdf');
  const doc = await open(e, base);
  const m = new Maker(e, doc, 's35q3');
  await m.square(0, 'markups', 1340, 560, 110, 70);
  await m.textBox(0, 'markups', 1460, 590, 190, 40, 'Kept after saving elsewhere?');
  await m.ink(0, 'measure', 1340, 450, 120, 60);
  await m.note(0, 'markups', 1600, 420);
  const bytes = await finish(e, doc, base);
  const w = await addMarkupLayers(bytes, 'Markups', Q3_LAYERS, m.placed);
  return {
    file: 'S35_3_save_and_keep.pdf',
    question:
      'After you add a note and save in another viewer, are the layers and the markups on them kept?',
    bytes: w.bytes,
    markups: m.kinds,
    groups: w.groups,
    layers: Q3_LAYERS,
    updateBytes: w.updateBytes,
  };
}

/** Walls and Electrical (with its sub-layers) hidden: what "Save as file's default" writes. */
export const Q4_HIDE = ['walls', 'elec', 'light', 'power'];

async function question4(): Promise<PackFile> {
  const f = layerFile('01_cad_plan_8_layers.pdf');
  const states: Record<number, boolean> = {};
  for (const l of f.layers) if (Q4_HIDE.includes(l.key)) states[l.id] = false;
  const bytes = await viewCopyBytes(layerFileBytes(f.file), states, inflateStream, {
    auto: 'keep',
  });
  return {
    file: 'S35_4_default_written.pdf',
    question:
      'Does a file whose default Triya PDF rewrote open with those layers hidden, and still never print the never-print layer?',
    bytes,
    markups: [],
    groups: {},
    layers: [],
    updateBytes: bytes.length - layerFileBytes(f.file).length,
  };
}

async function question5(): Promise<PackFile> {
  const f = layerFile('05_encrypted_layers.pdf');
  const states: Record<number, boolean> = {};
  for (const l of f.layers) if (Q4_HIDE.includes(l.key)) states[l.id] = false;
  const bytes = await viewCopyBytes(layerFileBytes(f.file), states, inflateStream, {
    auto: 'keep',
    password: f.password?.user ?? '',
  });
  return {
    file: 'S35_5_encrypted_default_written.pdf',
    question:
      'The same on an encrypted file: does it open with the password and show the new default?',
    bytes,
    password: f.password?.user ?? '',
    markups: [],
    groups: {},
    layers: [],
    updateBytes: bytes.length - layerFileBytes(f.file).length,
  };
}

export async function buildPack(e: Engine): Promise<PackFile[]> {
  return [
    await question1(e),
    await question2(e),
    await question3(e),
    await question4(),
    await question5(),
  ];
}
