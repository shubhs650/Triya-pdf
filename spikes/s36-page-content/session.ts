// Spike S36 (M15-02): one open document as the app holds it. The Render
// worker's PDFium copy is tracked for Ctrl+S (SaveTracker); a change is built
// by the Work worker on the current state (the file as saved + the snapshot
// tail) and applied with SaveTracker.applyObjects, the comment-transfer route
// (M4-20): PDFium reopens under the same id, the next Ctrl+S is incremental.
import type { PdfDocumentObject } from '@embedpdf/models';
import { PdfReader, inflateStream } from '../../src/model/pdf/reader.ts';
import { docPtrOf, rawCall } from '../../src/workers/render/pdfium.ts';
import { concatBytes } from '../../src/workers/render/save/bytes.ts';
import { readPageLabels } from '../../src/workers/work/pageLabels.ts';
import { parseTailObjects } from '../../src/workers/render/save/narrowTail.ts';
import { open, type Engine } from '../s34-measure-markups/engine.ts';
import { Edit } from './edit.ts';

export interface SaveResult {
  bytes: Uint8Array;
  /** Bytes appended by this Ctrl+S. */
  tail: number;
  /** Object numbers written by it. */
  written: number[];
}

export class Session {
  readonly e: Engine;
  doc!: PdfDocumentObject;
  /** The file as last saved. */
  saved: Uint8Array;
  private readonly password: string | undefined;

  private constructor(e: Engine, bytes: Uint8Array, password?: string) {
    this.e = e;
    this.saved = bytes;
    this.password = password;
  }

  static async open(e: Engine, bytes: Uint8Array, password?: string): Promise<Session> {
    const s = new Session(e, bytes, password);
    if (password === undefined) s.doc = await open(e, bytes);
    else {
      const id = `s36-enc-${String(Math.random()).slice(2)}`;
      s.doc = await e.native
        .openDocumentBuffer({ id, content: bytes.slice().buffer }, { password })
        .toPromise();
      e.tracker.opened(id, bytes, password);
      await e.tracker.securityReady(id);
    }
    return s;
  }

  /** The document's current bytes (what the Work worker reads). */
  async current(): Promise<Uint8Array> {
    const snap = await this.e.tracker.snapshot(this.doc.id);
    return concatBytes([this.saved, snap.tail]);
  }

  async reader(): Promise<PdfReader> {
    return PdfReader.open(
      await this.current(),
      inflateStream,
      this.password === undefined ? {} : { password: this.password },
    );
  }

  /** Builds a change on the current state and applies it (one undo step in the app). */
  async change<T>(
    build: (e: Edit) => Promise<T>,
    capability: 'modify' | 'annotate' = 'modify',
  ): Promise<{ result: T; objects: number; ms: { build: number; apply: number } }> {
    const t0 = performance.now();
    const ed = new Edit(await this.reader());
    const result = await build(ed);
    const spans = ed.spans();
    const t1 = performance.now();
    this.doc = await this.e.tracker.applyObjects(this.doc.id, spans, ed.firstNew, capability);
    return { result, objects: spans.length, ms: { build: t1 - t0, apply: performance.now() - t1 } };
  }

  /** Ctrl+S: the incremental tail, committed. */
  async save(): Promise<SaveResult> {
    const s = await this.e.tracker.save(this.doc.id);
    this.e.tracker.commit(this.doc.id, s.tail.length);
    const bytes = concatBytes([this.saved, s.tail]);
    const written = parseTailObjects(bytes, this.saved.length).map((o) => o.num);
    this.saved = bytes;
    return { bytes, tail: s.tail.length, written };
  }

  /** Organize › Delete pages, as the Render worker runs it (pages.ts): saves turn semantic. */
  deletePages(pages: readonly number[]): void {
    const doc = docPtrOf(this.e.native, this.doc.id);
    for (const i of [...pages].sort((a, b) => b - a))
      rawCall(this.e.mod, 'FPDFPage_Delete', doc, i);
    const gone = new Set(pages);
    this.e.tracker.pageOperation(this.doc.id, (old) =>
      gone.has(old) ? null : old - pages.filter((p) => p < old).length,
    );
  }

  /** Organize › Insert blank page. */
  insertBlank(at: number, width: number, height: number): void {
    const page = rawCall(
      this.e.mod,
      'FPDFPage_New',
      docPtrOf(this.e.native, this.doc.id),
      at,
      width,
      height,
    );
    rawCall(this.e.mod, 'FPDF_ClosePage', page);
    this.e.tracker.pageOperation(this.doc.id, (old) => (old >= at ? old + 1 : old));
  }

  /** Each page's label as PDFium reads it (the app's own reader, pageLabels.ts). */
  labels(): (string | null)[] {
    const doc = docPtrOf(this.e.native, this.doc.id);
    const n = rawCall(this.e.mod, 'FPDF_GetPageCount', doc);
    return readPageLabels(
      this.e.mod,
      doc,
      Array.from({ length: n }, (_, i) => i),
    );
  }

  async close(): Promise<void> {
    await this.e.native.closeDocument(this.doc).toPromise();
    this.e.tracker.closed(this.doc.id);
  }
}
