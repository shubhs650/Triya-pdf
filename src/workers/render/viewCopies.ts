// One view copy per document for Thin Lines and drawing layer switches (M15-03,
// D-80, D-69; ADR-036 Amendment 1 decision 4, spike S35). Grown from Thin
// Lines' own copies (route b of S32):
//
//   copy = the document's bytes on the WASM heap (never held twice)
//        + PDFium's incremental section (only after the page content changed)
//        + the layer patch (only when a layer differs from what PDFium drew
//          the document with)
//
// opened with FPDF_LoadCustomDocument and registered in EmbedPDF's cache. A
// view render names the view it wants (Thin Lines on or off, and the layers'
// states); when that is the document's own drawing, the document draws it.
// Tiles want Thin Lines, thumbnails never do, so a document has at most one
// current copy with Thin Lines and one without. Layers need no walk: PDFium
// reads /D when the copy opens. Comments keep coming from the document's
// annotation tiles, never a copy. The layer objects are read once per state of
// the bytes (`readLayerSource`), and each later patch is built from them.
import type { PdfiumNative } from '@embedpdf/engines/pdfium';
import type { WrappedPdfiumModule } from '@embedpdf/pdfium';
import { RpcError } from '../../engine/errors';
import { inflateStream } from '../../model/pdf/reader';
import {
  buildLayerPatch,
  changedStates,
  layerKey,
  readLayerSource,
  type LayerSource,
  type LayerStates,
} from '../shared/layerCopy';
import { acquirePage, openedBytes } from './pdfium';
import { concatBytes } from './save/bytes';
import { currentSection, openSharedCopy, thinPage } from './thinLines';

/** What the view draws: Thin Lines, and the layers' states (object number → shown). */
export interface ViewRequest {
  thin: boolean;
  layers?: LayerStates;
}

/** What the copies need to know about a document from the save tracker. */
export interface ViewSource {
  /** Length of the bytes PDFium opened the document from (its buffer on the heap). */
  openedLength(docId: string): number;
  /** The password the document was opened (or unlocked) with, if any. */
  password(docId: string): string | undefined;
}

interface Copy {
  id: string;
  docId: string;
  slot: string;
  key: string;
  thin: boolean;
  users: number;
  retired: boolean;
  /** Page contexts (EmbedPDF's, one per page load) already made thin. */
  thinned: WeakSet<object>;
  shutting: boolean;
  /** Resolves once the copy is closed. */
  done: Promise<void>;
  markDone(): void;
  close(): Promise<void>;
}

/** A page of a copy, held until `release()` (its copy stays open meanwhile). */
export interface ViewPage {
  /** The copy's document id: render with it in place of the document's. */
  docId: string;
  pagePtr: number;
  release(): void;
}

const EMPTY = new Uint8Array(0);
const slotOf = (docId: string, thin: boolean): string => `${docId}\n${thin ? 'thin' : ''}`;

/** The view copies, at most one current per document and Thin Lines state (plus retiring ones in use). */
export class ViewCopies {
  private readonly current = new Map<string, Copy>();
  private readonly retiring = new Set<Copy>();
  private readonly opening = new Map<string, { key: string; copy: Promise<Copy> }>();
  /** Documents whose page content changed since PDFium opened their bytes. */
  private readonly changed = new Set<string>();
  /** PDFium's section for a changed document, made once per change. */
  private readonly sections = new Map<string, Uint8Array>();
  /** The layer objects of the bytes a copy is built on (null: no layers there). */
  private readonly sources = new Map<string, Promise<LayerSource | null>>();
  /** Documents whose bytes are being replaced (a reopen): no copy may open meanwhile. */
  private readonly blocked = new Set<string>();
  private seq = 0;
  private readonly mod: WrappedPdfiumModule;
  private readonly native: PdfiumNative;
  private readonly source: ViewSource;
  /** Diagnostics for the tests: copies opened, pages walked, paths made thin, layer patches built. */
  readonly stats = { opened: 0, walked: 0, thinned: 0, patched: 0 };

