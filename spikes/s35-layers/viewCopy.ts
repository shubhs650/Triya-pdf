// Spike S35 (M15-01, D-80, D-69): one view copy for drawing layer switches
// and Thin Lines in the Render worker. Grown from Thin Lines' ThinCopies
// (src/workers/render/thinLines.ts, route b of S32):
//
//   copy = the document's own bytes on the WASM heap (never held twice)
//        + PDFium's incremental section (only after the page content changed)
//        + the layer patch (only when some layer differs from the file's default)
//
// opened with FPDF_LoadCustomDocument and registered in EmbedPDF's cache. A
// copy serves one view: (layer switches, thin). Thin walks each page as it
// loads (as today); layers need no walk, PDFium reads /D when the copy opens.
// Comments keep coming from the document (annotation tiles), never the copy.
import type { PdfiumNative } from '@embedpdf/engines/pdfium';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { inflateStream } from '../../src/model/pdf/reader.ts';
import { layerKey, type LayerStates } from '../../src/workers/shared/layerCopy.ts';
import {
  acquirePage,
  filePtrOf,
  isNormalized,
  openedBytes,
  registerDocument,
} from '../../src/workers/render/pdfium.ts';
import { concatBytes } from '../../src/workers/render/save/bytes.ts';
import { currentSection, thinPage } from '../../src/workers/render/thinLines.ts';
import { viewPatch } from './viewPatch.ts';

export interface View {
  /** Layer switches that differ from the file's default (object number → shown). */
  layers: LayerStates;
  thin: boolean;
}

export const viewKey = (v: View): string => `${layerKey(v.layers)}|${v.thin ? 'thin' : ''}`;

interface Heap {
  wasmExports: { malloc(n: number): number; free(p: number): void };
  HEAPU8: Uint8Array;
  HEAP32: Int32Array;
  addFunction(fn: (...a: number[]) => number, sig: string): number;
  removeFunction(p: number): void;
}

export interface CopyTimes {
  /** Copying the opened bytes off the heap for the patch builder (only with layers). */
  sliceMs: number;
  /** Building the layer patch (object reader over the bytes). */
  patchMs: number;
  /** PDFium's section after page changes (0 when the content is unchanged). */
  sectionMs: number;
  /** FPDF_LoadCustomDocument. */
  openMs: number;
  patchBytes: number;
  sectionBytes: number;
}

export interface Copy {
  id: string;
  docId: string;
  key: string;
  view: View;
  thinned: WeakSet<object>;
  times: CopyTimes;
  close(): Promise<void>;
}

export interface Source {
  openedLength(docId: string): number;
  password(docId: string): string | undefined;
  /**
   * The save tracker's narrow tail for the current state (what Ctrl+S would
   * append), when it applies to the opened bytes; null to use PDFium's whole
   * incremental section, as Thin Lines does today.
   */
  narrowTail?(docId: string): { tail: Uint8Array; baseLength: number } | null;
}

export class ViewCopies {
  private readonly current = new Map<string, Copy>();
  private readonly changed = new Set<string>();
  private seq = 0;
  readonly stats = { opened: 0, walked: 0, thinned: 0 };
  private readonly mod: WrappedPdfiumModule;
  private readonly native: PdfiumNative;
  private readonly source: Source;

  constructor(mod: WrappedPdfiumModule, native: PdfiumNative, source: Source) {
    this.mod = mod;
    this.native = native;
    this.source = source;
  }

