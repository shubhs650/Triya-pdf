// The layer corpus (M15-01, spike S35, D-80, D-81, D-83, D-85, D-89): self-made
// files for every M15 layer, link and off-page test (rule 13: nothing from a
// client). Written with the comparison corpus's deterministic writer, so
// `npm run corpus:layers -- --check` finds a stale file.
//
//   01 a CAD-style plan on 12 layers: 8 at the top, Piping and Electrical with
//      two sub-layers each, a never-print layer and a locked layer
//   02 the same plan with Piping, Electrical and Dimensions off in /D
//      (written as /BaseState /OFF with an /ON list, the rarer form)
//   03 the plan with markups and measurements already on markup layers, under
//      one "Markups" heading in /Order; one markup on no layer
//   04 three sheets with markups outside the page and links of every kind
//   05 the plan, encrypted (AES-128, a password to open)
//   06 a 500-page layered contract, made at test time (never committed)
//   07 a large layered drawing (60 MB by default), made at test time

import {
  cloud,
  highlight,
  marker,
  note,
  textBox,
  area,
  type AnnotCommon,
} from '../comparison-corpus/annots.ts';
import { Canvas } from '../comparison-corpus/canvas.ts';
import { textWidth, winAnsi } from '../comparison-corpus/fonts.ts';
import { Doc, MM, num, pdfString, rng, type PdfWriter } from '../comparison-corpus/pdf.ts';
import { SHEETS, type Sheet } from '../comparison-corpus/sheet.ts';
import { encryptPdf } from './crypt.ts';
import { drawPlan, planLayers, user, withStates, type Probe, type UserPt } from './drawing.ts';
import { LayerSet, flatLayers, type LayerSpec, type TreeItem, type WrittenLayer } from './ocg.ts';

export type { UserPt } from './drawing.ts';

/** A markup in a corpus file and the layer it sits on. */
export interface MarkupItem {
  nm: string;
  subtype: string;
  /** Layer key, or null when the markup is on no layer. */
  layer: string | null;
  /** /Rect in user space. */
  rect: [number, number, number, number];
  /** Where it lies: on the page, partly outside it, or wholly outside it (the crop box). */
  place?: 'on' | 'partly-outside' | 'outside';
  note: string;
}

/** A link annotation and what it should do. */
export interface LinkItem {
  nm: string;
  page: number;
  rect: [number, number, number, number];
  kind:
    | 'page-xyz'
    | 'page-fit'
    | 'page-fith'
    | 'page-fitr'
    | 'named-tree'
    | 'named-dests'
    | 'web'
    | 'email'
    | 'other-pdf'
    | 'other-pdf-missing'
    | 'launch'
    | 'javascript'
    | 'broken-named'
    | 'broken-page'
    | 'no-action';
  /** Target: page index (0-based), web address, file name or destination name. */
  target: string | number | null;
  /** What Check links should say: ok, or the problem. */
  check: 'ok' | 'missing-destination' | 'missing-page' | 'no-action' | 'outside-file';
  style: string;
}

export interface ManifestLayer {
  key: string;
  name: string;
  /** The group's object number (the app's `Layer.id`). */
  id: number;
  on: boolean;
  print?: 'never' | 'only';
  locked?: boolean;
  parent?: string;
  heading?: string;
  draws: string;
}

export interface LayerFile {
  file: string;
  title: string;
  pages: number;
  /** Page size in points (the media box). */
  width: number;
  height: number;
  password?: { user: string; owner: string };
  layers: ManifestLayer[];
  /** One pixel per layer (its legend swatch) that is inked only when the layer is shown. */
  probes: Probe[];
  markups: MarkupItem[];
  links: LinkItem[];
  /** Plain-text web and email addresses on the pages (for auto-link). */
  addresses: string[];
  note: string;
  bytes: Uint8Array;
}

/** The annotations' date (fixed, so files rebuild exactly). */
const annotDate = 'D:20261130090000Z';

const INFO = {
  author: 'Triya PDF corpus generator',
  creationDate: 'D:20261130090000Z',
  modDate: 'D:20261130090000Z',
};

const manifestLayers = (set: LayerSet): ManifestLayer[] =>
  set.layers.map((l: WrittenLayer) => ({
    key: l.key,
    name: l.name,
    id: l.id,
    on: l.on,
    ...(l.print ? { print: l.print } : {}),
    ...(l.locked ? { locked: true } : {}),
    ...(l.parent ? { parent: l.parent } : {}),
    ...(l.heading ? { heading: l.heading } : {}),
    draws: l.draws,
  }));

const A2: Sheet = SHEETS.A2;

/** One layered plan document (01, 02, 05 and the base of 03). */
function planDoc(
  tree: TreeItem[],
  opts: { baseOff?: boolean; drawingNo: string; title: [string, string]; annots?: Annots },
): { doc: Doc; set: LayerSet; probes: Probe[]; markups: MarkupItem[] } {
  const doc = new Doc();
  const set = new LayerSet(doc.w, tree, { baseOff: opts.baseOff ?? false });
  const plan = drawPlan(set, tree, A2, { drawingNo: opts.drawingNo, title: opts.title });
  const markups: MarkupItem[] = [];
  doc.addPage({
    width: A2.w * MM,
    height: A2.h * MM,
    content: plan.content,
    extraResources: set.properties(),
    ...(opts.annots
      ? { annots: (w: PdfWriter, page: number) => opts.annots?.(w, page, doc, set, markups) ?? [] }
      : {}),
  });
  return { doc, set, probes: plan.probes, markups };
}

type Annots = (w: PdfWriter, page: number, doc: Doc, set: LayerSet, out: MarkupItem[]) => number[];