  constructor(mod: WrappedPdfiumModule, native: PdfiumNative, source: ViewSource) {
    this.mod = mod;
    this.native = native;
    this.source = source;
  }

  /** Copies open now (current and retiring). */
  get openCount(): number {
    return this.current.size + this.retiring.size;
  }

  /**
   * The page to draw for `view`, held until `release()`; null when the view is
   * the document's own drawing (draw the document). Opens a copy when needed.
   */
  async page(docId: string, pageIndex: number, view: ViewRequest): Promise<ViewPage | null> {
    if (this.blocked.has(docId)) throw new RpcError('thin-busy', 'The document is being reopened');
    const layers = await this.layerChanges(docId, view.layers);
    const key = `${layerKey(layers)}|${view.thin ? 'thin' : ''}`;
    if (key === '|') return null;
    const copy = await this.copyFor(docId, view.thin, key, layers);
    copy.users++;
    let ref: { pagePtr: number; release(): void } | undefined;
    try {
      ref = acquirePage(this.native, copy.id, pageIndex);
      if (copy.thin && !copy.thinned.has(ref)) {
        this.stats.walked++;
        this.stats.thinned += thinPage(this.mod, ref.pagePtr);
        copy.thinned.add(ref);
      }
    } catch (err) {
      ref?.release();
      this.unuse(copy);
      throw err;
    }
    const held = ref;
    let released = false;
    return {
      docId: copy.id,
      pagePtr: held.pagePtr,
      release: () => {
        if (released) return;
        released = true;
        held.release();
        this.unuse(copy);
      },
    };
  }

  /** The layers that differ from what PDFium draws the document with ({} when none or no layers). */
  private async layerChanges(
    docId: string,
    layers: LayerStates | undefined,
  ): Promise<Record<number, boolean>> {
    if (!layers || Object.keys(layers).length === 0) return {};
    const src = await this.layerSource(docId);
    return src ? changedStates(src.defaults, layers) : {};
  }

  /** PDFium's section for the current state of a changed document (empty when unchanged). */
  private sectionOf(docId: string): Uint8Array {
    if (!this.changed.has(docId)) return EMPTY;
    let s = this.sections.get(docId);
    if (!s) {
      s = currentSection(this.mod, this.native, docId, this.source.openedLength(docId));
      this.sections.set(docId, s);
    }
    return s;
  }

  /** The layer objects of the bytes a copy of `docId` is built on now, read once. */
  private layerSource(docId: string): Promise<LayerSource | null> {
    const length = this.source.openedLength(docId) + this.sectionOf(docId).length;
    const had = this.sources.get(docId);
    if (had) {
      return had.then((src) => {
        // Read for other bytes (the content changed meanwhile): read again.
        if (src && src.base.length !== length) {
          if (this.sources.get(docId) === had) this.sources.delete(docId);
          return this.layerSource(docId);
        }
        return src;
      });
    }
    // A copy off the heap: the reader awaits, and a render meanwhile may grow the heap.
    const bytes = concatBytes([
      openedBytes(this.mod, this.native, docId, this.source.openedLength(docId)),
      this.sectionOf(docId),
    ]);
    const read = readLayerSource(bytes, inflateStream, this.source.password(docId)).catch(
      () => null,
    );
    this.sources.set(docId, read);
    return read;
  }

  private async copyFor(
    docId: string,
    thin: boolean,
    key: string,
    layers: Record<number, boolean>,
  ): Promise<Copy> {
    const slot = slotOf(docId, thin);
    const had = this.current.get(slot);
    if (had?.key === key) return had;
    const pending = this.opening.get(slot);
    if (pending?.key === key) return pending.copy;
    const copy = this.open(docId, slot, thin, key, layers);
    const entry = { key, copy };
    this.opening.set(slot, entry);
    try {
      const c = await copy;
      if (this.opening.get(slot) === entry) {
        this.opening.delete(slot);
        this.retireSlot(slot);
        this.current.set(slot, c);
      } else {
        // A newer view was asked for meanwhile: this copy serves its callers, then closes.
        c.retired = true;
        this.retiring.add(c);
        queueMicrotask(() => {
          if (c.users === 0) this.shut(c);
        });
      }
      return c;
    } catch (err) {
      if (this.opening.get(slot) === entry) this.opening.delete(slot);
      throw err;
    }
  }

