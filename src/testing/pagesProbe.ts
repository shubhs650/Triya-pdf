// E2E-only probe for page operations (M4-09). Never part of a production build.
import { runPageOp, pagesBusy, pagesStore, syncLive } from '../features/pages/pageOps';
import { selectionOf } from '../features/pages/selection';
import { currentSheets } from '../features/sheets/sheetStore';
import { readStoredMarks } from '../features/pageMarks/pageMarksStore';
import { hostStore, renderEngine, workClient } from '../features/view/host';
import type { PageOp } from '../engine/renderApi';
import { msg } from '../i18n';
import type { TestHook } from './hook';

export function registerPagesProbe(hook: TestHook): void {
  hook.capabilities['pages'] = {
    /** The viewer's page list: size (rounded), rotation, page object number. */
    info: (docId: string) => {
      const doc = hostStore.getState().registry?.getStore().getState().core.documents[
        docId
      ]?.document;
      return (doc?.pages ?? []).map((p) => ({
        w: Math.round(p.size.width),
        h: Math.round(p.size.height),
        rot: p.rotation,
        obj: p.objectNumber,
      }));
    },
    /** Each page's crop box as the viewer has it, rounded (M11-08·O9). */
    crop: (docId: string) => {
      const doc = hostStore.getState().registry?.getStore().getState().core.documents[
        docId
      ]?.document;
      return (doc?.pages ?? []).map((p) => {
        const c = p.boxes?.crop;
        return c ? [c.left, c.bottom, c.right, c.top].map((v) => Math.round(v)) : null;
      });
    },
    selection: (docId: string) => selectionOf(docId).selected,
    busy: () => pagesBusy(),
    version: (docId: string) => pagesStore.getState().version[docId] ?? 0,
    error: () => pagesStore.getState().error,
    /**
     * RGB of one page point (points, top-left origin) rendered by the Render
     * worker without annotations: page content only (M6-09 flatten).
     */
    pixel: async (docId: string, pageIndex: number, x: number, y: number) => {
      const doc = hostStore.getState().registry?.getStore().getState().core.documents[
        docId
      ]?.document;
      const page = doc?.pages[pageIndex];
      if (!doc || !page) throw new Error('no page');
      const raw = await renderEngine()
        .engine.renderPageRectRaw(
          doc,
          page,
          { origin: { x, y }, size: { width: 1, height: 1 } },
          { scaleFactor: 1, withAnnotations: false },
        )
        .toPromise();
      return [raw.data[0], raw.data[1], raw.data[2]];
    },
    /** Each page's sheet number and title as read now (M15-10, D-86). */
    sheets: (docId: string) => currentSheets(docId),
    /** The page marks stored in the document as read now (M15-12, D-86). */
    marks: async (docId: string) => (await readStoredMarks(docId)).sets,
    /**
     * Import layers as read now (M15-11, D-82): each layer's name, its
     * sub-layers' names and the pages with an import on it, with the placement.
     */
    imports: async (docId: string) => {
      await syncLive(docId);
      const list = await workClient().run('listLayers', { docId }).promise;
      const name = (id: number) => list.layers.find((l) => l.id === id)?.name ?? null;
      const out = [];
      for (const l of list.imports ?? []) {
        const { imports } = await workClient().run('importRead', { docId, layer: l.layer }).promise;
        out.push({
          name: name(l.layer),
          subs: l.subs.map(name),
          pages: imports.map((i) => ({ page: i.page, z: i.z, place: i.place })),
        });
      }
      return out;
    },
    /** One page's text as PDFium reads it (page marks are page content, M15-12). */
    text: async (docId: string, pageIndex: number) => {
      const doc = hostStore.getState().registry?.getStore().getState().core.documents[
        docId
      ]?.document;
      if (!doc) throw new Error('no document');
      return renderEngine().engine.extractText(doc, [pageIndex]).toPromise();
    },
    /** A page operation as the commands run it (perf scenarios). */
    run: (docId: string, op: PageOp) => runPageOp(docId, op, msg('pages.rotating')),
  };
}
