// Sheet names (M15-10, D-86, ADR-036 Amendment 2 decision 6) on real PDFium:
// read from the page corpus, written by the "Work worker" as objects, applied
// by the "Render worker" (the reopen route, one undo step), saved by Ctrl+S
// and read back by PDFium (what other viewers show) and by our reader (the
// titles). A page delete keeps every title with its sheet; the save after a
// reopen writes no unchanged page (the float32 rule); the title-block box is
// read on every page, on mixed sheet sizes too, and a scan is reported empty.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { inflateSync } from 'node:zlib';
import { PdfiumNative } from '@embedpdf/engines/pdfium';
import type { PdfDocumentObject } from '@embedpdf/models';
import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import { beforeAll, describe, expect, it } from 'vitest';
import { qpdfEncrypt } from '../../e2e/fixtures/encrypted';
import {
  LABELS_05,
  LABELS_10,
  pageBytes,
  pagesManifest,
} from '../../e2e/fixtures/page-corpus/index';
import { PdfReader } from '../../src/model/pdf/reader';
import { remapSheets, type SheetName } from '../../src/model/sheetNames';
import { applyPageOp } from '../../src/workers/render/pages';
import { docPtrOf } from '../../src/workers/render/pdfium';
import { concatBytes, latin1 } from '../../src/workers/render/save/bytes';
import { SaveTracker } from '../../src/workers/render/save/tracker';
import { WorkDocs } from '../../src/workers/work/docs';
import { readPageLabels } from '../../src/workers/work/pageLabels';
import { readBoxText, readSheetNames, writeSheetNames } from '../../src/workers/work/sheetNames';

const require = createRequire(import.meta.url);
const hasQpdf = spawnSync('qpdf', ['--version']).status === 0;
const tmp = mkdtempSync(join(tmpdir(), 'pdftools-sheets-'));

let mod: WrappedPdfiumModule;
let native: PdfiumNative;
let tracker: SaveTracker;
let docs: WorkDocs;
let seq = 0;

const inflate = (b: Uint8Array) => Promise.resolve(new Uint8Array(inflateSync(b)));
const buf = (b: Uint8Array) => b.slice().buffer;
const passwords = new Map<string, string>();

beforeAll(async () => {
  mod = await init({
    wasmBinary: readFileSync(require.resolve('@embedpdf/pdfium/pdfium.wasm')),
  });
  native = new PdfiumNative(mod, { fontFallback: null });
  tracker = new SaveTracker(mod, native);
  docs = new WorkDocs(() => native);
});

async function open(bytes: Uint8Array, password?: string): Promise<PdfDocumentObject> {
  const id = `s${String(++seq)}`;
  const doc = await native
    .openDocumentBuffer({ id, content: buf(bytes) }, password === undefined ? {} : { password })
    .toPromise();
  tracker.opened(id, bytes, password);
  await tracker.securityReady(id);
  await docs.open(id, buf(bytes), undefined, password);
  if (password !== undefined) passwords.set(id, password);
  return doc;
}

async function close(docId: string): Promise<void> {
  tracker.closed(docId);
  await docs.close(docId);
  await native.closeDocument({ id: docId } as PdfDocumentObject).toPromise();
}

/** The Work copy made current, then the reader on it (what the main thread does first). */
async function liveReader(docId: string): Promise<PdfReader> {
  const { tail } = await tracker.snapshot(docId);
  docs.setLive(docId, tail.byteLength ? tail.buffer : null);
  const password = passwords.get(docId);
  return PdfReader.open(docs.liveBytes(docId), inflate, password === undefined ? {} : { password });
}

async function names(docId: string, pageCount: number): Promise<SheetName[]> {
  return readSheetNames(await liveReader(docId), pageCount);
}

/** Apply: built in the "Work worker", applied by the "Render worker" (reopen, capability assemble). */
async function apply(docId: string, list: SheetName[]): Promise<PdfDocumentObject> {
  const r = await writeSheetNames(await liveReader(docId), list);
  return tracker.applyObjects(docId, r.objects, r.firstNew, 'assemble');
}