  private async open(
    docId: string,
    slot: string,
    thin: boolean,
    key: string,
    layers: Record<number, boolean>,
  ): Promise<Copy> {
    let patch: Uint8Array = EMPTY;
    if (Object.keys(layers).length > 0) {
      const src = await this.layerSource(docId);
      if (src) {
        patch = buildLayerPatch(src, layers, 'screen');
        this.stats.patched++;
      }
    }
    if (this.blocked.has(docId)) throw new RpcError('thin-busy', 'The document is being reopened');
    const section = this.sectionOf(docId);
    const openedLength = this.source.openedLength(docId);
    const id = `${docId}#view${String(++this.seq)}`;
    const close = openSharedCopy(
      this.mod,
      this.native,
      docId,
      id,
      openedLength,
      patch.length ? concatBytes([section, patch]) : section,
      this.source.password(docId) ?? '',
    );
    let markDone = (): void => undefined;
    const done = new Promise<void>((resolve) => {
      markDone = resolve;
    });
    this.stats.opened++;
    return {
      id,
      docId,
      slot,
      key,
      thin,
      users: 0,
      retired: false,
      thinned: new WeakSet(),
      shutting: false,
      done,
      markDone,
      close,
    };
  }

  /**
   * The document's page content changed in place (a page operation, a flatten):
   * the next view render opens a fresh copy with the current state.
   */
  contentChanged(docId: string): void {
    this.changed.add(docId);
    this.sections.delete(docId);
    this.sources.delete(docId);
    this.retire(docId);
  }

  /**
   * The document's bytes are about to go (it closes or is reopened): its copies
   * read them, so they close first, once the renders using them finish. Pair
   * with `replaced()` when the document is open again.
   */
  async replacing(docId: string): Promise<void> {
    this.blocked.add(docId);
    this.retire(docId);
    await Promise.all([...this.retiring].filter((c) => c.docId === docId).map((c) => c.done));
  }

  /** The document is open again (or closed for good): its bytes are its state. */
  replaced(docId: string): void {
    this.blocked.delete(docId);
    this.changed.delete(docId);
    this.sections.delete(docId);
    this.sources.delete(docId);
  }

  /** Thin Lines off: the Thin Lines copies close (once in-flight renders finish). */
  async closeThin(): Promise<void> {
    for (const [slot, c] of [...this.current]) if (c.thin) this.retireSlot(slot);
    await Promise.all([...this.retiring].filter((c) => c.thin).map((c) => c.done));
  }

  /** Every copy closes (once in-flight renders finish). */
  async closeAll(): Promise<void> {
    for (const slot of [...this.current.keys()]) this.retireSlot(slot);
    await Promise.all([...this.retiring].map((c) => c.done));
  }

  private retire(docId: string): void {
    this.opening.delete(slotOf(docId, true));
    this.opening.delete(slotOf(docId, false));
    this.retireSlot(slotOf(docId, true));
    this.retireSlot(slotOf(docId, false));
  }

  private retireSlot(slot: string): void {
    const copy = this.current.get(slot);
    if (!copy) return;
    this.current.delete(slot);
    copy.retired = true;
    this.retiring.add(copy);
    if (copy.users === 0) this.shut(copy);
  }

  private unuse(copy: Copy): void {
    copy.users--;
    if (copy.retired && copy.users === 0) this.shut(copy);
  }

  private shut(copy: Copy): void {
    if (copy.shutting) return;
    copy.shutting = true;
    void copy.close().finally(() => {
      this.retiring.delete(copy);
      copy.markDone();
    });
  }
}
