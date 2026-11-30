// E2E-only probe for markup layers (M15-05, D-81): each document's markup
// layer tree, which markup is on which layer and the active layer, and a wait
// until every change has been staged. Never shipped.
import {
  docMarkup,
  ensureMarkupLayers,
  settledMarkupLayers,
} from '../features/layers/markupLayerStore';
import type { TestHook } from './hook';

export function registerLayersProbe(hook: TestHook): void {
  hook.capabilities['layers'] = {
    /** The markup layers by name (parent by name), the markups' layer names, the active layer's name. */
    markup: async (docId: string) => {
      await ensureMarkupLayers(docId);
      await settledMarkupLayers(docId);
      const d = docMarkup(docId);
      const name = (key: string | null | undefined): string | null =>
        key ? (d.tree.layers.find((l) => l.key === key)?.name ?? null) : null;
      return {
        status: d.status,
        error: d.error,
        layers: d.tree.layers.map((l) => ({
          name: l.name,
          parent: name(l.parent),
          locked: l.locked,
          print: l.print ?? null,
          staged: l.num !== undefined,
        })),
        on: Object.fromEntries(Object.entries(d.assign).map(([nm, k]) => [nm, name(k)])),
        active: name(d.active),
      };
    },
  };
}
