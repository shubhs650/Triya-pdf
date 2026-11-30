// E2E-only probe for markup layers (M15-05, D-81): each document's markup
// layer tree, which markup is on which layer and the active layer, and a wait
// until every change has been staged. Never shipped.
import {
  docMarkup,
  ensureMarkupLayers,
  lockMarkupLayer,
  moveMarkupsTo,
  newLayer,
  printMarkupLayer,
  settledMarkupLayers,
} from '../features/layers/markupLayerStore';
import type { PrintUsage } from '../model/markupLayers';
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
    /**
     * Pane commands by layer name (M15-15's round trip builds a layered file):
     * a new layer (under `parent`), markups moved onto it, locked, printing.
     */
    command: async (
      docId: string,
      c:
        | { kind: 'new'; name: string; parent?: string }
        | { kind: 'move'; name: string; ids: string[] }
        | { kind: 'lock'; name: string }
        | { kind: 'print'; name: string; usage: PrintUsage },
    ) => {
      await ensureMarkupLayers(docId);
      const keyOf = (n: string | undefined) =>
        n === undefined ? undefined : docMarkup(docId).tree.layers.find((l) => l.name === n)?.key;
      if (c.kind === 'new') {
        const parent = keyOf(c.parent);
        newLayer(docId, { name: c.name, ...(parent ? { parent } : {}) });
      } else {
        const key = keyOf(c.name);
        if (!key) throw new Error(`no layer ${c.name}`);
        if (c.kind === 'move') await moveMarkupsTo(docId, c.ids, key);
        else if (c.kind === 'lock') await lockMarkupLayer(docId, key, true);
        else await printMarkupLayer(docId, key, c.usage);
      }
      await settledMarkupLayers(docId);
    },
  };
}
