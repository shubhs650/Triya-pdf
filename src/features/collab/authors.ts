// Original authors (M15-04, D-88, ADR-036; the format is model/markupAuthors.ts):
// the person who made a markup, kept in the page's Triya data apart from the
// editable /T, set once and never changed by Triya PDF. Recorded from the
// markup event stream (markupEvents.ts):
// - a markup made here, pasted or imported: its /T as it arrived;
// - a markup from the file without an entry: its /T as read, on its first change.
// The page data is staged with the measurements' (measure/pageData.ts), so it
// rides the single Ctrl+S revision (rule 7). A file opened and not changed is
// never written. Not recorded in a document with signature fields (its pages
// are left as they are) or in a comparison's notes, which are never saved;
// there, and for a markup never changed here, the /T stands in.
import { PdfAnnotationSubtype, type PdfAnnotationObject } from '@embedpdf/models';
import { docCan } from '../../app/store/capabilities';
import { documentStore } from '../../app/store/documentStore';
import { readAuthors } from '../../model/markupAuthors';
import { isTracked, type MarkupEvent } from '../../model/markupEvents';
import type { PageVp } from '../../workers/work/viewports';
import { currentAuthor } from '../annotate/authoring';
import { annotationCapability } from '../annotate/selection';
import { setAuthorSource, stagePageData } from '../measure/pageData';
import { scaleStore, scalesLoaded } from '../measure/scaleStore';
import { firstAuthor, onMarkupEvent } from './markupEvents';

/** Authors recorded in this session, by document and /NM (kept through undo and redo). */
const recorded = new Map<string, Map<string, string>>();

/** The file's authors of a document, all pages merged (cached per page list read). */
const fileCache = new WeakMap<readonly PageVp[], Map<string, string>>();

function fileAuthors(docId: string): Map<string, string> | null {
  const d = scaleStore.getState().docs[docId];
  if (!d || typeof d === 'string') return null;
  let m = fileCache.get(d.pages);
  if (!m) {
    m = new Map();
    for (const p of d.pages) for (const [nm, name] of readAuthors(p.pieceInfo)) m.set(nm, name);
    fileCache.set(d.pages, m);
  }
  return m;
}

/** Links have no author (/T); form fields and pop-ups are not markups. */
const LINK: number = PdfAnnotationSubtype.LINK;
const hasAuthor = (subtype: number): boolean => isTracked(subtype) && subtype !== LINK;

/**
 * Who made the markup: its original author in Triya data (recorded here, or
 * read from the file), else the /T this session first saw, else its /T now.
 */
export function originalAuthor(
  docId: string,
  a: Pick<PdfAnnotationObject, 'id' | 'author'>,
): string | undefined {
  return (
    recorded.get(docId)?.get(a.id) ??
    fileAuthors(docId)?.get(a.id) ??
    firstAuthor(docId, a.id) ??
    a.author
  );
}

/** The markup was made by the person using the app now (their profile name). */
export const isOwnMarkup = (
  docId: string,
  a: Pick<PdfAnnotationObject, 'id' | 'author'>,
): boolean => originalAuthor(docId, a) === currentAuthor();

/** Whether the markup is on a locked markup layer (M15-05, layers/markupLayerStore.ts). */
let layerLocked: (docId: string, nm: string) => boolean = () => false;

export function setMarkupLockSource(fn: (docId: string, nm: string) => boolean): void {
  layerLocked = fn;
}

/**
 * Whether this markup may be moved, changed or deleted: the document allows
 * annotating, and someone else's markup also needs `editOthersMarkups` (a
 * capability switch that follows annotating in this release, D-88); a markup
 * on a locked layer may not (M15-05, D-81).
 */
export function canEditMarkup(
  docId: string,
  a: Pick<PdfAnnotationObject, 'id' | 'author'>,
): boolean {
  if (!docCan(docId, 'annotate')) return false;
  if (layerLocked(docId, a.id)) return false;
  return docCan(docId, 'editOthersMarkups') || isOwnMarkup(docId, a);
}

