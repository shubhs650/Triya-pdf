// Spike S35 (M15-01, D-80, D-69): drawing layer switches on screen, measured.
// One view copy per document serves layers and Thin Lines together
// (viewCopy.ts); print and Print-Ready draw from a print copy that the Work
// worker builds from its live bytes (viewPatch with auto 'print').
//
// Measured on the 500-page layered contract and the 60 MB layered drawing of
// the layer corpus (both made at test time), against today's comparison route
// (a whole second buffer with the patch appended, opened as a new document).
/* eslint-disable @typescript-eslint/no-non-null-assertion -- corpus and pack entries known to exist (spike code) */
import { readFileSync } from 'node:fs';
import type { PdfDocumentObject, Rect } from '@embedpdf/models';
import { PdfAnnotationSubtype } from '@embedpdf/models';
import { bigDrawingPath, layeredContractPath } from '../../e2e/fixtures/layer-corpus/index.ts';
import { bigLayeredDrawing, layeredContract } from '../../e2e/fixtures/layer-corpus/files.ts';
import { inflateStream } from '../../src/model/pdf/reader.ts';
import { layerCopy } from '../../src/workers/shared/layerCopy.ts';
import { open, type Engine } from '../s34-measure-markups/engine.ts';
import { ViewCopies } from './viewCopy.ts';
import { viewCopyBytes } from './viewPatch.ts';
import {
  FPDF_ANNOT,
  FPDF_PRINTING,
  inked,
  pdfiumRaster,
  pdfiumRasterOpen,
  pixelAt,
} from './viewers.ts';

const wasmBytes = (e: Engine): number =>
  (e.mod.pdfium.wasmExports as unknown as { memory: WebAssembly.Memory }).memory.buffer.byteLength;

export interface RouteResult {
  fixture: string;
  fileMb: number;
  pages: number;
  hidden: string[];
  documentOpenMs: number;
  /** The view copy (one route): times and what it adds. */
  copy: { sliceMs: number; patchMs: number; openMs: number; patchBytes: number; totalMs: number };
  firstTileMs: { document: number; copy: number };
  /** WASM heap growth: opening the copy and drawing its first page, vs today's whole second buffer. */
  heapGrowthMb: { viewCopy: number; secondBuffer: number };
  probesRight: boolean;
  probeDetail: string;
  /** Layers and Thin Lines together: one copy, pages walked, tile time. */
  thinAndLayers: {
    copiesOpen: number;
    walkedPages: number;
    thinnedPaths: number;
    tileMs: number;
    probesRight: boolean;
  };
  /** After a change in the document (PDFium's section), the patch over opened bytes + section. */
  afterChange: {
    /** PDFium's whole incremental section (Thin Lines today) and the copy's total time with it. */
    wholeSectionBytes: number;
    wholeMs: number;
    /** The save tracker's narrow tail instead, and the total time with it. */
    narrowTailBytes: number;
    narrowMs: number;
    patchMs: number;
    openMs: number;
    probesRight: boolean;
    noteKept: boolean;
  };
  /** Print copy (Work worker): patch time, and never-print and hidden layers left out of print. */
  print: { patchMs: number; probesRight: boolean; detail: string };
}

const TILE = 512;

async function tileMs(e: Engine, doc: PdfDocumentObject, pageIndex: number): Promise<number> {
  const page = doc.pages[pageIndex]!;
  const scale = Math.min(2, (TILE * 2) / page.size.width);
  const rect: Rect = {
    origin: {
      x: page.size.width / 2 - TILE / scale / 2,
      y: page.size.height / 2 - TILE / scale / 2,
    },
    size: { width: TILE / scale, height: TILE / scale },
  };
  const t = performance.now();
  await e.native.renderPageRect(doc, page, rect, { scaleFactor: scale, dpr: 1 }).toPromise();
  return performance.now() - t;
}

