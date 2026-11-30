// Return to Select after each markup (M15-08, D-85, ADR-036, Q26): a setting, off
// by default. Tools keep staying on after each markup as before; with the setting on,
// the markup and measuring tools go back to Select once they have made one markup,
// and Previous tool (W) picks the tool up again.
//
// A new markup is one the plugin's createAnnotation makes while such a tool is on:
// Redo and the Undo of a delete put markups back without it, and paste and import
// reload the page's markups, so none of them turns a tool off.
import type { PluginRegistry } from '@embedpdf/core';
import { appStore, type Tool } from '../../app/store/appStore';
import { mouseSettingsStore } from '../view/mouseSettings';
import { isDrawTool } from './tools/drawModel';
import { isMarkupTool } from './tools/markupModel';

/** Drawing tools that are not markup tools, or that end by themselves already. */
const NOT_ONE_SHOT: ReadonlySet<string> = new Set([
  'calibrate',
  'scaleViewport',
  'measureCutout',
  'signatureStamp',
  'signatureInk',
  'formTextField',
  'formCheckbox',
  'formRadioButton',
  'formListbox',
  'formCombobox',
]);

/** Whether `tool` makes markups and so goes back to Select after one, with the setting on. */
export const isOneShot = (tool: Tool): boolean =>
  isMarkupTool(tool) || (isDrawTool(tool) && !NOT_ONE_SHOT.has(tool));

interface CreateInternals {
  createAnnotation(...args: unknown[]): void;
}

/** Called once the plugin registry is up (DocumentHost); returns the uninstall. */
export function installReturnToSelect(registry: PluginRegistry): () => void {
  const plugin = registry.getPlugin('annotation') as unknown as CreateInternals | null;
  if (!plugin || typeof plugin.createAnnotation !== 'function') return () => undefined;
  const create = plugin.createAnnotation.bind(plugin);
  let pending: ReturnType<typeof setTimeout> | undefined;
  plugin.createAnnotation = (...args: unknown[]) => {
    const tool = appStore.getState().tool;
    create(...args);
    if (!mouseSettingsStore.getState().returnToSelect || !isOneShot(tool)) return;
    // After the tool's own handling of its new markup (selecting it, opening its
    // editor or a note's window) has run.
    clearTimeout(pending);
    pending = setTimeout(() => {
      if (appStore.getState().tool === tool) appStore.getState().setTool('select');
    }, 0);
  };
  return () => {
    clearTimeout(pending);
    plugin.createAnnotation = create;
  };
}
