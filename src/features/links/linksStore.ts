// The Links pane's state (M15-06, D-83): This page or All pages, the last
// Check links per document and whether the list shows only the links with a
// problem; and the link annotations of a document, from the annotation
// plugin's store (kept current by every create, update and delete, like the
// Comments pane's, ADR-014 decision 6).
import type { PdfAnnotationObject } from '@embedpdf/models';
import { createStore, useStore } from 'zustand';
import { documentStore } from '../../app/store/documentStore';
import { isLink, type TriyaLink } from '../../model/links/linkTypes';
import type { LinkCheck } from '../../workers/work/linkCheck';

export type LinksScope = 'page' | 'all';

export type CheckState =
  | { state: 'running'; done: number; total: number }
  | { state: 'done'; result: LinkCheck }
  | { state: 'failed' };

interface LinksState {
  /** This page or All pages; the session's choice, for every document. */
  scope: LinksScope;
  checks: Record<string, CheckState>;
  /** Show only the links Check links found a problem with. */
  onlyProblems: boolean;
}

export const linksStore = createStore<LinksState>()(() => ({
  scope: 'all',
  checks: {},
  onlyProblems: false,
}));

export function useLinksPane<T>(selector: (s: LinksState) => T): T {
  return useStore(linksStore, selector);
}

export function setLinksScope(scope: LinksScope): void {
  linksStore.setState({ scope });
}

export function setOnlyProblems(onlyProblems: boolean): void {
  linksStore.setState({ onlyProblems });
}

export function setCheck(docId: string, check: CheckState | null): void {
  linksStore.setState((s) => {
    const checks = Object.fromEntries(
      Object.entries(s.checks).filter(([id]) => id !== docId),
    ) as Record<string, CheckState>;
    if (check) checks[docId] = check;
    return { checks, ...(check?.state === 'done' ? {} : { onlyProblems: false }) };
  });
}

// A closed document's check goes with it.
documentStore.subscribe((s, prev) => {
  if (s.docs === prev.docs) return;
  const gone = Object.keys(linksStore.getState().checks).filter((id) => !(id in s.docs));
  for (const id of gone) setCheck(id, null);
});

/** Reading order: page, then top to bottom, then left to right. */
export function sortLinks(links: TriyaLink[]): TriyaLink[] {
  return links.sort(
    (a, b) =>
      a.pageIndex - b.pageIndex ||
      a.rect.origin.y - b.rect.origin.y ||
      a.rect.origin.x - b.rect.origin.x,
  );
}

/** Every link annotation among the plugin's objects, in reading order. */
export function linksOf(objects: readonly PdfAnnotationObject[]): TriyaLink[] {
  return sortLinks(objects.filter(isLink));
}
