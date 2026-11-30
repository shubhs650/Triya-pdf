// Spike S36 (M15-02): the owner packs, built on the app's own engine (PDFium,
// SaveTracker, the comment-font pipeline) from the page corpus. Each change is
// one applyObjects (one undo step in the app) and each pack ends with real
// Ctrl+S revisions, so the files are what the app would save.
import { logoPixels, pageBytes, pagesManifest } from '../../e2e/fixtures/page-corpus/index.ts';
import { PdfReader, inflateStream } from '../../src/model/pdf/reader.ts';
import type { Engine } from '../s34-measure-markups/engine.ts';
import type { Edit } from './edit.ts';
import { importAsLayer, moveImport, type ImportRequest } from './importLayer.ts';
import { setPageLabels } from './labels.ts';
import { applyMarks, readMarks, type MarkSpec } from './marks.ts';
import { Session, type SaveResult } from './session.ts';

export const NOW = 'D:20261130120000Z';
export const FILES = {
  sheetSet: '01_sheet_set_A3_6_sheets.pdf',
  overlay: '02_overlay_source_4_layers.pdf',
  letterhead: '03_letterhead_A4.pdf',
  turned: '04_turned_and_cropped_targets.pdf',
  labels: '05_existing_page_labels.pdf',
  layered: '06_target_with_2_layers.pdf',
} as const;

export interface Step {
  name: string;
  /** Objects the change handed to the Render worker. */
  objects: number;
  ms: { build: number; apply: number };
}

export interface Saved {
  name: string;
  tail: number;
  written: number[];
}

export interface Pack {
  file: string;
  bytes: Uint8Array;
  /** The original file (the target before any change). */
  original: Uint8Array;
  steps: Step[];
  saves: Saved[];
  expect: Record<string, unknown>;
}

let srcSeq = 0;

/** A source file open in the Work worker's PDFium, and read by our object layer. */
async function source(e: Engine, file: string): Promise<{ id: string; reader: PdfReader }> {
  const bytes = pageBytes(file);
  const id = `s36-src-${String(++srcSeq)}`;
  await e.native.openDocumentBuffer({ id, content: bytes.slice().buffer }, {}).toPromise();
  return { id, reader: await PdfReader.open(bytes, inflateStream) };
}

const base = (
  src: { id: string; reader: PdfReader },
  over: Partial<ImportRequest> & Pick<ImportRequest, 'targets' | 'layerName' | 'id'>,
): ImportRequest => ({
  sourceId: src.id,
  sourceReader: src.reader,
  sourcePages: [0],
  z: 'front',
  opacity: 1,
  tint: null,
  now: NOW,
  ...over,
});

async function step<T>(
  s: Session,
  steps: Step[],
  name: string,
  build: (e: Edit) => Promise<T>,
): Promise<T> {
  const r = await s.change(build);
  steps.push({ name, objects: r.objects, ms: r.ms });
  return r.result;
}

const keep = (saves: Saved[], name: string, r: SaveResult): void => {
  saves.push({ name, tail: r.tail, written: r.written });
};

/** Pack 1: imports on the sheet set: in front with source layers, behind with opacity and tint, then a move. */
export async function packImport(e: Engine): Promise<Pack> {
  const original = pageBytes(FILES.sheetSet);
  const s = await Session.open(e, original);
  const steps: Step[] = [];
  const saves: Saved[] = [];
  const overlay = await source(e, FILES.overlay);
  const letter = await source(e, FILES.letterhead);
  await step(s, steps, 'import S-501 in front of pages 2-4 (4 source layers)', (ed) =>
    importAsLayer(
      e,
      ed,
      base(overlay, {
        targets: [1, 2, 3].map((page) => ({ page, source: 0 })),
        layerName: 'Structural overlay S-501',
        id: 'imp-overlay',
      }),
    ),
  );
  await step(s, steps, 'import the letterhead behind page 1 (35 %, orange tint)', (ed) =>
    importAsLayer(
      e,
      ed,
      base(letter, {
        targets: [{ page: 0, source: 0, place: { cx: 330, cy: 421, scale: 0.9, rotation: 0 } }],
        z: 'behind',
        opacity: 0.35,
        tint: [230, 115, 13],
        layerName: 'Letterhead (behind, 35 %)',
        id: 'imp-letterhead',
      }),
    ),
  );
  await step(
    s,
    steps,
    'import the turned source page behind page 5 (green, turned 90°, half size, 60 %)',
    (ed) =>
      importAsLayer(
        e,
        ed,
        base(overlay, {
          sourcePages: [1],
          targets: [{ page: 4, source: 0, place: { cx: 450, cy: 420, scale: 0.5, rotation: 90 } }],
          z: 'behind',
          opacity: 0.6,
          tint: [26, 153, 51],
          layerName: 'Turned overlay (behind, green)',
          id: 'imp-turned',
        }),
      ),
  );
  keep(saves, 'Ctrl+S after the three imports', await s.save());
  await step(s, steps, 'move or resize: page 3 import to 60 %, turned 10°', (ed) =>
    moveImport(ed, 2, 'imp-overlay', { cx: 520, cy: 400, scale: 0.6, rotation: 10 }, NOW),
  );
  const last = await s.save();
  keep(saves, 'Ctrl+S after the move', last);
  await s.close();
  return {
    file: 'S36_1_import_as_layer.pdf',
    bytes: last.bytes,
    original,
    steps,
    saves,
    expect: { importsOnPage: [1, 1, 1, 1, 1, 0], layersAdded: 3, sublayers: 4 },
  };
}

