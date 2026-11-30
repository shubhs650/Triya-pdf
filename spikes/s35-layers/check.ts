// Spike S35 (M15-01, D-80, D-81): the pack checked in every engine the spike
// can run here (PDFium, pdf.js, Poppler), and what a save elsewhere keeps.
// Acrobat Reader and the second desktop editor are the owner's hand check.
/* eslint-disable @typescript-eslint/no-non-null-assertion -- corpus and pack entries known to exist (spike code) */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PdfAnnotationSubtype } from '@embedpdf/models';
import { layerFile, layerFileBytes } from '../../e2e/fixtures/layer-corpus/index.ts';
import { Doc } from '../../e2e/fixtures/comparison-corpus/pdf.ts';
import {
  PdfRef,
  PdfStream,
  PdfString,
  isDict,
  numOf,
  type PdfValue,
} from '../../src/model/pdf/objects.ts';
import { PdfReader, inflateStream } from '../../src/model/pdf/reader.ts';
import { annotBoxes, renderAnnotTile } from '../../src/workers/render/annotTiles.ts';
import { acquirePage, docPtrOf } from '../../src/workers/render/pdfium.ts';
import { FPDF_NO_INCREMENTAL, saveWithFlags } from '../../src/workers/render/save/writer.ts';
import { open, save, type Engine } from '../s34-measure-markups/engine.ts';
import type { PackFile } from './pack.ts';
import { viewCopyBytes } from './viewPatch.ts';
import {
  FPDF_ANNOT,
  FPDF_PRINTING,
  changedIn,
  hasPoppler,
  inked,
  pdfiumRaster,
  pixelAt,
  popplerRaster,
  type Pdfjs,
  type Raster,
} from './viewers.ts';

const SCALE = 0.75;
/** Pixels that must change inside a markup's box for it to count as drawn. */
const DRAWN = 12;

export interface MarkupRow {
  file: string;
  engine: string;
  scenario: string;
  nm: string;
  kind: string;
  layer: string | null;
  /** true / false, or null when the standard leaves it to the viewer (a sub-layer marked with its own group). */
  expected: boolean | null;
  shown: boolean;
}

export interface ProbeRow {
  file: string;
  engine: string;
  scenario: string;
  layer: string;
  expected: boolean;
  shown: boolean;
}

export interface SaveRow {
  route: string;
  markupsOnLayers: number;
  of: number;
  wrappedAppearances: number;
  layersInFile: number;
  orderKept: boolean;
  hiddenStillHidden: boolean | null;
  bytes: number;
}

// ------------------------------------------------------------------ reading a file

interface FileFacts {
  rects: Map<string, { page: number; rect: [number, number, number, number]; oc: number | null }>;
  /** Number of appearance streams whose content starts inside our marked content. */
  wrapped: number;
  ocgs: number;
  order: string;
  heights: number[];
}