// ------------------------------------------------------------------ 01, 02

function file01(): LayerFile {
  const tree = planLayers();
  const { doc, set, probes } = planDoc(tree, {
    drawingNo: 'LC-01',
    title: ['GROUND FLOOR PLAN', 'ALL SERVICES (12 LAYERS)'],
  });
  return {
    file: '01_cad_plan_8_layers.pdf',
    title:
      'CAD-style plan on 12 layers (8 at the top, nested sub-layers, a never-print and a locked layer)',
    pages: 1,
    width: A2.w * MM,
    height: A2.h * MM,
    layers: manifestLayers(set),
    probes,
    markups: [],
    links: [],
    addresses: [],
    note: 'A2 plan. Sub-layers mark their content with their own group only (as CAD programs export them), so hiding Piping leaves Hot water and Cold water shown in viewers that do not tie children to parents. "Viewport frames (no print)" has /Usage /Print /PrintState /OFF and a print event in /D /AS; "Title block (locked)" is in /D /Locked. The north arrow and the legend labels are on no layer.',
    bytes: doc.finish(
      {
        ...INFO,
        title: 'Layer corpus 01: CAD plan, 12 layers',
        subject: 'Layer corpus (self-made)',
      },
      'layer-corpus-01',
      set.ocProperties(),
    ),
  };
}

function file02(): LayerFile {
  const off = new Set(['piping', 'hot', 'cold', 'elec', 'light', 'power', 'dims']);
  const tree = withStates(planLayers(), off);
  const { doc, set, probes } = planDoc(tree, {
    baseOff: true,
    drawingNo: 'LC-02',
    title: ['GROUND FLOOR PLAN', 'SERVICES OFF BY DEFAULT'],
  });
  return {
    file: '02_layers_off_by_default.pdf',
    title: 'The same plan with Piping, Electrical (and their sub-layers) and Dimensions off in /D',
    pages: 1,
    width: A2.w * MM,
    height: A2.h * MM,
    layers: manifestLayers(set),
    probes,
    markups: [],
    links: [],
    addresses: [],
    note: 'The default configuration is written as /BaseState /OFF with an /ON list (the rarer form). Every viewer should open it with the services and dimensions hidden.',
    bytes: doc.finish(
      {
        ...INFO,
        title: 'Layer corpus 02: layers off by default',
        subject: 'Layer corpus (self-made)',
      },
      'layer-corpus-02',
      set.ocProperties(),
    ),
  };
}

// ------------------------------------------------------------------ 03

/** The markup layers of 03, under one "Markups" heading (D-81). */
export function markupTree(): TreeItem {
  return {
    heading: 'Markups',
    layers: [
      {
        key: 'mk',
        name: 'Markups',
        on: true,
        color: [0.9, 0.1, 0.1],
        draws: 'Comments: a cloud, a text box, a sticky note and its reply',
        children: [
          {
            key: 'site',
            name: 'Site walk',
            on: true,
            color: [0.9, 0.75, 0],
            draws: 'A highlighter stroke',
          },
        ],
      },
      {
        key: 'meas',
        name: 'Measurements',
        on: true,
        color: [0, 0.45, 0.8],
        draws:
          'A length (Line, LineDimension) and an area (Polygon, PolygonDimension), each with /Measure',
      },
      {
        key: 'appr',
        name: 'Approved (locked)',
        on: true,
        locked: true,
        color: [0, 0.6, 0.3],
        draws: 'A highlight; the layer is in /D /Locked',
      },
      {
        key: 'hidden',
        name: 'Hidden review',
        on: false,
        color: [0.6, 0.3, 0.9],
        draws: 'A see-through area; off in /D, so no viewer should show it',
      },
    ],
  };
}

const ocOf = (set: LayerSet, key: string): string => `/OC ${String(set.layer(key).id)} 0 R`;

const common = (nm: string, subject: string, contents: string, extra?: string): AnnotCommon => ({
  name: nm,
  author: 'Layer corpus',
  subject,
  contents,
  date: annotDate,
  ...(extra ? { extra } : {}),
});

const rectMm = (x: number, y: number, w: number, h: number): [number, number, number, number] =>
  [...user(x, y), ...user(x + w, y + h)] as [number, number, number, number];

/** A measured length (Line, /IT /LineDimension, /Measure) with its own appearance; mm on A2 at 1:100. */
function lengthMarkup(
  w: PdfWriter,
  page: number,
  helv: number,
  nm: string,
  a: [number, number],
  b: [number, number],
  value: string,
  extra: string,
): { num: number; rect: [number, number, number, number] } {
  const [x1, y1] = user(...a);
  const [x2, y2] = user(...b);
  const rect: [number, number, number, number] = [
    Math.min(x1, x2) - 6,
    Math.min(y1, y2) - 6,
    Math.max(x1, x2) + 6,
    Math.max(y1, y2) + 16,
  ];
  const mx = (x1 + x2) / 2;
  const my = (y1 + y2) / 2;
  const ap = w.add({
    dict: `<< /Type /XObject /Subtype /Form /BBox [${rect.map(num).join(' ')}] /Resources << /Font << /Helv ${String(helv)} 0 R >> >> >>`,
    stream: `0 0.45 0.8 RG 0 0.45 0.8 rg 1 w ${num(x1)} ${num(y1)} m ${num(x2)} ${num(y2)} l S ${num(x1)} ${num(y1 - 4)} m ${num(x1)} ${num(y1 + 4)} l S ${num(x2)} ${num(y2 - 4)} m ${num(x2)} ${num(y2 + 4)} l S BT /Helv 9 Tf ${num(mx - 22)} ${num(my + 4)} Td ${winAnsi(value)} Tj ET`,
  });
  const measure =
    '<< /Type /Measure /Subtype /RL /R (1 mm = 100 mm) /X [<< /Type /NumberFormat /U (mm) /C 35.27778 /D 1 >>] /D [<< /Type /NumberFormat /U (mm) /C 1 /D 1 >>] /A [<< /Type /NumberFormat /U (m\\262) /C 0.00124452 /D 100 >>] >>';
  const n = w.add(
    `<< /Type /Annot /Subtype /Line /P ${String(page)} 0 R /NM ${pdfString(nm)} /T (Layer corpus) /Subj (Length) /Contents ${pdfString(value)} /M (${annotDate}) /F 4 /Rect [${rect.map(num).join(' ')}] /L [${[x1, y1, x2, y2].map(num).join(' ')}] /C [0 0.45 0.8] /BS << /W 1 >> /IT /LineDimension /Cap true /CP /Top /Measure ${measure} ${extra} /AP << /N ${String(ap)} 0 R >> >>`,
  );
  return { num: n, rect };
}

