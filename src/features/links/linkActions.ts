// What the Links pane and the Properties pane do to links (M15-06, D-83): Go
// to, Edit, Delete and Check links; and what follows every link change (the
// page's link buttons read again, the highlight mode staged for the file).
import { PdfAnnotationSubtype } from '@embedpdf/models';
import type { AnnotationCapability } from '@embedpdf/plugin-annotation';
import type { PluginRegistry } from '@embedpdf/core';
import { recordError } from '../../app/diagnostics';
import { documentStore, securityOf } from '../../app/store/documentStore';
import { isHighlight, type TriyaLink } from '../../model/links/linkTypes';
import { allows } from '../../model/permissions';
import { annotationCapability } from '../annotate/selection';
import { openLinkEdit } from '../annotate/tools/linkEdit';
import { draftOf } from '../annotate/tools/linkTarget';
import { settleEdits, syncLive } from '../pages/pageOps';
import { goToPoint } from '../view/controller';
import { capability, renderEngine, workClient } from '../view/host';
import { invalidateLinks } from '../view/pageLinks';
import { linksStore, setCheck } from './linksStore';

/** Links can be changed: the document allows comments (rule 9). */
export function canEditLinks(docId: string): boolean {
  const meta = documentStore.getState().docs[docId]?.meta;
  return !!meta && allows(securityOf(meta), 'annotate');
}

const pageCountOf = (docId: string): number =>
  documentStore.getState().docs[docId]?.meta.pageCount ?? 1;

/** Go to: the page shows the link, and the link is selected (its style in Properties). */
export function showLink(docId: string, link: TriyaLink): void {
  goToPoint(link.pageIndex, link.rect.origin.x, link.rect.origin.y);
  try {
    annotationCapability()?.forDocument(docId).selectAnnotation(link.pageIndex, link.id);
  } catch {
    // The plugin's document state comes with the document's load.
  }
}

/** Edit…: the Link dialog on the link's own target. */
export function editLink(docId: string, link: TriyaLink): void {
  if (!canEditLinks(docId) || link.flags?.includes('locked')) return;
  openLinkEdit(docId, link.pageIndex, link.id, { draft: draftOf(link, pageCountOf(docId)) });
}

/** Delete: one undo step. */
export function deleteLink(docId: string, link: TriyaLink): void {
  if (!canEditLinks(docId) || link.flags?.includes('locked')) return;
  annotationCapability()?.forDocument(docId).deleteAnnotation(link.pageIndex, link.id);
}

const running = new Map<string, AbortController>();

/**
 * Check links: the Work worker reads every link of the document as it is now
 * (unsaved changes included) and names the ones that go nowhere. Progress and
 * Cancel in the pane (rule 2).
 */
export async function checkLinks(docId: string): Promise<void> {
  running.get(docId)?.abort();
  const ac = new AbortController();
  running.set(docId, ac);
  setCheck(docId, { state: 'running', done: 0, total: 0 });
  try {
    await settleEdits(docId);
    await syncLive(docId);
    ac.signal.throwIfAborted();
    const result = await workClient().run(
      'checkLinks',
      { docId },
      {
        signal: ac.signal,
        onProgress: (p) => {
          if (!ac.signal.aborted) setCheck(docId, { state: 'running', ...p });
        },
      },
    ).promise;
    if (!ac.signal.aborted) setCheck(docId, { state: 'done', result });
  } catch (err) {
    if (ac.signal.aborted) return;
    recordError('links.check', err);
    setCheck(docId, { state: 'failed' });
  } finally {
    if (running.get(docId) === ac) running.delete(docId);
  }
}

/** Cancel of a running Check links: the pane goes back to no check. */
export function cancelCheck(docId: string): void {
  running.get(docId)?.abort();
  running.delete(docId);
  setCheck(docId, null);
}

/** The highlight mode goes into the file with the next Ctrl+S (PDFium can't write /H). */
async function stageHighlight(docId: string, page: number, id: string, h: string): Promise<void> {
  try {
    await renderEngine().rpc.call('stageObjects', {
      docId,
      target: { page, annot: id },
      set: { H: { name: h } },
    }).promise;
    documentStore.getState().markDirty(docId);
  } catch (err) {
    recordError('links.highlight', err);
  }
}

/** Called once the plugin registry is up (DocumentHost); returns the unsubscribe. */
export function installLinks(registry: PluginRegistry): () => void {
  let cap: AnnotationCapability;
  try {
    cap = capability<AnnotationCapability>(registry, 'annotation');
  } catch {
    return () => undefined;
  }
  return cap.onAnnotationEvent((e) => {
    if (e.type === 'loaded') return;
    if (e.annotation.type !== PdfAnnotationSubtype.LINK || !e.committed) return;
    const docId = e.documentId;
    const a = e.annotation as TriyaLink;
    // A link changed or deleted since Check links: its problem is no longer known.
    const check = linksStore.getState().checks[docId];
    if (check?.state === 'done' && check.result.problems.some((p) => p.id === a.id))
      setCheck(docId, {
        state: 'done',
        result: {
          ...check.result,
          problems: check.result.problems.filter((p) => p.id !== a.id),
        },
      });
    const h =
      e.type === 'update' && 'highlight' in e.patch
        ? (e.patch as { highlight?: unknown }).highlight
        : e.type === 'create'
          ? a.highlight
          : undefined;
    if (isHighlight(h))
      void stageHighlight(docId, a.pageIndex, a.id, h).then(() => {
        invalidateLinks(docId, a.pageIndex);
      });
    else invalidateLinks(docId, a.pageIndex);
  });
}