async function facts(bytes: Uint8Array, password = ''): Promise<FileFacts> {
  const r = await PdfReader.open(bytes, inflateStream, { password });
  const rects: FileFacts['rects'] = new Map();
  let wrapped = 0;
  const heights: number[] = [];
  const pages = await r.pages();
  for (const [pi, page] of pages.entries()) {
    const mb = await r.resolve(page.dict.get('MediaBox'));
    heights.push(Array.isArray(mb) ? (numOf(mb[3]) ?? 0) - (numOf(mb[1]) ?? 0) : 0);
    const annots = await r.resolve(page.dict.get('Annots'));
    if (!Array.isArray(annots)) continue;
    for (const a of annots) {
      const d = await r.resolve(a);
      if (!isDict(d)) continue;
      const nm = d.get('NM');
      const rect = await r.resolve(d.get('Rect'));
      const oc = d.get('OC');
      if (nm instanceof PdfString && Array.isArray(rect))
        rects.set(nm.text(), {
          page: pi,
          rect: rect.map((v) => numOf(v) ?? 0) as [number, number, number, number],
          oc: oc instanceof PdfRef ? oc.num : null,
        });
      const ap = await r.resolve(d.get('AP'));
      const n = isDict(ap) ? ap.get('N') : undefined;
      const s = n instanceof PdfRef ? await r.get(n) : undefined;
      if (s instanceof PdfStream) {
        const data = await r.decode(s);
        if (String.fromCharCode(...data.subarray(0, 16)).startsWith('/OC /TriyaL BDC')) wrapped++;
      }
    }
  }
  const root = await r.get(r.trailer.get('Root') as PdfRef);
  const props = isDict(root) ? await r.resolve(root.get('OCProperties')) : undefined;
  const ocgs = isDict(props) ? await r.resolve(props.get('OCGs')) : undefined;
  const d = isDict(props) ? await r.resolve(props.get('D')) : undefined;
  const order = isDict(d) ? await r.resolve(d.get('Order')) : undefined;
  const text = async (v: PdfValue | undefined): Promise<string> => {
    const x = v instanceof PdfRef ? await r.get(v) : v;
    if (Array.isArray(x)) return `[${(await Promise.all(x.map(text))).join(' ')}]`;
    if (x instanceof PdfString) return `(${x.text()})`;
    if (isDict(x)) {
      const name = x.get('Name');
      return name instanceof PdfString ? name.text() : '?';
    }
    return typeof x === 'object' ? '?' : String(x);
  };
  return {
    rects,
    wrapped,
    ocgs: Array.isArray(ocgs) ? ocgs.length : 0,
    order: await text(order),
    heights,
  };
}

// ------------------------------------------------------------------ expectations

type Groups = PackFile['groups'];

/** Is a markup on `layer` expected to show with `hidden` layers switched off, on screen or in print? */
function expectedShown(
  pack: PackFile,
  layer: string | null,
  hidden: ReadonlySet<string>,
  print: boolean,
): boolean | null {
  if (!layer) return true;
  const spec = flatSpec(pack).find((l) => l.key === layer);
  if (!spec) return true;
  if (!spec.on && !print) return false;
  if (!spec.on) return false;
  if (spec.print === 'never' && print) return false;
  if (spec.print === 'only' && !print) return false;
  if (hidden.has(layer)) return false;
  const parent = pack.groups[layer]?.parent;
  if (parent && hidden.has(parent)) return spec.membership === 'all-on' ? false : null;
  return true;
}

function flatSpec(pack: PackFile) {
  const out: (PackFile['layers'][number] & { parent?: string })[] = [];
  const walk = (ls: PackFile['layers'], parent?: string): void => {
    for (const l of ls) {
      out.push({ ...l, ...(parent ? { parent } : {}) });
      walk(l.children ?? [], l.key);
    }
  };
  walk(pack.layers);
  return out;
}

const statesHiding = (groups: Groups, hidden: readonly string[]): Record<number, boolean> =>
  Object.fromEntries(hidden.map((k) => [groups[k]!.ocg, false]));

// ------------------------------------------------------------------ markups in engines

interface Scenario {
  name: string;
  hide: string[];
  print: boolean;
}