  /** The copy for `view` (opened when the view changed); null when the view is the document's own. */
  async prepare(docId: string, view: View): Promise<Copy | null> {
    const key = viewKey(view);
    const had = this.current.get(docId);
    if (had?.key === key) return had;
    if (had) {
      this.current.delete(docId);
      await had.close();
    }
    if (key === '|') return null;
    const times: CopyTimes = {
      sliceMs: 0,
      patchMs: 0,
      sectionMs: 0,
      openMs: 0,
      patchBytes: 0,
      sectionBytes: 0,
    };
    const openedLength = this.source.openedLength(docId);
    let t = performance.now();
    let section: Uint8Array = new Uint8Array(0);
    if (this.changed.has(docId)) {
      const narrow = this.source.narrowTail?.(docId) ?? null;
      section =
        narrow?.baseLength === openedLength
          ? narrow.tail
          : currentSection(this.mod, this.native, docId, openedLength);
    }
    times.sectionMs = performance.now() - t;
    times.sectionBytes = section.length;
    let patch: Uint8Array = new Uint8Array(0);
    if (Object.keys(view.layers).length > 0) {
      t = performance.now();
      // A copy off the heap: the patch builder awaits, and a render meanwhile may grow the heap.
      const base = concatBytes([openedBytes(this.mod, this.native, docId, openedLength), section]);
      times.sliceMs = performance.now() - t;
      t = performance.now();
      const password = this.source.password(docId);
      patch = await viewPatch(base, view.layers, inflateStream, {
        auto: 'drop',
        ...(password ? { password } : {}),
      });
      times.patchMs = performance.now() - t;
      times.patchBytes = patch.length;
    }
    t = performance.now();
    const id = `${docId}#view${String(++this.seq)}`;
    const close = openShared(
      this.mod,
      this.native,
      docId,
      id,
      openedLength,
      concatBytes([section, patch]),
      this.source.password(docId) ?? '',
    );
    times.openMs = performance.now() - t;
    const copy: Copy = { id, docId, key, view, thinned: new WeakSet(), times, close };
    this.current.set(docId, copy);
    this.stats.opened++;
    return copy;
  }

  /** A page of the current copy, thin if the view says so; release after rendering. */
  page(docId: string, pageIndex: number): { docId: string; pagePtr: number; release(): void } {
    const copy = this.current.get(docId);
    if (!copy) throw new Error('no copy: prepare the view first');
    const ref = acquirePage(this.native, copy.id, pageIndex);
    if (copy.view.thin && !copy.thinned.has(ref)) {
      this.stats.walked++;
      this.stats.thinned += thinPage(this.mod, ref.pagePtr);
      copy.thinned.add(ref);
    }
    return {
      docId: copy.id,
      pagePtr: ref.pagePtr,
      release: () => {
        ref.release();
      },
    };
  }

  contentChanged(docId: string): void {
    this.changed.add(docId);
  }

  async closeAll(): Promise<void> {
    for (const c of this.current.values()) await c.close();
    this.current.clear();
  }
}

/** As Thin Lines' openSharedCopy: the heap bytes plus `extra` (section and patch). */
function openShared(
  mod: WrappedPdfiumModule,
  native: PdfiumNative,
  docId: string,
  id: string,
  openedLength: number,
  extra: Uint8Array,
  password: string,
): () => Promise<void> {
  const heap = mod.pdfium as unknown as Heap;
  const basePtr = filePtrOf(native, docId);
  const block = heap.wasmExports.malloc(extra.length + 4 + 16);
  if (!block) throw new Error('no memory for the view copy');
  heap.HEAPU8.set(extra, block);
  const access = block + ((extra.length + 3) & ~3);
  const fileLen = openedLength + extra.length;
  const getBlock = heap.addFunction((_param: number, pos: number, buf: number, size: number) => {
    if (pos + size > fileLen) return 0;
    const h = heap.HEAPU8;
    let p = pos;
    let out = buf;
    let left = size;
    if (p < openedLength) {
      const n = Math.min(left, openedLength - p);
      h.copyWithin(out, basePtr + p, basePtr + p + n);
      p += n;
      out += n;
      left -= n;
    }
    if (left > 0) h.copyWithin(out, block + (p - openedLength), block + (p - openedLength) + left);
    return 1;
  }, 'iiiii');
  heap.HEAP32[access >> 2] = fileLen;
  heap.HEAP32[(access + 4) >> 2] = getBlock;
  heap.HEAP32[(access + 8) >> 2] = 0;
  const load = (mod as unknown as { FPDF_LoadCustomDocument?: (a: number, p: string) => number })
    .FPDF_LoadCustomDocument;
  const docPtr = typeof load === 'function' ? load(access, password) : 0;
  if (!docPtr) {
    heap.removeFunction(getBlock);
    heap.wasmExports.free(block);
    throw new Error('the view copy could not be opened');
  }
  registerDocument(native, id, block, docPtr, isNormalized(native, docId));
  return async () => {
    try {
      await native
        .closeDocument({ id } as never)
        .toPromise()
        .catch(() => undefined);
    } finally {
      heap.removeFunction(getBlock);
    }
  };
}
