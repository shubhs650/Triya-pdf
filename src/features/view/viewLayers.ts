// What a render of a document's page content asks for about its drawing layers
// (M15-03, D-80): every layer's state as the view shows them, or undefined to
// draw the document as opened. Filled in by the Layers feature
// (layers/layerViewStore.ts); read where each render request is made (tiles,
// previews, thumbnails, the loupe), so the view code does not depend on it.
type Source = (docId: string) => Record<number, boolean> | undefined;

let source: Source = () => undefined;
/**
 * Print as shown (M15-05): the drawing layers and the markup layers as the view
 * shows them, since a print copy draws the markups too (their /OC).
 */
let markupSource: Source = (docId) => source(docId);

export function viewLayersFor(docId: string): Record<number, boolean> | undefined {
  return source(docId);
}

export function setViewLayersSource(fn: Source, withMarkups?: Source): void {
  source = fn;
  if (withMarkups) markupSource = withMarkups;
}

export function printLayersFor(docId: string): Record<number, boolean> | undefined {
  return markupSource(docId);
}
