// The markup event stream on the main thread (M15-04, D-88, ADR-036; the
// events and the index are model/markupEvents.ts). Fed from:
// - the annotation plugin's committed changes: drawing, editing, deleting, and
//   Undo and Redo, which replay through the plugin, so they announce the same
//   events;
// - reloads of a document's annotations after our own writers changed the
//   file under the plugin (paste and comment import, page operations and
//   flattening, and their undo), compared with the index;
// - `announceMarkup`, for a writer that changes a markup in place without
//   either (none today; layers and imports will use it).
// Nothing visible listens in this release: original authors (authors.ts) and,
// later, collaboration features.
import type { PluginRegistry } from '@embedpdf/core';
import type { PdfAnnotationObject } from '@embedpdf/models';
import type { AnnotationCapability } from '@embedpdf/plugin-annotation';
import { documentStore } from '../../app/store/documentStore';
import {
  MarkupEventBus,
  MarkupIndex,
  type MarkupEvent,
  type MarkupListener,
} from '../../model/markupEvents';
import { capability } from '../view/host';

const bus = new MarkupEventBus();
const index = new MarkupIndex();

export type { MarkupEvent, MarkupListener };

/** Listens to every markup added, changed or deleted in any open document. */
export const onMarkupEvent = (listener: MarkupListener): (() => void) => bus.on(listener);

/** The /T a markup had when this session first saw it (as loaded, or as created). */
export const firstAuthor = (docId: string, nm: string): string | undefined =>
  index.firstAuthor(docId, nm);

/** A writer that changes a markup without the plugin or a reload announces it here. */
export function announceMarkup(
  docId: string,
  kind: 'create' | 'update' | 'delete',
  a: Pick<PdfAnnotationObject, 'id' | 'pageIndex' | 'type' | 'author'>,
): void {
  const e = index.apply(docId, kind, a);
  if (e) bus.emit(e);
}

function allOf(cap: AnnotationCapability, docId: string): PdfAnnotationObject[] {
  try {
    const state = cap.forDocument(docId).getState();
    return Object.values(state.byUid).map((ta) => ta.object);
  } catch {
    return [];
  }
}

/** Called once the plugin registry is up (DocumentHost); returns the unsubscribe. */
export function installMarkupEvents(registry: PluginRegistry): () => void {
  let cap: AnnotationCapability;
  try {
    cap = capability<AnnotationCapability>(registry, 'annotation');
  } catch {
    return () => undefined;
  }
  const offEvents = cap.onAnnotationEvent((e) => {
    if (e.type === 'loaded') {
      for (const ev of index.load(e.documentId, allOf(cap, e.documentId))) bus.emit(ev);
      return;
    }
    // Only what reached the document: the plugin announces each change again when it commits.
    if (!e.committed) return;
    const ev = index.apply(e.documentId, e.type, e.annotation);
    if (ev) bus.emit(ev);
  });
  // A closed document starts again from its next load.
  const offDocs = documentStore.subscribe((s, prev) => {
    if (s.docs === prev.docs) return;
    for (const id of Object.keys(prev.docs)) if (!(id in s.docs)) index.forget(id);
  });
  return () => {
    offEvents();
    offDocs();
  };
}