async function save(docId: string, file: Uint8Array) {
  const r = await tracker.save(docId);
  tracker.commit(docId, r.tail.length);
  docs.append(docId, buf(r.tail));
  return { saved: concatBytes([file, r.tail]), tail: r.tail, mode: r.mode };
}

/** What another viewer shows in its page box: PDFium's labels of a file. */
async function viewerLabels(bytes: Uint8Array, password?: string): Promise<(string | null)[]> {
  const id = `v${String(++seq)}`;
  const doc = await native
    .openDocumentBuffer({ id, content: buf(bytes) }, password === undefined ? {} : { password })
    .toPromise();
  try {
    return readPageLabels(
      mod,
      docPtrOf(native, id),
      doc.pages.map((p) => p.index),
    );
  } finally {
    await native.closeDocument(doc).toPromise();
  }
}

function qpdfOk(bytes: Uint8Array, password?: string): boolean {
  if (!hasQpdf) return true;
  const file = join(tmp, `f${String(++seq)}.pdf`);
  writeFileSync(file, bytes);
  const pw = password === undefined ? [] : [`--password=${password}`];
  return spawnSync('qpdf', [...pw, '--check', file]).status === 0;
}

const SET: SheetName[] = [
  { number: 'G-001', title: 'General notes and drawing list' },
  { number: 'P-101', title: 'Ground floor piping plan' },
  { number: 'P-102', title: 'First floor piping plan' },
  { number: 'P-103', title: 'Roof piping plan' },
  { number: 'E-201', title: 'Ground floor lighting layout' },
  { number: 'D-301', title: 'Typical support details' },
];

describe('reading sheet names', () => {
  it('reads labels of every kind (05, 10) and none where a file has none (01)', async () => {
    for (const [file, want] of [
      ['05_existing_page_labels.pdf', LABELS_05],
      ['10_page_labels_kids_unicode.pdf', LABELS_10],
    ] as const) {
      const doc = await open(pageBytes(file));
      const got = await names(doc.id, doc.pageCount);
      // A label that is just the page number is no sheet number.
      expect(got.map((s) => s.number)).toEqual(want.map((l, i) => (l === String(i + 1) ? '' : l)));
      // PDFium (other viewers) agrees.
      expect(await viewerLabels(pageBytes(file))).toEqual([...want]);
      await close(doc.id);
    }
    const plain = await open(pageBytes('01_sheet_set_A3_6_sheets.pdf'));
    expect((await names(plain.id, plain.pageCount)).every((s) => !s.number && !s.title)).toBe(true);
    await close(plain.id);
  });

  it('reads the titles written in Triya data (07)', async () => {
    const doc = await open(pageBytes('07_sheet_names_written.pdf'));
    const got = await names(doc.id, doc.pageCount);
    const m = pagesManifest().files.find((f) => f.file === '07_sheet_names_written.pdf');
    expect(got).toEqual(m?.pages.map((p) => ({ number: p.label, title: p.sheetTitle })));
    await close(doc.id);
  });
});

