// Markups outside the page (M15-08, D-85, ADR-036, Q27): the Comments pane's
// "3 outside the page" and the page menu's Bring Off-Page Markups Back. The
// geometry is model/offPage.ts; this side reads the document's markups and page
// sizes and moves the markups through the annotation plugin, in one undo step.
// Nothing moves on its own.
import type { PdfAnnotationObject } from '@embedpdf/models';
import { format, msg, t, type MessageKey } from '../../i18n';
import { bringBackMoves, isOffPage, type Box, type Size } from '../../model/offPage';
import { canEditMarkup } from '../collab/authors';
import { goToPoint } from '../view/controller';
import { pageSizeOf } from '../view/pagePoint';
import { commentsFor } from './comments/commentsStore';
import { joinStep } from './historyJoin';
import { isFixed } from './properties/model';
import { annotationCapability, annotationState } from './selection';
import { announceTransfer } from './transfer/transferAnnounce';

const boxOf = (a: Pick<PdfAnnotationObject, 'rect'>): Box => ({
  x: a.rect.origin.x,
  y: a.rect.origin.y,
  w: a.rect.size.width,
  h: a.rect.size.height,
});

/** The markups the Comments pane lists that lie wholly outside their page. */
export function offPageMarkups(
  annots: readonly PdfAnnotationObject[],
  sizeOf: (page: number) => Size | null,
): PdfAnnotationObject[] {
  return annots.filter((a) => {
    const size = sizeOf(a.pageIndex);
    return size !== null && isOffPage(boxOf(a), size);
  });
}

/** A document's off-page markups, as the Comments pane lists its comments. */
export function offPageIn(docId: string): PdfAnnotationObject[] {
  const st = annotationState(docId);
  if (!st) return [];
  return offPageMarkups(
    commentsFor(st.byUid).map((c) => c.annot),
    (page) => pageSizeOf(docId, page),
  );
}

/** Why Bring Off-Page Markups Back is unavailable now (null: it can run). */
export function bringBackBlocked(docId: string | null): MessageKey | null {
  if (!docId) return msg('ribbon.needsDocument');
  const off = offPageIn(docId);
  if (off.length === 0) return msg('offPage.none');
  if (!off.some((a) => movable(docId, a))) return msg('offPage.noneMovable');
  return null;
}

const movable = (docId: string, a: PdfAnnotationObject): boolean =>
  !isFixed(a) && canEditMarkup(docId, a);

/**
 * Moves every off-page markup that can move back onto its page, page by page,
 * nearby ones together so their spacing is kept: one undo step. Locked and
 * read-only markups, and other people's where they cannot be edited, stay. The
 * moved markups are selected and the view goes to the first one.
 */
export function bringBackOffPage(docId: string): number {
  const scope = annotationCapability()?.forDocument(docId);
  if (!scope) return 0;
  const off = offPageIn(docId).filter((a) => movable(docId, a));
  const pages = [...new Set(off.map((a) => a.pageIndex))].sort((a, b) => a - b);
  let n = 0;
  let first: { page: number; x: number; y: number } | null = null;
  const ids: string[] = [];
  for (const page of pages) {
    const size = pageSizeOf(docId, page);
    if (!size) continue;
    const onPage = off.filter((a) => a.pageIndex === page);
    const moves = bringBackMoves(
      onPage.map((a) => ({ id: a.id, rect: boxOf(a) })),
      size,
    );
    for (const m of moves) {
      const a = onPage.find((x) => x.id === m.id);
      if (!a) continue;
      const move = (): void => {
        scope.moveAnnotation(page, m.id, { x: m.dx, y: m.dy }, 'delta');
      };
      // The whole command is one undo step (M7-04, as a nudge of a selection).
      if (n === 0) move();
      else joinStep(move);
      n++;
      ids.push(m.id);
      first ??= { page, x: a.rect.origin.x + m.dx, y: a.rect.origin.y + m.dy };
    }
  }
  if (n === 0) return 0;
  if (first) goToPoint(first.page, first.x, first.y);
  try {
    scope.setSelection(ids);
  } catch {
    // Selection across pages is the plugin's: the markups are moved either way.
  }
  announceTransfer(docId, t('offPage.broughtBack', { count: n, n: format.number(n, 0) }));
  return n;
}