/** A measured area (Polygon, /IT /PolygonDimension, no /IC) with a see-through fill in its appearance. */
function areaMarkup(
  w: PdfWriter,
  page: number,
  helv: number,
  nm: string,
  pts: [number, number][],
  value: string,
  extra: string,
): { num: number; rect: [number, number, number, number] } {
  const up = pts.map(([x, y]) => user(x, y));
  const xs = up.map((p) => p[0]);
  const ys = up.map((p) => p[1]);
  const rect: [number, number, number, number] = [
    Math.min(...xs) - 2,
    Math.min(...ys) - 2,
    Math.max(...xs) + 2,
    Math.max(...ys) + 2,
  ];
  const path = up.map(([x, y], i) => `${num(x)} ${num(y)} ${i === 0 ? 'm' : 'l'}`).join(' ');
  const cx = xs.reduce((s, x) => s + x, 0) / xs.length;
  const cy = ys.reduce((s, y) => s + y, 0) / ys.length;
  const ap = w.add({
    dict: `<< /Type /XObject /Subtype /Form /BBox [${rect.map(num).join(' ')}] /Resources << /Font << /Helv ${String(helv)} 0 R >> /ExtGState << /GS0 << /Type /ExtGState /ca 0.18 >> >> >> >>`,
    stream: `q /GS0 gs 0 0.45 0.8 rg ${path} h f Q 0 0.45 0.8 RG 1.2 w ${path} h S BT 0 0.45 0.8 rg /Helv 10 Tf ${num(cx - 30)} ${num(cy)} Td ${winAnsi(value)} Tj ET`,
  });
  const n = w.add(
    `<< /Type /Annot /Subtype /Polygon /P ${String(page)} 0 R /NM ${pdfString(nm)} /T (Layer corpus) /Subj (Area) /Contents ${pdfString(value)} /M (${annotDate}) /F 4 /Rect [${rect.map(num).join(' ')}] /Vertices [${up.flat().map(num).join(' ')}] /C [0 0.45 0.8] /BS << /W 1.2 >> /IT /PolygonDimension /Measure << /Type /Measure /Subtype /RL /R (1 mm = 100 mm) /X [<< /Type /NumberFormat /U (mm) /C 35.27778 /D 1 >>] /D [<< /Type /NumberFormat /U (mm) /C 1 /D 1 >>] /A [<< /Type /NumberFormat /U (m\\262) /C 0.00124452 /D 100 >>] >> ${extra} /AP << /N ${String(ap)} 0 R >> >>`,
  );
  return { num: n, rect };
}

