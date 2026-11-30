// Link annotations per page (M2-10, ADR-012 decision 3: one engine call per
// page at MEDIUM priority, below tiles), cached until the document closes.
import {
  PdfAnnotationSubtype,
  type PdfAnnotationBorderStyle,
  type PdfAnnotationObject,
  type PdfLinkTarget,
} from '@embedpdf/models';
import { isHighlight, type LinkHighlight, type TriyaLink } from '../../model/links/linkTypes';
import { documentStore } from '../../app/store/documentStore';
import { hostStore, renderEngine } from './host';

export interface PageLink {
  /** The Render worker's id: /NM, else one of its own (match a plugin link by its box). */
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  target: PdfLinkTarget | undefined;
  /** The border (M15-06, D-83): drawn over the page, since links have no appearance. */
  strokeWidth: number;
  strokeStyle: PdfAnnotationBorderStyle | undefined;
  strokeColor: string | undefined;
  /** /H: the look while clicked (absent: invert). */
  highlight: LinkHighlight | undefined;
  /** A named destination (for its name when it is missing). */
  destName: string | undefined;
}

const cache = new Map<string, Promise<PageLink[]>>();
/** Links load once a page has stayed mounted this long (a fast scroll asks for none). */
export const SETTLE_MS = 200;

export function linksOf(docId: string, pageIndex: number): Promise<PageLink[]> {
  const key = `${docId}|${String(pageIndex)}`;
  let p = cache.get(key);
  if (!p) {
    const doc = hostStore.getState().registry?.getStore().getState().core.documents[
      docId
    ]?.document;
    const page = doc?.pages[pageIndex];
    if (!doc || !page) return Promise.resolve([]);
    p = new Promise<PageLink[]>((resolve, reject) => {
      renderEngine()
        .engine.getPageAnnotations(doc, page)
        .wait(
          (annots: PdfAnnotationObject[]) => {
            resolve(
              annots
                .filter((a): a is TriyaLink => a.type === PdfAnnotationSubtype.LINK)
                .map((a) => ({
                  id: a.id,
                  x: a.rect.origin.x,
                  y: a.rect.origin.y,
                  width: a.rect.size.width,
                  height: a.rect.size.height,
                  target: a.target,
                  strokeWidth: a.strokeWidth ?? 0,
                  strokeStyle: a.strokeStyle,
                  strokeColor: a.strokeColor,
                  highlight: isHighlight(a.highlight) ? a.highlight : undefined,
                  destName: a.destName,
                })),
            );
          },
          () => {
            reject(new Error('links'));
          },
        );
    });
    p.catch(() => cache.delete(key));
    cache.set(key, p);
  }
  return p;
}

const listeners = new Set<() => void>();

/** A link was made, changed or removed on a page (M3-09): read the page's links again. */
export function invalidateLinks(docId: string, pageIndex: number): void {
  cache.delete(`${docId}|${String(pageIndex)}`);
  for (const l of listeners) l();
}

/** Called when any page's links were invalidated. */
export function onLinksInvalidated(fn: () => void): () => void {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

/** Forget a closed document's links. */
export function dropLinks(docId: string): void {
  for (const key of cache.keys()) if (key.startsWith(`${docId}|`)) cache.delete(key);
}

documentStore.subscribe((s, prev) => {
  if (s.docs === prev.docs) return;
  for (const id of Object.keys(prev.docs)) if (!(id in s.docs)) dropLinks(id);
});
