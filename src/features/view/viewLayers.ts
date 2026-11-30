// What a render of a document's page content asks for about its drawing layers
// (M15-03, D-80): every layer's state as the view shows them, or undefined to
// draw the document as opened. Filled in by the Layers feature
// (layers/layerViewStore.ts); read where each render request is made (tiles,
// previews, thumbnails, the loupe), so the view code does not depend on it.
type Source = (docId: string) => Record<number, boolean> | undefined;

let source: Source = () => undefined;

export function viewLayersFor(docId: string): Record<number, boolean> | undefined {
  return source(docId);
}

export function setViewLayersSource(fn: Source): void {
  source = fn;
}