function file03(): LayerFile {
  const tree: TreeItem[] = [...planLayers(), markupTree()];
  const annots: Annots = (w, page, doc, set, out) => {
    const helv = doc.fontRefs.F1;
    const nums: number[] = [];
    const push = (
      n: number,
      nm: string,
      subtype: string,
      layer: string | null,
      rect: [number, number, number, number],
      what: string,
    ): void => {
      nums.push(n);
      out.push({ nm, subtype, layer, rect, place: 'on', note: what });
    };
    const box1 = { x: 398, y: 305, w: 46, h: 52 };
    push(
      cloud(
        w,
        page,
        common('lc03-cloud', 'Cloud', 'Check the board clearance', ocOf(set, 'mk')),
        box1,
      ),
      'lc03-cloud',
      'Polygon',
      'mk',
      rectMm(box1.x - 4.8, box1.y - 4.8, box1.w + 9.6, box1.h + 9.6),
      'Revision cloud round DB-1',
    );
    const tb = { x: 300, y: 330, w: 80, h: 22 };
    push(
      textBox(
        w,
        page,
        helv,
        common('lc03-text', 'Text box', 'Move DB-1 400 mm left', ocOf(set, 'mk')),
        tb,
        ['Move DB-1 400 mm left', 'to keep 1 m clear.'],
      ),
      'lc03-text',
      'FreeText',
      'mk',
      rectMm(tb.x, tb.y, tb.w, tb.h),
      'Text box',
    );
    const n1 = note(
      w,
      page,
      common('lc03-note', 'Sticky note', 'Is the store ventilated?', ocOf(set, 'mk')),
      [120, 190],
    );
    push(
      n1,
      'lc03-note',
      'Text',
      'mk',
      [...user(120, 190), ...user(120 + 20 / MM, 190 + 20 / MM)] as [
        number,
        number,
        number,
        number,
      ],
      'Sticky note',
    );
    const n2 = note(
      w,
      page,
      common('lc03-reply', 'Sticky note', 'Yes, a louvre in the east wall.', ocOf(set, 'mk')),
      [120, 190],
      { to: n1 },
    );
    push(
      n2,
      'lc03-reply',
      'Text',
      'mk',
      [...user(120, 190), ...user(120 + 20 / MM, 190 + 20 / MM)] as [
        number,
        number,
        number,
        number,
      ],
      'Reply to the sticky note (/IRT), on the same layer',
    );
    push(
      marker(w, page, common('lc03-marker', 'Highlighter', 'Walked on site', ocOf(set, 'site')), [
        [270, 100],
        [270, 296],
        [420, 296],
      ]),
      'lc03-marker',
      'Ink',
      'site',
      rectMm(268.5, 98.5, 153, 199),
      'Highlighter along the hot water run, on the sub-layer Site walk',
    );
    const len = lengthMarkup(
      w,
      page,
      helv,
      'lc03-length',
      [63, 205],
      [250, 205],
      'Store: 18700 mm',
      ocOf(set, 'meas'),
    );
    push(len.num, 'lc03-length', 'Line', 'meas', len.rect, 'Length (LineDimension, /Measure)');
    const ar = areaMarkup(
      w,
      page,
      helv,
      'lc03-area',
      [
        [256, 76],
        [434, 76],
        [434, 180],
        [256, 180],
      ],
      'Plant room east: 178 m²',
      ocOf(set, 'meas'),
    );
    push(
      ar.num,
      'lc03-area',
      'Polygon',
      'meas',
      ar.rect,
      'Area (PolygonDimension, /Measure, no /IC)',
    );
    const hb = { x: 130, y: 289, w: 50, h: 9 };
    push(
      highlight(
        w,
        page,
        common('lc03-approved', 'Highlight', 'Room name approved', ocOf(set, 'appr')),
        hb,
      ),
      'lc03-approved',
      'Highlight',
      'appr',
      rectMm(hb.x, hb.y, hb.w, hb.h),
      'Highlight on the locked layer',
    );
    const ab = { x: 70, y: 80, w: 70, h: 40 };
    push(
      area(
        w,
        page,
        common('lc03-hidden', 'Area', 'Old proposal (hidden)', ocOf(set, 'hidden')),
        ab,
      ),
      'lc03-hidden',
      'Square',
      'hidden',
      rectMm(ab.x, ab.y, ab.w, ab.h),
      'See-through area on a layer that is off by default',
    );
    const free = { x: 330, y: 190, w: 30, h: 20 };
    push(
      cloud(w, page, common('lc03-nolayer', 'Cloud', 'Not on a layer'), free, [0.2, 0.2, 0.2]),
      'lc03-nolayer',
      'Polygon',
      null,
      rectMm(free.x - 4.8, free.y - 4.8, free.w + 9.6, free.h + 9.6),
      'A grey cloud on no layer ("Not on a layer")',
    );
    return nums;
  };
  const { doc, set, probes, markups } = planDoc(tree, {
    drawingNo: 'LC-03',
    title: ['GROUND FLOOR PLAN', 'MARKUPS ON LAYERS'],
    annots,
  });
  return {
    file: '03_markups_on_layers.pdf',
    title: 'The plan with markups and measurements already on markup layers',
    pages: 1,
    width: A2.w * MM,
    height: A2.h * MM,
    layers: manifestLayers(set),
    probes,
    markups,
    links: [],
    addresses: [],
    note: 'The markup layers sit under one "Markups" heading in /Order (a label, not a layer), after the drawing layers. Each markup points to its layer with /OC. "Approved (locked)" is locked and "Hidden review" is off by default. One grey cloud has no /OC.',
    bytes: doc.finish(
      { ...INFO, title: 'Layer corpus 03: markups on layers', subject: 'Layer corpus (self-made)' },
      'layer-corpus-03',
      set.ocProperties(),
    ),
  };
}

// ------------------------------------------------------------------ 04

const A3: Sheet = SHEETS.A3;

