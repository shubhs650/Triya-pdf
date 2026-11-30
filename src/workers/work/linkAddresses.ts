// Auto-link (M15-06, D-83): the web and email addresses in every page's text,
// from the text the search already extracts (and caches), each with the
// rectangle its characters cover in the viewer's page space. The main thread
// leaves out the ones an existing link already covers and makes the rest
// link annotations in one undo step.
import type { PdfDocumentObject } from '@embedpdf/models';
import { findAddresses, type AddressKind } from '../../model/links/addresses';
import type { JobSlice } from './scheduler';
import type { HitRect, SearchEngine } from './search';

export interface PageAddress {
  uri: string;
  kind: AddressKind;
  /** The address's box (top-left page space, points); an address never spans lines. */
  rect: HitRect;
}

export interface PageAddresses {
  page: number;
  items: PageAddress[];
}

/** The box around a run of rectangles (one per text run on the line). */
function union(rects: readonly HitRect[]): HitRect | null {
  if (rects.length === 0) return null;
  let l = Infinity;
  let t = Infinity;
  let r = -Infinity;
  let b = -Infinity;
  for (const x of rects) {
    l = Math.min(l, x.x);
    t = Math.min(t, x.y);
    r = Math.max(r, x.x + x.width);
    b = Math.max(b, x.y + x.height);
  }
  return r > l && b > t ? { x: l, y: t, width: r - l, height: b - t } : null;
}

export async function linkAddresses(
  search: SearchEngine,
  docId: string,
  doc: PdfDocumentObject,
  slice: JobSlice,
  progress: (p: { done: number; total: number }) => void,
): Promise<PageAddresses[]> {
  const out: PageAddresses[] = [];
  for (const page of doc.pages) {
    await slice.checkpoint();
    const found = findAddresses(search.text(docId, doc, page.index));
    if (found.length > 0) {
      const rects = search.rects(
        docId,
        doc,
        page.index,
        found.map((f) => ({ start: f.start, length: f.end - f.start })),
      );
      const items: PageAddress[] = [];
      found.forEach((f, i) => {
        const rect = union(rects[i] ?? []);
        if (rect) items.push({ uri: f.uri, kind: f.kind, rect });
      });
      if (items.length) out.push({ page: page.index, items });
    }
    progress({ done: page.index + 1, total: doc.pageCount });
  }
  return out;
}