export async function checkMarkups(
  e: Engine,
  pj: Pdfjs | null,
  pack: PackFile,
  scenarios: Scenario[],
): Promise<MarkupRow[]> {
  const f = await facts(pack.bytes, pack.password);
  const rows: MarkupRow[] = [];
  const pages = [...new Set(pack.markups.map((m) => m.page))];
  for (const sc of scenarios) {
    const states = statesHiding(pack.groups, sc.hide);
    const copy = sc.hide.length
      ? await viewCopyBytes(pack.bytes, states, inflateStream, {
          auto: sc.print ? 'print' : 'drop',
        })
      : pack.bytes;
    for (const page of pages) {
      const H = f.heights[page]!;
      const engines: [string, () => Promise<[Raster, Raster]>][] = [
        [
          'PDFium',
          async () => [
            await pdfiumRaster(e, copy, page, SCALE, FPDF_ANNOT | (sc.print ? FPDF_PRINTING : 0)),
            await pdfiumRaster(e, copy, page, SCALE, sc.print ? FPDF_PRINTING : 0),
          ],
        ],
      ];
      if (!sc.print && hasPoppler())
        engines.push([
          'Poppler',
          () =>
            Promise.resolve([
              popplerRaster(copy, page, SCALE, true),
              popplerRaster(copy, page, SCALE, false),
            ]),
        ]);
      if (pj) {
        const hide = sc.hide.map((k) => pack.groups[k]!.ocg);
        const intent = sc.print ? 'print' : 'display';
        engines.push([
          `pdf.js ${pj.version}`,
          async () => [
            await pj.raster(pack.bytes, page, SCALE, { intent, annots: true, hide }),
            await pj.raster(pack.bytes, page, SCALE, { intent, annots: false, hide }),
          ],
        ]);
      }
      for (const [name, render] of engines) {
        const [withA, without] = await render();
        const onPage = pack.markups.filter((x) => x.page === page);
        for (const m of onPage) {
          const at = f.rects.get(m.nm);
          if (!at) continue;
          // Boxes of markups on other layers overlap some (a text box over a cutout): leave their pixels out.
          const others = onPage
            .filter((x) => x.nm !== m.nm && x.layer !== m.layer)
            .map((x) => f.rects.get(x.nm)?.rect)
            .filter((x): x is [number, number, number, number] => x !== undefined);
          rows.push({
            file: pack.file,
            engine: name,
            scenario: sc.name,
            nm: m.nm,
            kind: m.kind,
            layer: m.layer,
            expected: expectedShown(pack, m.layer, new Set(sc.hide), sc.print),
            shown: changedIn(withA, without, at.rect, H, others) > DRAWN,
          });
        }
      }
    }
  }
  return rows;
}

// ------------------------------------------------------------------ drawing layers (probes)

export async function checkProbes(
  e: Engine,
  pj: Pdfjs | null,
  file: string,
  bytes: Uint8Array,
  hiddenKeys: readonly string[],
  password = '',
): Promise<ProbeRow[]> {
  const f = layerFile(file);
  const rows: ProbeRow[] = [];
  const H = f.height;
  const expect = (key: string, print: boolean): boolean => {
    if (!key) return true;
    const l = f.layers.find((x) => x.key === key)!;
    if (hiddenKeys.includes(key)) return false;
    if (!l.on && !hiddenKeys.length) return false;
    if (!l.on) return false;
    if (print && l.print === 'never') return false;
    if (!print && l.print === 'only') return false;
    return true;
  };
  const renders: [string, boolean, () => Promise<Raster>][] = [
    ['PDFium', false, () => pdfiumRaster(e, bytes, 0, SCALE, FPDF_ANNOT, password)],
    ['PDFium', true, () => pdfiumRaster(e, bytes, 0, SCALE, FPDF_ANNOT | FPDF_PRINTING, password)],
  ];
  if (hasPoppler())
    renders.push([
      'Poppler',
      false,
      () => Promise.resolve(popplerRaster(bytes, 0, SCALE, true, password)),
    ]);
  if (pj) {
    renders.push([
      `pdf.js ${pj.version}`,
      false,
      () => pj.raster(bytes, 0, SCALE, { intent: 'display', annots: true, password }),
    ]);
    renders.push([
      `pdf.js ${pj.version}`,
      true,
      () => pj.raster(bytes, 0, SCALE, { intent: 'print', annots: true, password }),
    ]);
  }
  for (const [engine, print, render] of renders) {
    const r = await render();
    for (const p of f.probes)
      rows.push({
        file,
        engine,
        scenario: print ? 'print' : 'screen',
        layer: p.layer || '(no layer)',
        expected: expect(p.layer, print),
        shown: inked(pixelAt(r, p.at[0], p.at[1], H)),
      });
  }
  return rows;
}

