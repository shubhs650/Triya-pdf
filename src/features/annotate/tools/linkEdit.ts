// The Link dialog's state (M3-09; M15-06, D-83). A link just drawn with the
// Link tool asks where it goes: OK sets the target (the engine writes /A),
// Cancel removes the link again, since a link without a target does nothing.
// Edit in the Links pane or the Properties pane opens the same dialog on an
// existing link: OK changes its target (one undo step), Cancel leaves it.
//
// A spot is set by going there: "Choose the spot" puts the dialog away while
// the person scrolls and zooms, and "Use this view" brings it back with the
// spot filled in (the draft lives here, not in the dialog, so it survives).
import { createStore, useStore } from 'zustand';
import type { PdfLinkTarget } from '@embedpdf/models';
import { documentStore } from '../../../app/store/documentStore';
import { currentDest } from '../../bookmarks/currentDest';
import { invalidateLinks } from '../../view/pageLinks';
import { pageSizeOf } from '../../view/pagePoint';
import { annotationCapability } from '../selection';
import { EMPTY_DRAFT, type LinkDraft, type Spot } from './linkTarget';

export interface LinkEditTarget {
  docId: string;
  pageIndex: number;
  id: string;
  /** Just drawn: Cancel deletes it. */
  isNew: boolean;
}

interface LinkEditState {
  target: LinkEditTarget | null;
  draft: LinkDraft;
  /** The dialog is put away while the person goes to the spot. */
  picking: boolean;
}

export const linkEditStore = createStore<LinkEditState>()(() => ({
  target: null,
  draft: EMPTY_DRAFT,
  picking: false,
}));

export function useLinkEdit<T>(selector: (s: LinkEditState) => T): T {
  return useStore(linkEditStore, selector);
}

/** The dialog for a link just drawn (`draft` absent) or an existing one (its own target). */
export function openLinkEdit(
  docId: string,
  pageIndex: number,
  id: string,
  existing?: { draft: LinkDraft },
): void {
  linkEditStore.setState({
    target: { docId, pageIndex, id, isNew: !existing },
    draft: existing?.draft ?? EMPTY_DRAFT,
    picking: false,
  });
}

export function setDraft(patch: Partial<LinkDraft>): void {
  linkEditStore.setState((s) => ({ draft: { ...s.draft, ...patch } }));
}

export function closeLinkEdit(target: PdfLinkTarget | null): void {
  const t = linkEditStore.getState().target;
  linkEditStore.setState({ target: null, picking: false, draft: EMPTY_DRAFT });
  if (!t) return;
  const scope = annotationCapability()?.forDocument(t.docId);
  if (target) scope?.updateAnnotation(t.pageIndex, t.id, { target });
  else if (t.isNew) scope?.deleteAnnotation(t.pageIndex, t.id);
  invalidateLinks(t.docId, t.pageIndex);
}

/** "Choose the spot…": the dialog goes while the person scrolls and zooms there. */
export function startSpotPick(): void {
  if (linkEditStore.getState().target) linkEditStore.setState({ picking: true });
}

/** Back to the dialog, without a new spot. */
export function cancelSpotPick(): void {
  linkEditStore.setState({ picking: false });
}

/** The current view as a spot: its page, the point at the window's top left, and the zoom. */
export function currentSpot(docId: string): Spot | null {
  const d = currentDest(docId);
  const scale = documentStore.getState().docs[docId]?.view.scale ?? null;
  const zoom = scale === null ? null : Math.round(scale * 100) / 100;
  if (!d) return null;
  if (d.fit === 'xyz') return { ...d, zoom: d.zoom ?? zoom };
  const top = d.fit === 'fitH' ? d.top : (pageSizeOf(docId, d.page)?.height ?? null);
  return { page: d.page, fit: 'xyz', left: 0, top, zoom };
}

/** "Use this view": the spot is where the person is now, in the link's document. */
export function useThisView(): void {
  const s = linkEditStore.getState();
  if (!s.target) return;
  const spot = currentSpot(s.target.docId);
  linkEditStore.setState({
    picking: false,
    draft: spot ? { ...s.draft, kind: 'spot', spot, page: String(spot.page + 1) } : s.draft,
  });
}