/** The authors to keep on a page: for the markups on it now (measure/pageData.ts). */
export function authorsFor(
  docId: string,
  page: number,
  annots: readonly PdfAnnotationObject[],
): Map<string, string> {
  const mine = recorded.get(docId);
  const file = fileAuthors(docId);
  const out = new Map<string, string>();
  for (const a of annots) {
    if (a.pageIndex !== page || !hasAuthor(a.type)) continue;
    const name = mine?.get(a.id) ?? file?.get(a.id);
    if (name !== undefined) out.set(a.id, name);
  }
  return out;
}

/** Documents whose pages Triya PDF leaves alone (see the header). */
function writable(docId: string): boolean {
  const meta = documentStore.getState().docs[docId]?.meta;
  return !!meta && meta.signatureCount === 0 && meta.role !== 'notes';
}

function stagePage(docId: string, page: number): void {
  const scope = annotationCapability()?.forDocument(docId);
  if (!scope) return;
  stagePageData(docId, page, () => scope.getAnnotations({ pageIndex: page }).map((t) => t.object));
}

async function record(e: MarkupEvent): Promise<void> {
  if (!hasAuthor(e.subtype) || !writable(e.docId)) return;
  if (e.type === 'annotation:deleted') {
    // Its entry leaves the page with it (and comes back with an undo).
    if (recorded.get(e.docId)?.has(e.nm) || fileAuthors(e.docId)?.has(e.nm))
      stagePage(e.docId, e.page);
    return;
  }
  // The file's own entries first: they are never replaced.
  // A page step reloads them (Undo or Redo of an import): its result, not the state between.
  await scalesLoaded(e.docId);
  const file = fileAuthors(e.docId);
  if (!file) return;
  let mine = recorded.get(e.docId);
  if (file.has(e.nm) || mine?.has(e.nm)) {
    // Brought back by Undo or Redo: its page carries its entry again.
    if (e.type === 'annotation:created') stagePage(e.docId, e.page);
    return;
  }
  const author = firstAuthor(e.docId, e.nm);
  if (author === undefined) return;
  if (!mine) {
    mine = new Map<string, string>();
    recorded.set(e.docId, mine);
  }
  mine.set(e.nm, author);
  stagePage(e.docId, e.page);
}

/**
 * Original authors that came with imported markups (a JSON v3 import, M15-15,
 * ADR-036 Amendment 3): kept as theirs, never replaced by the person
 * importing, and their pages' data staged again. Markups another file says
 * were made by someone else stay theirs through Undo and Redo.
 */
export function importAuthors(docId: string, authors: ReadonlyMap<string, string>): void {
  if (authors.size === 0 || !writable(docId)) return;
  let mine = recorded.get(docId);
  if (!mine) {
    mine = new Map<string, string>();
    recorded.set(docId, mine);
  }
  const pages = new Set<number>();
  const scope = annotationCapability()?.forDocument(docId);
  for (const [nm, name] of authors) {
    if (fileAuthors(docId)?.has(nm)) continue;
    mine.set(nm, name);
    const page = scope?.getAnnotationById(nm)?.object.pageIndex;
    if (page !== undefined) pages.add(page);
  }
  for (const page of pages) stagePage(docId, page);
}

/** Called once the plugin registry is up (DocumentHost, after installMarkupEvents). */
export function installAuthors(): () => void {
  setAuthorSource(authorsFor);
  const offEvents = onMarkupEvent((e) => {
    void record(e);
  });
  const offDocs = documentStore.subscribe((s, prev) => {
    if (s.docs === prev.docs) return;
    for (const id of Object.keys(prev.docs)) if (!(id in s.docs)) recorded.delete(id);
  });
  return () => {
    offEvents();
    offDocs();
  };
}
