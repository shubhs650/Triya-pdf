// The typed markup event stream (M15-04, D-88, ADR-036): every markup added,
// changed or deleted in a document is announced once, as one typed event with
// the document id, its page and its /NM. Nothing in this release listens
// except Triya PDF's own original-author data; later collaboration features
// will.
//
// Two sources feed it (features/collab/markupEvents.ts): the annotation
// plugin's committed changes (drawing, editing, deleting, and Undo and Redo,
// which replay through the plugin), and reloads of a document's annotations
// after our own writers changed the file under the plugin (paste, comment
// import, page operations, and their undo), turned into events by comparing
// the reloaded list with the index kept here.
//
// Pure: no EmbedPDF imports (subtypes are EmbedPDF's PdfAnnotationSubtype numbers).

export type MarkupEventType = 'annotation:created' | 'annotation:updated' | 'annotation:deleted';

export interface MarkupEvent {
  type: MarkupEventType;
  docId: string;
  /** 0-based page the markup is on (for a deletion: was on). */
  page: number;
  /** The markup's /NM (a stable `obj-<n>` id until its first change writes it, ADR-014). */
  nm: string;
  /** The annotation subtype (EmbedPDF's `PdfAnnotationSubtype`). */
  subtype: number;
}

export type MarkupListener = (e: MarkupEvent) => void;

/** `PdfAnnotationSubtype` values the stream leaves out: pop-ups belong to their markup, fields are forms. */
const POPUP = 16;
const WIDGET = 20;
const XFAWIDGET = 27;

/** Markups and links are announced; form fields and pop-ups are not. */
export const isTracked = (subtype: number): boolean =>
  subtype !== POPUP && subtype !== WIDGET && subtype !== XFAWIDGET;

export class MarkupEventBus {
  private readonly listeners = new Set<MarkupListener>();

  on(listener: MarkupListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  emit(e: MarkupEvent): void {
    for (const l of [...this.listeners]) {
      try {
        l(e);
      } catch {
        // One listener's failure never stops the others (or the edit that caused it).
      }
    }
  }
}

/** What the index needs of an annotation (EmbedPDF's `PdfAnnotationObject` fits). */
export interface MarkupLike {
  id: string;
  pageIndex: number;
  type: number;
  author?: string | undefined;
}

interface Entry {
  page: number;
  subtype: number;
  /** The /T when first seen (see `firstAuthor`). */
  author: string | undefined;
}

const event = (type: MarkupEventType, docId: string, nm: string, e: Entry): MarkupEvent => ({
  type,
  docId,
  page: e.page,
  nm,
  subtype: e.subtype,
});

/** Each open document's markups as last announced: id → page, subtype and author. */
export class MarkupIndex {
  private readonly docs = new Map<string, Map<string, Entry>>();

  private docOf(docId: string): Map<string, Entry> {
    let d = this.docs.get(docId);
    if (!d) {
      d = new Map();
      this.docs.set(docId, d);
    }
    return d;
  }

  /**
   * The document's annotations as (re)loaded: the first load is the baseline
   * and announces nothing; a later one announces what was removed, what moved
   * to another page and what was added, in that order.
   */
  load(docId: string, list: readonly MarkupLike[]): MarkupEvent[] {
    const prev = this.docs.get(docId);
    const next = new Map<string, Entry>();
    for (const a of list)
      if (isTracked(a.type)) {
        const author = prev?.has(a.id) ? prev.get(a.id)?.author : a.author;
        next.set(a.id, { page: a.pageIndex, subtype: a.type, author });
      }
    this.docs.set(docId, next);
    if (!prev) return [];
    const out: MarkupEvent[] = [];
    for (const [nm, e] of prev)
      if (!next.has(nm)) out.push(event('annotation:deleted', docId, nm, e));
    for (const [nm, e] of next) {
      const before = prev.get(nm);
      if (before && before.page !== e.page) out.push(event('annotation:updated', docId, nm, e));
    }
    for (const [nm, e] of next)
      if (!prev.has(nm)) out.push(event('annotation:created', docId, nm, e));
    return out;
  }

  /** A committed change made through the editor; null when the stream leaves it out. */
  apply(docId: string, kind: 'create' | 'update' | 'delete', a: MarkupLike): MarkupEvent | null {
    if (!isTracked(a.type)) return null;
    const d = this.docOf(docId);
    const known = d.get(a.id);
    const e: Entry = {
      page: a.pageIndex,
      subtype: a.type,
      author: known ? known.author : a.author,
    };
    if (kind === 'delete') {
      d.delete(a.id);
      return event('annotation:deleted', docId, a.id, e);
    }
    d.set(a.id, e);
    return event(kind === 'create' ? 'annotation:created' : 'annotation:updated', docId, a.id, e);
  }

  has(docId: string, nm: string): boolean {
    return this.docs.get(docId)?.has(nm) ?? false;
  }

  /**
   * The /T the markup had when this session first saw it: as loaded, or as
   * created. Later changes (another /T typed in, a reload) never replace it.
   */
  firstAuthor(docId: string, nm: string): string | undefined {
    return this.docs.get(docId)?.get(nm)?.author;
  }

  forget(docId: string): void {
    this.docs.delete(docId);
  }
}