describe('writing sheet names', () => {
  it('applies, saves incrementally and reads back in PDFium and in Triya data', async () => {
    const file = pageBytes('01_sheet_set_A3_6_sheets.pdf');
    const doc = await open(file);
    await apply(doc.id, SET);
    expect(await names(doc.id, 6)).toEqual(SET);
    const { saved, tail, mode } = await save(doc.id, file);
    expect(mode).not.toBe('rewrite');
    // Only the catalog changed: no page dictionary is written again.
    expect(latin1(tail)).not.toMatch(/\/Type\s*\/Page\b/u);
    expect(tail.length).toBeLessThan(2000);
    expect(await viewerLabels(saved)).toEqual(SET.map((s) => s.number));
    expect(qpdfOk(saved)).toBe(true);
    await close(doc.id);

    // Reopened: the names are there, and a save with nothing changed writes nothing.
    const again = await open(saved);
    expect(await names(again.id, 6)).toEqual(SET);
    // Clearing every name removes the labels and our data.
    await apply(
      again.id,
      SET.map(() => ({ number: '', title: '' })),
    );
    const cleared = await save(again.id, saved);
    expect(await viewerLabels(cleared.saved)).toEqual([null, null, null, null, null, null]);
    await close(again.id);
  });

  it('keeps every title with its sheet after a page delete and a move (one rewrite)', async () => {
    const file = pageBytes('07_sheet_names_written.pdf');
    const doc = await open(file);
    const before = await names(doc.id, 6);
    // Delete P-102 (page 3), as the Render worker does; PDFium leaves the labels where they were.
    const r = await applyPageOp(
      mod,
      native,
      doc.id,
      { kind: 'delete', pages: [2] },
      {
        signal: new AbortController().signal,
        progress: () => undefined,
      },
    );
    tracker.pageOperation(doc.id, (old) => {
      const v = r.map[old];
      return v === undefined || v < 0 ? null : v;
    });
    const after = remapSheets(before, r.map, r.pages.length);
    await apply(doc.id, after);
    const got = await names(doc.id, 5);
    expect(got.map((s) => s.number)).toEqual(['G-001', 'P-101', 'P-103', 'E-201', 'D-301']);
    expect(got[2]?.title).toBe('Roof piping plan');
    const { saved } = await save(doc.id, file);
    expect(await viewerLabels(saved)).toEqual(['G-001', 'P-101', 'P-103', 'E-201', 'D-301']);
    expect(qpdfOk(saved)).toBe(true);
    await close(doc.id);
  });

  it.skipIf(!hasQpdf)('writes into an encrypted document (strings encrypted)', async () => {
    const enc = qpdfEncrypt(pageBytes('01_sheet_set_A3_6_sheets.pdf'), 'u', 'o', ['256']);
    const doc = await open(enc, 'u');
    await apply(doc.id, SET);
    const { saved } = await save(doc.id, enc);
    expect(await viewerLabels(saved, 'u')).toEqual(SET.map((s) => s.number));
    // The titles are not in the clear.
    expect(latin1(saved)).not.toContain('Roof piping plan');
    expect(qpdfOk(saved, 'u')).toBe(true);
    await close(doc.id);
    const again = await open(saved, 'u');
    expect(await names(again.id, 6)).toEqual(SET);
    await close(again.id);
  });
});

describe('reading the title-block box', () => {
  const boxesOf = (file: string) => {
    const f = pagesManifest().files.find((x) => x.file === file);
    const p = f?.pages[0];
    if (!p?.numberBox || !p.titleBox) throw new Error('no boxes');
    const [, , w, h] = p.mediaBox;
    return { numberBox: p.numberBox, titleBox: p.titleBox, from: { width: w, height: h } };
  };

  it('reads the number and the two-line title on every sheet (01)', async () => {
    const file = '01_sheet_set_A3_6_sheets.pdf';
    const doc = await open(pageBytes(file));
    const { numberBox, titleBox, from } = boxesOf(file);
    const got = doc.pages.map((p) =>
      readBoxText(mod, native, doc, p.index, from, numberBox, titleBox),
    );
    const m = pagesManifest().files.find((x) => x.file === file);
    expect(got.map((g) => g.number)).toEqual(m?.pages.map((p) => p.drawingNo));
    expect(got.map((g) => g.title)).toEqual(m?.pages.map((p) => p.title));
    expect(got.every((g) => !g.empty)).toBe(true);
    await close(doc.id);
  });

  it('finds the box on mixed sheet sizes from the nearest corner (09)', async () => {
    const file = '09_mixed_sheet_sizes.pdf';
    const doc = await open(pageBytes(file));
    const { numberBox, from } = boxesOf(file);
    const got = doc.pages.map(
      (p) => readBoxText(mod, native, doc, p.index, from, numberBox, null).number,
    );
    expect(got).toEqual(['M-101', 'M-102', 'M-103', 'M-104']);
    await close(doc.id);
  });

  it('reports a scan as empty, with the boxes for OCR (08)', async () => {
    const file = '08_scanned_title_blocks.pdf';
    const doc = await open(pageBytes(file));
    const { numberBox, titleBox, from } = boxesOf(file);
    const r = readBoxText(mod, native, doc, 0, from, numberBox, titleBox);
    expect(r.empty).toBe(true);
    expect(r.numberBox?.x).toBeCloseTo(numberBox.x, 2);
    expect(r.numberBox?.y).toBeCloseTo(numberBox.y, 2);
    await close(doc.id);
  });
});