function file04(): LayerFile {
  const doc = new Doc();
  const W = A3.w * MM;
  const H = A3.h * MM;
  const markups: MarkupItem[] = [];
  const links: LinkItem[] = [];
  const addresses = [
    'https://example.com/specs/rev-b',
    'www.example.org/drawings',
    'checker@example.com',
    'http://example.net/standards?id=42',
  ];
  // Link objects are allocated as each page is added and written once every
  // page's object number is known (their destinations point at later pages).
  const pageNums: number[] = [];
  const pending: {
    num: number;
    kind: LinkItem['kind'];
    nm: string;
    rect: number[];
    style: string;
    page: number;
  }[] = [];
  const backLinks: { num: number; page: number }[] = [];
  const contentOf = (title: string, lines: string[]): string => {
    const c = new Canvas();
    c.stroke(0)
      .width(0.5)
      .rect(10, 10, A3.w - 20, A3.h - 20)
      .strokePath();
    c.fillGray(0).text('F2', 6, 20, A3.h - 30, title);
    lines.forEach((l, i) => c.text('F1', 3.2, 20, A3.h - 45 - i * 8, l));
    if (!title.includes('INDEX')) c.text('F1', 3.2, 23, 25, 'Back to the sheet index');
    return c.toString();
  };
  const index = [
    'Sheet index. Every line below is a link (or should be): see the link list in the manifest.',
    '',
    ...Array.from({ length: 15 }, () => ''),
    `Plain addresses (not links yet): ${addresses[0] ?? ''} and ${addresses[1] ?? ''}.`,
    `Questions to ${addresses[2] ?? ''}; the old standard is at ${addresses[3] ?? ''}.`,
  ];
  const linkLabels: [LinkItem['kind'], string][] = [
    ['page-xyz', 'Go to sheet 2 at a spot (XYZ, zoom 200 %)'],
    ['page-fit', 'Go to sheet 3, whole page (Fit, /Dest array)'],
    ['page-fith', 'Go to sheet 2, page width (FitH)'],
    ['page-fitr', 'Go to the detail box on sheet 3 (FitR)'],
    ['named-tree', 'Named destination "plan-room-1" (name tree)'],
    ['named-dests', 'Named destination /DetailA (catalog /Dests)'],
    ['web', 'Web address https://example.com/standards/layers'],
    ['email', 'Email reviews@example.com'],
    ['other-pdf', 'Another PDF: 01_cad_plan_8_layers.pdf, page 1'],
    ['other-pdf-missing', 'Another PDF that is not there: missing_sheet_M-201.pdf'],
    ['launch', 'Launch a file: 01_cad_plan_8_layers.pdf'],
    ['javascript', 'A JavaScript link (must never run)'],
    ['broken-named', 'Broken: named destination that does not exist'],
    ['broken-page', 'Broken: page 8 of a 3-page file'],
    ['no-action', 'A link with no action at all'],
  ];
  const styles = [
    '/Border [0 0 1] /C [0 0 1] /H /I',
    '/BS << /W 1 /S /D /D [3 2] >> /C [1 0 0] /H /O',
    '/BS << /W 1.5 /S /U >> /C [0 0.5 0] /H /P',
    '/Border [0 0 0] /H /N',
    '/BS << /W 2 /S /S >> /C [0.5 0 0.5] /H /I',
  ];
  doc.addPage({
    width: W,
    height: H,
    content: contentOf('LC-04 / 1  SHEET INDEX', index.concat()).concat(
      '\n',
      (() => {
        const c = new Canvas();
        c.fillGray(0);
        linkLabels.forEach(([, label], i) =>
          c.text('F1', 3.2, 30, A3.h - 61 - i * 8, `${String(i + 1)}. ${label}`),
        );
        return c.toString();
      })(),
    ),
    annots: (w, page) => {
      pageNums[0] = page;
      return linkLabels.map(([kind, label], i) => {
        const y = (A3.h - 61 - i * 8) * MM;
        const text = `${String(i + 1)}. ${label}`;
        const rect: [number, number, number, number] = [
          28 * MM,
          y - 2.5,
          30 * MM + textWidth(text, 'F1', (3.2 * MM) / 0.72) + 4,
          y + 3.6 * MM,
        ];
        const nm = `lc04-link-${String(i + 1).padStart(2, '0')}`;
        const style = styles[i % styles.length] ?? '';
        const n = w.alloc();
        pending.push({ num: n, kind, nm, rect, style, page });
        const target = targetOf(kind);
        links.push({
          nm,
          page: 0,
          rect: rect.map((v) => Math.round(v * 1000) / 1000) as LinkItem['rect'],
          kind,
          target,
          check: checkOf(kind),
          style,
        });
        return n;
      });
    },
  });
  // Sheet 2: the plan sheet, with markups partly and wholly outside the page.
  doc.addPage({
    width: W,
    height: H,
    content: contentOf('LC-04 / 2  PLAN (named destination plan-room-1)', [
      'Three markups lie outside this page: a cloud across the right edge, a text box',
      'wholly to the right of the page, and a sticky note below the page.',
    ]),
    annots: (w, page) => {
      pageNums[1] = page;
      const out: number[] = [];
      const c1 = { x: A3.w - 30, y: 150, w: 60, h: 40 };
      out.push(cloud(w, page, common('lc04-offpage-cloud', 'Cloud', 'Crosses the right edge'), c1));
      markups.push({
        nm: 'lc04-offpage-cloud',
        subtype: 'Polygon',
        layer: null,
        rect: rectMm(c1.x - 4.8, c1.y - 4.8, c1.w + 9.6, c1.h + 9.6),
        place: 'partly-outside',
        note: 'Cloud across the right edge of the page',
      });
      const t1 = { x: A3.w + 40, y: 200, w: 70, h: 18 };
      out.push(
        textBox(
          w,
          page,
          doc.fontRefs.F1,
          common('lc04-offpage-text', 'Text box', 'Wholly outside'),
          t1,
          ['Wholly outside the page'],
        ),
      );
      markups.push({
        nm: 'lc04-offpage-text',
        subtype: 'FreeText',
        layer: null,
        rect: rectMm(t1.x, t1.y, t1.w, t1.h),
        place: 'outside',
        note: 'Text box wholly to the right of the page',
      });
      out.push(
        note(w, page, common('lc04-offpage-note', 'Sticky note', 'Below the page'), [60, -40]),
      );
      markups.push({
        nm: 'lc04-offpage-note',
        subtype: 'Text',
        layer: null,
        rect: [...user(60, -40), ...user(60 + 20 / MM, -40 + 20 / MM)] as [
          number,
          number,
          number,
          number,
        ],
        place: 'outside',
        note: 'Sticky note below the page (negative y)',
      });
      const back = w.alloc();
      backLinks.push({ num: back, page });
      out.push(back);
      return out;
    },
  });
  // Sheet 3: a crop box smaller than the media box; one markup sits between them.
  const crop: [number, number, number, number] = [
    20 * MM,
    20 * MM,
    (A3.w - 20) * MM,
    (A3.h - 20) * MM,
  ];
  doc.addPage({
    width: W,
    height: H,
    extra: `/CropBox [${crop.map(num).join(' ')}]`,
    content: contentOf('LC-04 / 3  DETAILS (crop box 20 mm in from the media box)', [
      'Detail box A (the FitR destination) is the rectangle below.',
      'A sticky note sits in the 20 mm band outside the crop box, bottom left.',
    ]).concat(
      '\n',
      new Canvas()
        .stroke(0)
        .width(0.5)
        .rect(150, 100, 120, 80)
        .strokePath()
        .text('F2', 5, 160, 170, 'DETAIL A')
        .toString(),
    ),
    annots: (w, page) => {
      pageNums[2] = page;
      const out: number[] = [];
      out.push(
        note(w, page, common('lc04-outside-crop', 'Sticky note', 'Outside the crop box'), [5, 5]),
      );
      markups.push({
        nm: 'lc04-outside-crop',
        subtype: 'Text',
        layer: null,
        rect: [...user(5, 5), ...user(5 + 20 / MM, 5 + 20 / MM)] as [
          number,
          number,
          number,
          number,
        ],
        place: 'outside',
        note: 'Sticky note inside the media box but outside the crop box',
      });
      const back = w.alloc();
      backLinks.push({ num: back, page });
      out.push(back);
      return out;
    },
  });

  const [p1, p2, p3] = pageNums as [number, number, number];
  const destOf = (kind: LinkItem['kind']): string => {
    switch (kind) {
      case 'page-xyz':
        return `/A << /S /GoTo /D [${String(p2)} 0 R /XYZ ${num(100 * MM)} ${num(200 * MM)} 2] >>`;
      case 'page-fit':
        return `/Dest [${String(p3)} 0 R /Fit]`;
      case 'page-fith':
        return `/A << /S /GoTo /D [${String(p2)} 0 R /FitH ${num(H)}] >>`;
      case 'page-fitr':
        return `/A << /S /GoTo /D [${String(p3)} 0 R /FitR ${num(150 * MM)} ${num(100 * MM)} ${num(270 * MM)} ${num(180 * MM)}] >>`;
      case 'named-tree':
        return '/Dest (plan-room-1)';
      case 'named-dests':
        return '/Dest /DetailA';
      case 'web':
        return '/A << /S /URI /URI (https://example.com/standards/layers) >>';
      case 'email':
        return '/A << /S /URI /URI (mailto:reviews@example.com?subject=Sheet%20LC-04) >>';
      case 'other-pdf':
        return '/A << /S /GoToR /F (01_cad_plan_8_layers.pdf) /D [0 /Fit] /NewWindow true >>';
      case 'other-pdf-missing':
        return '/A << /S /GoToR /F (missing_sheet_M-201.pdf) /D [0 /Fit] >>';
      case 'launch':
        return '/A << /S /Launch /F (01_cad_plan_8_layers.pdf) >>';
      case 'javascript':
        return '/A << /S /JavaScript /JS (app.alert\\("This link must never run"\\);) >>';
      case 'broken-named':
        return '/Dest (no-such-destination)';
      case 'broken-page':
        return '/A << /S /GoTo /D [7 /Fit] >>';
      case 'no-action':
        return '';
    }
  };
  for (const l of pending)
    doc.w.set(
      l.num,
      `<< /Type /Annot /Subtype /Link /P ${String(l.page)} 0 R /NM ${pdfString(l.nm)} /Rect [${l.rect.map(num).join(' ')}] /F 4 ${l.style} ${destOf(l.kind)} >>`,
    );
  for (const b of backLinks)
    doc.w.set(
      b.num,
      `<< /Type /Annot /Subtype /Link /P ${String(b.page)} 0 R /NM (lc04-back-${String(b.page)}) /Rect [${num(20 * MM)} ${num(22 * MM)} ${num(90 * MM)} ${num(32 * MM)}] /F 4 /Border [0 0 1] /C [0 0 1] /H /I /Dest [${String(p1)} 0 R /Fit] >>`,
    );
  links.push(
    ...backLinks.map((b, i) => ({
      nm: `lc04-back-${String(b.page)}`,
      page: i + 1,
      rect: [num(20 * MM), num(22 * MM), num(90 * MM), num(32 * MM)].map(
        Number,
      ) as LinkItem['rect'],
      kind: 'page-fit' as const,
      target: 0,
      check: 'ok' as const,
      style: '/Border [0 0 1] /C [0 0 1] /H /I',
    })),
  );
  const catalog = `/Names << /Dests << /Names [(plan-room-1) [${String(p2)} 0 R /XYZ ${num(60 * MM)} ${num(260 * MM)} 1.5]] >> >> /Dests << /DetailA [${String(p3)} 0 R /FitR ${num(150 * MM)} ${num(100 * MM)} ${num(270 * MM)} ${num(180 * MM)}] >>`;
  return {
    file: '04_offpage_markups_and_links.pdf',
    title:
      'Three sheets: markups outside the page, links of every kind, plain web and email addresses',
    pages: 3,
    width: W,
    height: H,
    layers: [],
    probes: [],
    markups,
    links,
    addresses,
    note: 'No layers. Sheet 1 lists 15 links (page targets of every fit, named destinations in both forms, web, email, another PDF, a missing PDF, Launch, JavaScript, two broken ones and one with no action) in five border and highlight styles, and plain-text addresses for auto-link. Sheet 2 has markups partly and wholly outside the page; sheet 3 has a crop box 20 mm smaller than its media box and a note between the two.',
    bytes: doc.finish(
      {
        ...INFO,
        title: 'Layer corpus 04: off-page markups and links',
        subject: 'Layer corpus (self-made)',
      },
      'layer-corpus-04',
      catalog,
    ),
  };

  function targetOf(kind: LinkItem['kind']): string | number | null {
    switch (kind) {
      case 'page-xyz':
      case 'page-fith':
        return 1;
      case 'page-fit':
      case 'page-fitr':
        return 2;
      case 'named-tree':
        return 'plan-room-1';
      case 'named-dests':
        return 'DetailA';
      case 'web':
        return 'https://example.com/standards/layers';
      case 'email':
        return 'mailto:reviews@example.com?subject=Sheet%20LC-04';
      case 'other-pdf':
      case 'launch':
        return '01_cad_plan_8_layers.pdf';
      case 'other-pdf-missing':
        return 'missing_sheet_M-201.pdf';
      case 'broken-named':
        return 'no-such-destination';
      case 'broken-page':
        return 7;
      case 'javascript':
      case 'no-action':
        return null;
    }
  }
  function checkOf(kind: LinkItem['kind']): LinkItem['check'] {
    if (kind === 'broken-named') return 'missing-destination';
    if (kind === 'broken-page') return 'missing-page';
    if (kind === 'no-action') return 'no-action';
    if (kind === 'other-pdf' || kind === 'other-pdf-missing' || kind === 'launch')
      return 'outside-file';
    return 'ok';
  }
}