/** pdf.js only: hiding a parent layer with the viewer's own switch; do its sub-layers' contents hide? */
export async function checkNested(
  pj: Pdfjs,
): Promise<{ parent: string; child: string; childShown: boolean }[]> {
  const f = layerFile('01_cad_plan_8_layers.pdf');
  const bytes = layerFileBytes(f.file);
  const out: { parent: string; child: string; childShown: boolean }[] = [];
  for (const parent of ['piping', 'elec']) {
    const p = f.layers.find((l) => l.key === parent)!;
    const r = await pj.raster(bytes, 0, SCALE, { intent: 'display', annots: true, hide: [p.id] });
    for (const c of f.layers.filter((l) => l.parent === parent)) {
      const probe = f.probes.find((x) => x.layer === c.key)!;
      out.push({
        parent: p.name,
        child: c.name,
        childShown: inked(pixelAt(r, probe.at[0], probe.at[1], f.height)),
      });
    }
  }
  return out;
}

// ------------------------------------------------------------------ saves elsewhere

export async function checkSaves(e: Engine, pack: PackFile): Promise<SaveRow[]> {
  const before = await facts(pack.bytes);
  const onLayer = pack.markups.filter((m) => m.layer).map((m) => m.nm);
  const hiddenNm = pack.markups.filter((m) => m.layer === 'hidden').map((m) => m.nm);
  const row = async (route: string, bytes: Uint8Array): Promise<SaveRow> => {
    const f = await facts(bytes);
    let hiddenStillHidden: boolean | null = null;
    if (hiddenNm.length) {
      const page = pack.markups.find((m) => m.nm === hiddenNm[0])!.page;
      const a = await pdfiumRaster(e, bytes, page, SCALE, FPDF_ANNOT);
      const b = await pdfiumRaster(e, bytes, page, SCALE, 0);
      const others = [...f.rects.entries()]
        .filter(([nm, x]) => x.page === page && !hiddenNm.includes(nm))
        .map(([, x]) => x.rect);
      hiddenStillHidden = hiddenNm.every((nm) => {
        const at = f.rects.get(nm);
        return at ? changedIn(a, b, at.rect, f.heights[page]!, others) <= DRAWN : false;
      });
    }
    return {
      route,
      markupsOnLayers: onLayer.filter((nm) => f.rects.get(nm)?.oc !== null && f.rects.has(nm))
        .length,
      of: onLayer.length,
      wrappedAppearances: f.wrapped,
      layersInFile: f.ocgs,
      orderKept: f.order === before.order,
      hiddenStillHidden,
      bytes: bytes.length,
    };
  };
  const rows: SaveRow[] = [await row('as written by the spike', pack.bytes)];

  // 1. Triya PDF itself: add a sticky note, Ctrl+S (the narrow incremental tail).
  {
    const doc = await open(e, pack.bytes);
    const args = [
      doc,
      doc.pages[0],
      {
        type: PdfAnnotationSubtype.TEXT,
        id: 's35-after-save',
        pageIndex: 0,
        rect: { origin: { x: 40, y: 40 }, size: { width: 24, height: 24 } },
        contents: 'Added after the layers were written',
        flags: ['print'],
        opacity: 1,
        author: 'Spike S35',
        created: new Date('2026-11-30T10:00:00Z'),
        color: '#FFD400',
      },
    ];
    await (
      e.native.createPageAnnotation.bind(e.native) as (...a: unknown[]) => {
        toPromise(): Promise<unknown>;
      }
    )(...args).toPromise();
    e.tracker.recordMutation('createPageAnnotation', args);
    const s = await save(e, doc, pack.bytes);
    rows.push(await row('Triya PDF: a note added, Ctrl+S (incremental)', s.bytes));
    // 2. A full rewrite by PDFium (Save Optimized; also what a PDFium-based editor writes).
    const full = saveWithFlags(e.mod, docPtrOf(e.native, doc.id), FPDF_NO_INCREMENTAL);
    rows.push(await row('PDFium full rewrite (FPDF_SaveAsCopy, no incremental)', full));
    await e.native.closeDocument(doc).toPromise();
    e.tracker.closed(doc.id);
  }
  // 3. qpdf: a full rewrite into object streams (another program's save).
  if (spawnSync('qpdf', ['--version']).status === 0) {
    const dir = mkdtempSync(join(tmpdir(), 's35-qpdf-'));
    writeFileSync(join(dir, 'in.pdf'), pack.bytes);
    spawnSync('qpdf', ['--object-streams=generate', join(dir, 'in.pdf'), join(dir, 'out.pdf')]);
    rows.push(
      await row(
        'qpdf rewrite into object streams',
        new Uint8Array(readFileSync(join(dir, 'out.pdf'))),
      ),
    );
  }
  return rows;
}

