// Auto-link (M15-06, D-83): the web and email addresses in the page text
// become link annotations in one step. The Work worker finds them in the text
// the search already extracts (rule 1), the dialog shows how many first, and
// Make links creates them as one undo step, a batch per frame.
import {
  PdfActionType,
  PdfAnnotationBorderStyle,
  PdfAnnotationSubtype,
  uuidV4,
  type PdfAnnotationObject,
} from '@embedpdf/models';
import { createStore, useStore } from 'zustand';
import { recordError } from '../../app/diagnostics';
import { planAutoLinks, type AutoLinkPlan } from '../../model/links/autoLinkPlan';
import { isLink } from '../../model/links/linkTypes';
import { joinStep } from '../annotate/historyJoin';
import { annotationCapability, annotationState } from '../annotate/selection';
import { objectsOf } from '../annotate/comments/commentsStore';
import { settleEdits, syncLive } from '../pages/pageOps';
import { workClient } from '../view/host';
import { canEditLinks } from './linkActions';

export type AutoLinkState =
  | { state: 'finding'; done: number; total: number }
  | { state: 'ready'; plan: AutoLinkPlan }
  | { state: 'making'; done: number; total: number }
  | { state: 'failed' };

interface Store {
  docId: string | null;
  job: AutoLinkState | null;
}

export const autoLinkStore = createStore<Store>()(() => ({ docId: null, job: null }));

export function useAutoLink<T>(selector: (s: Store) => T): T {
  return useStore(autoLinkStore, selector);
}

let finding: AbortController | null = null;

/** Auto-link…: the dialog, counting the addresses not yet linked. */
export async function openAutoLink(docId: string): Promise<void> {
  if (!canEditLinks(docId)) return;
  finding?.abort();
  const ac = new AbortController();
  finding = ac;
  autoLinkStore.setState({ docId, job: { state: 'finding', done: 0, total: 0 } });
  try {
    await settleEdits(docId);
    await syncLive(docId);
    ac.signal.throwIfAborted();
    const { pages } = await workClient().run(
      'linkAddresses',
      { docId },
      {
        signal: ac.signal,
        onProgress: (p) => {
          if (!ac.signal.aborted) autoLinkStore.setState({ job: { state: 'finding', ...p } });
        },
      },
    ).promise;
    const st = annotationState(docId);
    const existing = (st ? objectsOf(st.byUid) : []).filter(isLink).map((l) => ({
      page: l.pageIndex,
      rect: {
        x: l.rect.origin.x,
        y: l.rect.origin.y,
        width: l.rect.size.width,
        height: l.rect.size.height,
      },
    }));
    if (!ac.signal.aborted)
      autoLinkStore.setState({ job: { state: 'ready', plan: planAutoLinks(pages, existing) } });
  } catch (err) {
    if (ac.signal.aborted) return;
    recordError('links.autoLink', err);
    autoLinkStore.setState({ job: { state: 'failed' } });
  } finally {
    if (finding === ac) finding = null;
  }
}

export function closeAutoLink(): void {
  finding?.abort();
  finding = null;
  autoLinkStore.setState({ docId: null, job: null });
}

/** Links made per frame, so no frame is long (rule 1). */
const BATCH = 25;

const frame = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

/** Make links: every planned link, one undo step. Resolves the number made. */
export async function makeAutoLinks(): Promise<number> {
  const { docId, job } = autoLinkStore.getState();
  if (!docId || job?.state !== 'ready') return 0;
  const scope = annotationCapability()?.forDocument(docId);
  const links = job.plan.links;
  if (!scope || links.length === 0) {
    closeAutoLink();
    return 0;
  }
  autoLinkStore.setState({ job: { state: 'making', done: 0, total: links.length } });
  const now = new Date();
  const objectOf = (l: (typeof links)[number]): PdfAnnotationObject => ({
    id: uuidV4(),
    type: PdfAnnotationSubtype.LINK,
    pageIndex: l.page,
    rect: {
      origin: { x: l.rect.x, y: l.rect.y },
      size: { width: l.rect.width, height: l.rect.height },
    },
    target: { type: 'action', action: { type: PdfActionType.URI, uri: l.uri } },
    // Text that already reads as an address needs no border.
    strokeWidth: 0,
    strokeStyle: PdfAnnotationBorderStyle.SOLID,
    flags: ['print'],
    created: now,
    modified: now,
  });
  try {
    for (let i = 0; i < links.length; i += BATCH) {
      const batch = links.slice(i, i + BATCH);
      const create = (): void => {
        for (const l of batch) scope.createAnnotation(l.page, objectOf(l));
      };
      // The first link starts the undo step; the rest join it.
      if (i === 0) {
        const first = batch.shift();
        if (first) scope.createAnnotation(first.page, objectOf(first));
        joinStep(create);
      } else joinStep(create);
      autoLinkStore.setState({
        job: { state: 'making', done: Math.min(links.length, i + BATCH), total: links.length },
      });
      await frame();
    }
  } catch (err) {
    recordError('links.autoLinkMake', err);
  }
  closeAutoLink();
  return links.length;
}