// ------------------------------------------------------------------ 05

export const LAYER_PASSWORDS: Record<string, { user: string; owner: string }> = {
  '05_encrypted_layers.pdf': { user: 'layers-open', owner: 'layers-owner' },
};

async function file05(): Promise<LayerFile> {
  const tree = planLayers();
  const { doc, set, probes } = planDoc(tree, {
    drawingNo: 'LC-05',
    title: ['GROUND FLOOR PLAN', 'ENCRYPTED (AES-128)'],
  });
  const plain = doc.finish(
    { ...INFO, title: 'Layer corpus 05: encrypted layers', subject: 'Layer corpus (self-made)' },
    'layer-corpus-05',
    set.ocProperties(),
  );
  const pw = LAYER_PASSWORDS['05_encrypted_layers.pdf'] ?? { user: '', owner: '' };
  const bytes = await encryptPdf(plain, { ...pw, p: -4, seed: 'layer-corpus-05' });
  return {
    file: '05_encrypted_layers.pdf',
    title: 'The 12-layer plan, encrypted with AES-128 (password to open: layers-open)',
    pages: 1,
    width: A2.w * MM,
    height: A2.h * MM,
    password: pw,
    layers: manifestLayers(set),
    probes,
    markups: [],
    links: [],
    addresses: [],
    note: 'Standard security handler V 4 R 4, AESV2, every permission granted. The layer names in /OCProperties are encrypted strings, so a layer copy must re-encrypt what it writes (or keep the object number, whose key it was written with).',
    bytes,
  };
}