/** Pack 2: placement follows the page as displayed (a /Rotate 90 page, an offset /CropBox), and joins existing layers. */
export async function packTurned(e: Engine): Promise<Pack> {
  const original = pageBytes(FILES.turned);
  const s = await Session.open(e, original);
  const steps: Step[] = [];
  const saves: Saved[] = [];
  const overlay = await source(e, FILES.overlay);
  const letter = await source(e, FILES.letterhead);
  // A3 landscape as displayed on both pages (1190.55 × 841.89); the A4 letterhead at 60 %, 40 pt in.
  const top = { cx: 40 + (0.6 * 595.28) / 2, cy: 40 + (0.6 * 841.89) / 2, scale: 0.6, rotation: 0 };
  await step(s, steps, 'letterhead in front, top-left as displayed, both pages', (ed) =>
    importAsLayer(
      e,
      ed,
      base(letter, {
        targets: [0, 1].map((page) => ({ page, source: 0, place: { ...top } })),
        layerName: 'Letterhead top-left',
        id: 'imp-top',
      }),
    ),
  );
  await step(s, steps, 'S-501 in front, centred at half size, red tint, both pages', (ed) =>
    importAsLayer(
      e,
      ed,
      base(overlay, {
        targets: [0, 1].map((page) => ({
          page,
          source: 0,
          place: { cx: 595.3, cy: 420.9, scale: 0.5, rotation: 0 },
        })),
        tint: [217, 26, 26],
        layerName: 'S-501 centred, half size',
        id: 'imp-centre',
      }),
    ),
  );
  const last = await s.save();
  keep(saves, 'Ctrl+S', last);
  await s.close();
  return {
    file: 'S36_2_import_turned_and_cropped.pdf',
    bytes: last.bytes,
    original,
    steps,
    saves,
    expect: {},
  };
}

export const SHEETS_01 = (): string[] =>
  pagesManifest()
    .files.find((f) => f.file === FILES.sheetSet)
    ?.pages.map((p) => p.drawingNo ?? '') ?? [];

export const MARKS: MarkSpec[] = [
  {
    id: 'header',
    name: 'Header',
    kind: 'Header',
    text: 'Triya PDF page corpus · Issued for review',
    spot: 'top-centre',
    family: 'inter',
    size: 9,
    colour: [0.1, 0.3, 0.75],
    opacity: 1,
    usage: 'both',
    margin: 3,
  },
  {
    id: 'footer',
    name: 'Footer (sheet and page numbers)',
    kind: 'Footer',
    text: 'Sheet {sheet} · Page {page} of {total} · {date} · {file}',
    spot: 'bottom-centre',
    family: 'inter',
    size: 8,
    colour: [0, 0, 0],
    opacity: 1,
    usage: 'both',
    margin: 3,
  },
  {
    id: 'logo',
    name: 'Logo',
    kind: 'Header',
    image: { pixels: logoPixels(), width: 24, height: 24, imageWidth: 22 },
    spot: 'top-left',
    family: 'inter',
    size: 9,
    colour: [0, 0, 0],
    opacity: 1,
    usage: 'both',
    margin: 3,
  },
  {
    id: 'draft',
    name: 'Watermark DRAFT',
    kind: 'Watermark',
    text: 'DRAFT',
    spot: 'diagonal',
    family: 'inter',
    size: 160,
    colour: [0.85, 0.1, 0.1],
    opacity: 0.15,
    usage: 'both',
    margin: 0,
  },
  {
    id: 'print',
    name: 'Print only',
    kind: 'Watermark',
    text: 'CONTROLLED COPY - PRINT ONLY',
    spot: 'top-right',
    family: 'inter',
    size: 11,
    colour: [0.55, 0, 0.55],
    opacity: 1,
    usage: 'print',
    margin: 40,
  },
  {
    id: 'screen',
    name: 'Screen only',
    kind: 'Watermark',
    text: 'SCREEN ONLY - NOT PRINTED',
    spot: 'top-left',
    family: 'inter',
    size: 11,
    colour: [0, 0.5, 0.2],
    opacity: 1,
    usage: 'screen',
    margin: 40,
  },
];