export async function measureRoute(e: Engine, which: 'contract' | 'big'): Promise<RouteResult> {
  const path = which === 'contract' ? layeredContractPath() : bigDrawingPath();
  const meta = which === 'contract' ? layeredContract(1) : bigLayeredDrawing(1);
  const bytes = new Uint8Array(readFileSync(path));
  const hideKeys = which === 'contract' ? ['red'] : ['raster', 'walls'];
  const layers = meta.layers;
  const probes = meta.probes;
  const states: Record<number, boolean> = {};
  for (const k of hideKeys) states[layers.find((l) => l.key === k)!.id] = false;
  const pageIndex = which === 'contract' ? 249 : 0;

  let t = performance.now();
  const doc = await open(e, bytes);
  const documentOpenMs = performance.now() - t;
  const docTile = await tileMs(e, doc, pageIndex);
  const heap0 = wasmBytes(e);
  let useNarrow = false;
  const copies = new ViewCopies(e.mod, e.native, {
    openedLength: (id) => e.tracker.openedLength(id),
    password: (id) => e.tracker.copyPassword(id),
    narrowTail: (id) => (useNarrow ? e.tracker.snapshotTail(id) : null),
  });
  t = performance.now();
  const copy = await copies.prepare(doc.id, { layers: states, thin: false });
  const totalMs = performance.now() - t;
  if (!copy) throw new Error('no copy');
  const copyDoc = { ...doc, id: copy.id };
  const copyTile = await tileMs(e, copyDoc, pageIndex);
  const heapCopy = wasmBytes(e) - heap0;

  const H = doc.pages[pageIndex]!.size.height;
  const probeCheck = (
    r: ReturnType<typeof pdfiumRasterOpen>,
    print: boolean,
    hidden: string[],
  ): { ok: boolean; detail: string } => {
    const parts: string[] = [];
    let ok = true;
    for (const p of probes) {
      const l = layers.find((x) => x.key === p.layer);
      const want = !(hidden.includes(p.layer) || (print && l?.print === 'never'));
      const got = inked(pixelAt(r, p.at[0], p.at[1], H));
      if (want !== got) ok = false;
      parts.push(`${p.layer || '-'}:${got ? 'on' : 'off'}`);
    }
    return { ok, detail: parts.join(' ') };
  };
  // The big drawing's raster and services cover some legend swatches: check the plan's own layers there.
  const probeScale = which === 'contract' ? 1 : 0.25;
  const view = probeCheck(pdfiumRasterOpen(e, copy.id, pageIndex, probeScale, 0), false, hideKeys);

  // Layers and Thin Lines together: one copy, pages walked as they load.
  t = performance.now();
  await copies.prepare(doc.id, { layers: states, thin: true });
  const held = copies.page(doc.id, pageIndex);
  const thinCopyDoc = { ...doc, id: held.docId };
  const thinTile = await tileMs(e, thinCopyDoc, pageIndex);
  const thinProbe = probeCheck(
    pdfiumRasterOpen(e, held.docId, pageIndex, probeScale, 0),
    false,
    hideKeys,
  );
  held.release();

  // Today's comparison route: the whole file again plus the patch, as a second buffer.
  const heap1 = wasmBytes(e);
  const second = await layerCopy(bytes, states, inflateStream);
  const secondDoc = await e.native
    .openDocumentBuffer({ id: `${doc.id}-second`, content: second.buffer }, {})
    .toPromise();
  await tileMs(e, secondDoc, pageIndex);
  const heapSecond = wasmBytes(e) - heap1;
  await e.native.closeDocument(secondDoc).toPromise();

  // A change in the document: a note added (PDFium's section), then the view copy again.
  const args = [
    doc,
    doc.pages[pageIndex],
    {
      type: PdfAnnotationSubtype.TEXT,
      id: 's35-route-note',
      pageIndex,
      rect: { origin: { x: 30, y: 30 }, size: { width: 24, height: 24 } },
      contents: 'A change',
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
  copies.contentChanged(doc.id);
  await copies.prepare(doc.id, { layers: {}, thin: false });
  t = performance.now();
  const changedWhole = await copies.prepare(doc.id, { layers: states, thin: false });
  const wholeMs = performance.now() - t;
  const wholeBytes = changedWhole!.times.sectionBytes;
  // The same with the save tracker's narrow tail in place of PDFium's whole section.
  useNarrow = true;
  await copies.prepare(doc.id, { layers: {}, thin: false });
  t = performance.now();
  const changed = await copies.prepare(doc.id, { layers: states, thin: false });
  const narrowMs = performance.now() - t;
  const changedProbe = probeCheck(
    pdfiumRasterOpen(e, changed!.id, pageIndex, probeScale, 0),
    false,
    hideKeys,
  );
  // The copy carries the note (drawn with FPDF_ANNOT) since the section holds it.
  const withNote = pdfiumRasterOpen(e, changed!.id, pageIndex, 1, FPDF_ANNOT);
  const noteKept = inked(pixelAt(withNote, 42, H - 42, H));

  // Print copy (Work worker): its live bytes plus the patch that keeps print events.
  t = performance.now();
  const printBytes = await viewCopyBytes(bytes, states, inflateStream, { auto: 'print' });
  const printPatchMs = performance.now() - t;
  const printed = probeCheck(
    await pdfiumRaster(e, printBytes, pageIndex, probeScale, FPDF_ANNOT | FPDF_PRINTING),
    true,
    hideKeys,
  );

  await copies.closeAll();
  await e.native.closeDocument(doc).toPromise();
  e.tracker.closed(doc.id);
  return {
    fixture: which === 'contract' ? '06 500-page layered contract' : '07 large layered drawing',
    fileMb: bytes.length / 1e6,
    pages: doc.pages.length,
    hidden: hideKeys.map((k) => layers.find((l) => l.key === k)!.name),
    documentOpenMs,
    copy: {
      sliceMs: copy.times.sliceMs,
      patchMs: copy.times.patchMs,
      openMs: copy.times.openMs,
      patchBytes: copy.times.patchBytes,
      totalMs,
    },
    firstTileMs: { document: docTile, copy: copyTile },
    heapGrowthMb: { viewCopy: heapCopy / 1e6, secondBuffer: heapSecond / 1e6 },
    probesRight: view.ok,
    probeDetail: view.detail,
    thinAndLayers: {
      copiesOpen: 1,
      walkedPages: copies.stats.walked,
      thinnedPaths: copies.stats.thinned,
      tileMs: thinTile,
      probesRight: thinProbe.ok,
    },
    afterChange: {
      wholeSectionBytes: wholeBytes,
      wholeMs,
      narrowTailBytes: changed!.times.sectionBytes,
      narrowMs,
      patchMs: changed!.times.patchMs,
      openMs: changed!.times.openMs,
      probesRight: changedProbe.ok,
      noteKept,
    },
    print: { patchMs: printPatchMs, probesRight: printed.ok, detail: printed.detail },
  };
}