// ------------------------------------------------------------------ the app's annotation tiles

/**
 * The app draws markups on screen one by one (annotation tiles,
 * EPDF_RenderAnnotBitmap). Does a markup on a layer that is off in /D still
 * draw there? (If so, M15-05 filters markups by layer itself, which it must do
 * anyway for switches that are a view only.)
 */
export async function checkAnnotTiles(
  e: Engine,
  pack: PackFile,
): Promise<{ nm: string; layer: string | null; drawnPixels: number }[]> {
  const doc = await open(e, pack.bytes);
  const out: { nm: string; layer: string | null; drawnPixels: number }[] = [];
  try {
    const page = pack.markups.find((m) => m.layer === 'hidden')?.page ?? 0;
    const ref = acquirePage(e.native, doc.id, page);
    const h = doc.pages[page]!.size.height;
    const boxes = annotBoxes(e.mod, ref.pagePtr, { height: h, originX: 0, originY: 0 });
    ref.release();
    for (const m of pack.markups.filter(
      (x) => x.page === page && (x.layer === 'hidden' || x.layer === null || x.layer === 'markups'),
    )) {
      const b = boxes.find((x) => x.nm === m.nm);
      if (!b) continue;
      const w = Math.max(1, Math.round(b.x1 - b.x0));
      const hh = Math.max(1, Math.round(b.y1 - b.y0));
      const t = renderAnnotTile(e.mod, e.native, doc.id, boxes, {
        pageIndex: page,
        x: b.x0,
        y: b.y0,
        w: b.x1 - b.x0,
        h: b.y1 - b.y0,
        width: w,
        height: hh,
        exclude: boxes.filter((x) => x.nm !== m.nm).map((x) => x.nm),
      });
      let n = 0;
      if (t) for (let i = 3; i < t.data.length; i += 4) if ((t.data[i] ?? 0) > 40) n++;
      out.push({ nm: m.nm, layer: m.layer, drawnPixels: n });
    }
  } finally {
    await e.native.closeDocument(doc).toPromise();
    e.tracker.closed(doc.id);
  }
  return out;
}

// ------------------------------------------------------------------ the four ways (matrix)

export interface MatrixRow {
  how: string;
  layer: 'off in /D' | 'never print';
  pdfiumScreen: boolean;
  pdfiumPrint: boolean;
  poppler: boolean | null;
  pdfjsScreen: boolean | null;
  pdfjsPrint: boolean | null;
}