/** Pack 3: page marks with fields on a labelled set, then a page delete and an insert (fields and labels follow). */
export async function packMarks(e: Engine): Promise<Pack & { labels: (string | null)[][] }> {
  const original = pageBytes(FILES.sheetSet);
  const s = await Session.open(e, original);
  const steps: Step[] = [];
  const saves: Saved[] = [];
  let sheets = SHEETS_01();
  const labels: (string | null)[][] = [];
  const fields = () => ({ sheets, date: '2026-11-30', file: 'S36_3_page_marks.pdf' });
  await step(s, steps, 'sheet numbers as page labels + page marks', async (ed) => {
    await setPageLabels(ed, sheets);
    return applyMarks(ed, e.faces, MARKS, fields(), NOW);
  });
  labels.push(s.labels());
  keep(saves, 'Ctrl+S after the marks', await s.save());
  // Delete P-102 (page 3): labels and fields follow in the same undo step.
  s.deletePages([2]);
  labels.push(s.labels());
  sheets = sheets.filter((_, i) => i !== 2);
  await step(s, steps, 'after deleting page 3: labels written again, marks updated', async (ed) => {
    await setPageLabels(ed, sheets);
    const ex = await readMarks(ed);
    return applyMarks(ed, e.faces, MARKS, fields(), NOW, ex ?? undefined);
  });
  labels.push(s.labels());
  keep(saves, 'Ctrl+S after the delete', await s.save());
  s.insertBlank(sheets.length, 1190.551, 841.89);
  sheets = [...sheets, 'SK-001'];
  await step(
    s,
    steps,
    'after inserting a blank page at the end: labels and marks again',
    async (ed) => {
      await setPageLabels(ed, sheets);
      const ex = await readMarks(ed);
      return applyMarks(ed, e.faces, MARKS, fields(), NOW, ex ?? undefined);
    },
  );
  labels.push(s.labels());
  const last = await s.save();
  keep(saves, 'Ctrl+S after the insert', last);
  await s.close();
  return {
    file: 'S36_3_page_marks.pdf',
    bytes: last.bytes,
    original,
    steps,
    saves,
    labels,
    expect: { sheets },
  };
}

/** Pack 4: page labels only, written by our number-tree writer (one range for P-101…P-103). */
export async function packLabels(e: Engine): Promise<Pack & { labels: (string | null)[] }> {
  const original = pageBytes(FILES.sheetSet);
  const s = await Session.open(e, original);
  const steps: Step[] = [];
  const saves: Saved[] = [];
  const want = ['Cover', ...SHEETS_01().slice(1)];
  await step(s, steps, 'page labels', (ed) => setPageLabels(ed, want));
  const labels = s.labels();
  const last = await s.save();
  keep(saves, 'Ctrl+S', last);
  await s.close();
  return {
    file: 'S36_4_page_labels.pdf',
    bytes: last.bytes,
    original,
    steps,
    saves,
    labels,
    expect: { labels: want },
  };
}

/** Joining existing layers: an import onto a target that has two layers of its own (checked, not a pack). */
export async function joinLayers(e: Engine): Promise<{ bytes: Uint8Array; original: Uint8Array }> {
  const original = pageBytes(FILES.layered);
  const s = await Session.open(e, original);
  const overlay = await source(e, FILES.overlay);
  await s.change((ed) =>
    importAsLayer(
      e,
      ed,
      base(overlay, { targets: [{ page: 0, source: 0 }], layerName: 'Overlay', id: 'imp-join' }),
    ),
  );
  const last = await s.save();
  await s.close();
  return { bytes: last.bytes, original };
}