/** The committed files, in order. */
export async function layerFiles(): Promise<LayerFile[]> {
  return [file01(), file02(), file03(), file04(), await file05()];
}

// ------------------------------------------------------------------ at test time

/** The contract's layers (06). */
export function contractLayers(): LayerSpec[] {
  return [
    { key: 'body', name: 'Body text', on: true, color: [0, 0, 0], draws: 'Clauses (real text)' },
    {
      key: 'red',
      name: 'Redlines',
      on: true,
      color: [0.85, 0, 0],
      draws: 'Struck-through and inserted words (red)',
    },
    {
      key: 'sig',
      name: 'Signature blocks',
      on: true,
      color: [0, 0.3, 0.7],
      draws: 'Signature boxes at the foot of the page',
    },
    {
      key: 'draft',
      name: 'Draft watermark (no print)',
      on: true,
      print: 'never',
      color: [0.75, 0.75, 0.75],
      draws: 'DRAFT across the page; never printed',
    },
  ];
}

const WORDS =
  'the contractor shall provide all labour plant and materials for the works described in the specification and drawings listed in schedule within the period stated subject to the conditions of this agreement including any variation instructed in writing by the engineer'.split(
    ' ',
  );

/**
 * The 500-page layered contract (06), made at test time (never committed):
 * A4 pages of clauses on "Body text", redlines, signature blocks and a
 * never-print draft watermark; every page uses the same four layers.
 */
export function layeredContract(pages = 500): {
  bytes: Uint8Array;
  layers: ManifestLayer[];
  probes: Probe[];
} {
  const doc = new Doc();
  const tree = contractLayers();
  const set = new LayerSet(doc.w, tree);
  const W = 595.276;
  const H = 841.89;
  const rand = rng(1500);
  const word = (): string => WORDS[Math.floor(rand() * WORDS.length)] ?? 'the';
  for (let p = 0; p < pages; p++) {
    const body: string[] = [];
    const red: string[] = [];
    body.push(`BT /F2 12 Tf 56 790 Td (Clause ${String(p + 1)}: Scope of works) Tj ET`);
    for (let l = 0; l < 44; l++) {
      const y = 760 - l * 15.5;
      let s = '';
      while (s.length < 92) s += `${word()} `;
      body.push(`BT /F1 10 Tf 56 ${num(y)} Td (${s.trim()}) Tj ET`);
      if (l % 9 === 4)
        red.push(
          `0.85 0 0 RG 0.85 0 0 rg 0.8 w 56 ${num(y + 3.5)} m 300 ${num(y + 3.5)} l S BT /F4 9 Tf 310 ${num(y + 7)} Td (inserted: within 28 days) Tj ET`,
        );
    }
    const sig =
      '0 0.3 0.7 RG 0.6 w 56 40 200 30 re S 340 40 200 30 re S BT 0 0.3 0.7 rg /F1 8 Tf 60 74 Td (Signed for the employer) Tj 284 0 Td (Signed for the contractor) Tj ET';
    const draft =
      'q 0.75 g 0.7071 0.7071 -0.7071 0.7071 150 250 cm BT /F2 110 Tf 0 0 Td (DRAFT) Tj ET Q';
    // Legend swatches (probes) in the top margin.
    const sw = (key: string, x: number): string =>
      set.wrap(key, `${set.layer(key).color.map(num).join(' ')} rg ${String(x)} 812 8 8 re f`);
    doc.addPage({
      width: W,
      height: H,
      content: [
        set.wrap('body', `0 g ${body.join('\n')}`),
        set.wrap('red', red.join('\n')),
        set.wrap('sig', sig),
        set.wrap('draft', draft),
        sw('body', 400),
        sw('red', 420),
        sw('sig', 440),
        sw('draft', 460),
        `0 g BT /F1 7 Tf 476 814 Td (Page ${String(p + 1)} of ${String(pages)}) Tj ET`,
      ].join('\n'),
      extraResources: set.properties(),
    });
  }
  const probes: Probe[] = [
    ['body', 404],
    ['red', 424],
    ['sig', 444],
    ['draft', 464],
  ].map(([key, x]) => ({
    layer: key as string,
    at: [x as number, 816] as UserPt,
    color: set.layer(key as string).color,
  }));
  return {
    bytes: doc.finish(
      {
        ...INFO,
        title: `Layer corpus 06: ${String(pages)}-page layered contract`,
        subject: 'Layer corpus (self-made, test time)',
      },
      `layer-corpus-06-${String(pages)}`,
      set.ocProperties(),
    ),
    layers: manifestLayers(set),
    probes,
  };
}