/** One red square per way of putting a markup on a layer, on a layer off in /D and one never printed. */
export async function checkMatrix(e: Engine, pj: Pdfjs | null): Promise<MatrixRow[]> {
  const doc = new Doc();
  const off = doc.w.add('<< /Type /OCG /Name (Off) >>');
  const np = doc.w.add(
    '<< /Type /OCG /Name (NoPrint) /Usage << /Print << /PrintState /OFF >> >> >>',
  );
  const ways: [string, (g: number) => { annot: string; form: string; wrap: boolean }][] = [
    ['/OC on the markup', (g) => ({ annot: `/OC ${String(g)} 0 R`, form: '', wrap: false })],
    [
      '/OC on its appearance form',
      (g) => ({ annot: '', form: `/OC ${String(g)} 0 R`, wrap: false }),
    ],
    [
      'appearance content in BDC',
      (g) => ({
        annot: '',
        form: `/Resources << /Properties << /L ${String(g)} 0 R >> >>`,
        wrap: true,
      }),
    ],
    [
      '/OC on the markup + appearance in BDC',
      (g) => ({
        annot: `/OC ${String(g)} 0 R`,
        form: `/Resources << /Properties << /L ${String(g)} 0 R >> >>`,
        wrap: true,
      }),
    ],
  ];
  const boxes: {
    how: string;
    layer: MatrixRow['layer'];
    rect: [number, number, number, number];
  }[] = [];
  doc.addPage({
    width: 600,
    height: 400,
    content: '',
    annots: (w, page) => {
      const out: number[] = [];
      ways.forEach(([how, v], i) => {
        for (const [row, g, layer] of [
          [0, off, 'off in /D'],
          [1, np, 'never print'],
        ] as const) {
          const x = 30 + i * 140;
          const y = 60 + row * 160;
          const s = v(g);
          const body = `1 0 0 rg ${String(x)} ${String(y)} 100 100 re f`;
          const ap = w.add({
            dict: `<< /Type /XObject /Subtype /Form /BBox [${String(x)} ${String(y)} ${String(x + 100)} ${String(y + 100)}] ${s.form} >>`,
            stream: s.wrap ? `/OC /L BDC ${body} EMC` : body,
          });
          out.push(
            w.add(
              `<< /Type /Annot /Subtype /Square /P ${String(page)} 0 R /Rect [${String(x)} ${String(y)} ${String(x + 100)} ${String(y + 100)}] /F 4 /C [1 0 0] /IC [1 0 0] ${s.annot} /AP << /N ${String(ap)} 0 R >> >>`,
            ),
          );
          boxes.push({ how, layer, rect: [x, y, x + 100, y + 100] });
        }
      });
      return out;
    },
  });
  const bytes = doc.finish(
    {
      title: 'S35 matrix',
      author: 'Spike S35',
      subject: 'S35',
      creationDate: 'D:20261130',
      modDate: 'D:20261130',
    },
    's35-matrix',
    `/OCProperties << /OCGs [${String(off)} 0 R ${String(np)} 0 R] /D << /OFF [${String(off)} 0 R] /AS [<< /Event /Print /OCGs [${String(np)} 0 R] /Category [/Print] >>] >> >>`,
  );
  const sc = await pdfiumRaster(e, bytes, 0, 1, FPDF_ANNOT);
  const pr = await pdfiumRaster(e, bytes, 0, 1, FPDF_ANNOT | FPDF_PRINTING);
  const no = await pdfiumRaster(e, bytes, 0, 1, 0);
  const pop = hasPoppler() ? popplerRaster(bytes, 0, 1, true) : null;
  const popNo = hasPoppler() ? popplerRaster(bytes, 0, 1, false) : null;
  const js = pj ? await pj.raster(bytes, 0, 1, { intent: 'display', annots: true }) : null;
  const jp = pj ? await pj.raster(bytes, 0, 1, { intent: 'print', annots: true }) : null;
  const jn = pj ? await pj.raster(bytes, 0, 1, { intent: 'display', annots: false }) : null;
  const drawn = (a: Raster, b: Raster, r: [number, number, number, number]): boolean =>
    changedIn(a, b, r, 400) > 100;
  return boxes.map((b) => ({
    how: b.how,
    layer: b.layer,
    pdfiumScreen: drawn(sc, no, b.rect),
    pdfiumPrint: drawn(pr, no, b.rect),
    poppler: pop && popNo ? drawn(pop, popNo, b.rect) : null,
    pdfjsScreen: js && jn ? drawn(js, jn, b.rect) : null,
    pdfjsPrint: jp && jn ? drawn(jp, jn, b.rect) : null,
  }));
}