/**
 * A large layered drawing (07), made at test time: the 12-layer plan on an A0
 * sheet plus a "Survey raster" layer holding uncompressible images (as a
 * scanned underlay is) and a dense "Services" layer, until the file is about
 * `targetMb` megabytes. Deterministic; never committed.
 */
export function bigLayeredDrawing(targetMb = 60): {
  bytes: Uint8Array;
  layers: ManifestLayer[];
  probes: Probe[];
} {
  const doc = new Doc();
  const A0: Sheet = { name: 'A1', w: 1189, h: 841 };
  const extra: LayerSpec[] = [
    {
      key: 'raster',
      name: 'Survey raster',
      on: true,
      color: [0.5, 0.5, 0.5],
      draws: 'Scanned survey underlay (uncompressible images)',
    },
    {
      key: 'services',
      name: 'Services',
      on: true,
      color: [0.2, 0.5, 0.2],
      draws: 'Dense service runs (many short lines)',
    },
  ];
  const tree: TreeItem[] = [...extra, ...planLayers()];
  const set = new LayerSet(doc.w, tree);
  const plan = drawPlan(set, tree, A0, {
    drawingNo: 'LC-07',
    title: ['SITE PLAN', 'LARGE LAYERED DRAWING'],
  });
  // Services: 120,000 short segments in paths of 40.
  const rand = rng(707);
  const seg: string[] = [];
  for (let p = 0; p < 3000; p++) {
    // Inside the plan area, clear of the legend and the title block (x < 2600 pt).
    let x = 60 + rand() * 2400;
    let y = 300 + rand() * 1900;
    seg.push(`${num(x)} ${num(y)} m`);
    for (let i = 0; i < 40; i++) {
      x += (rand() - 0.5) * 30;
      y += (rand() - 0.5) * 30;
      seg.push(`${num(x)} ${num(y)} l`);
    }
    seg.push('S');
  }
  const services = set.wrap('services', `0.2 0.5 0.2 RG 0.3 w\n${seg.join('\n')}`);
  // The raster: images of random bytes, enough to reach the target size.
  const plannedVector = plan.content.length + services.length;
  const left = Math.max(1, targetMb * 2 ** 20 - plannedVector);
  const images: number[] = [];
  const per = 3 * 2 ** 20 * 4; // 12 MB per image
  const count = Math.max(1, Math.ceil(left / per));
  const side = Math.floor(Math.sqrt(left / count / 3));
  const imgRand = rng(7070);
  for (let i = 0; i < count; i++) {
    const data = new Uint8Array(side * side * 3);
    for (let j = 0; j < data.length; j += 4) {
      const v = Math.floor(imgRand() * 2 ** 32);
      data[j] = v & 255;
      data[j + 1] = (v >>> 8) & 255;
      data[j + 2] = (v >>> 16) & 255;
      data[j + 3] = v >>> 24;
    }
    images.push(
      doc.w.add({
        dict: `<< /Type /XObject /Subtype /Image /Width ${String(side)} /Height ${String(side)} /ColorSpace /DeviceRGB /BitsPerComponent 8 >>`,
        stream: data,
        compress: false,
      }),
    );
  }
  const W = A0.w * MM;
  const H = A0.h * MM;
  const cols = Math.ceil(Math.sqrt(count));
  // The raster stays left of the legend (x < 2600 pt).
  const cell = Math.min((2600 - 100) / cols, (H - 200) / Math.ceil(count / cols));
  const raster = set.wrap(
    'raster',
    images
      .map(
        (_, i) =>
          `q ${num(cell)} 0 0 ${num(cell)} ${num(100 + (i % cols) * cell)} ${num(100 + Math.floor(i / cols) * cell)} cm /Im${String(i)} Do Q`,
      )
      .join('\n'),
  );
  doc.addPage({
    width: W,
    height: H,
    content: [raster, services, plan.content].join('\n'),
    extraResources: `${set.properties()} /XObject << ${images.map((n, i) => `/Im${String(i)} ${String(n)} 0 R`).join(' ')} >>`,
  });
  return {
    bytes: doc.finish(
      {
        ...INFO,
        title: 'Layer corpus 07: large layered drawing',
        subject: 'Layer corpus (self-made, test time)',
      },
      `layer-corpus-07-${String(targetMb)}`,
      set.ocProperties(),
    ),
    layers: manifestLayers(set),
    probes: plan.probes,
  };
}

export { flatLayers };
