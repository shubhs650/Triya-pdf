// The mouse settings (M15-08, D-85, ADR-036): the Document or CAD preset and the
// separate settings under it, Return to Select after each markup, and whether the
// one-time CAD tip was shown. One set for every document, kept on this device
// (localStorage; listed on the Privacy page, removed by Clear all local data).
import { createStore, useStore } from 'zustand';
import { notify } from '../../app/commands/dispatch';
import {
  DEFAULT_MOUSE,
  PRESETS,
  parseMouseSettings,
  type MousePreset,
  type MouseSettings,
} from '../../model/mouse';

/** localStorage key (storage names keep "pdftools", D-41). */
export const MOUSE_STORAGE_KEY = 'pdftools.mouse';

function read(): MouseSettings {
  try {
    return parseMouseSettings(localStorage.getItem(MOUSE_STORAGE_KEY));
  } catch {
    return { ...DEFAULT_MOUSE };
  }
}

export const mouseSettingsStore = createStore<MouseSettings>()(() => read());

export function useMouseSettings<T>(fn: (s: MouseSettings) => T): T {
  return useStore(mouseSettingsStore, fn);
}

export function setMouseSettings(patch: Partial<MouseSettings>): void {
  mouseSettingsStore.setState(patch);
  try {
    localStorage.setItem(MOUSE_STORAGE_KEY, JSON.stringify(mouseSettingsStore.getState()));
  } catch {
    // Not kept (private window): the choice holds until the app closes.
  }
  // Tell Me's and the menus' ticks (Use the CAD Mouse, Return to Select) follow.
  notify();
}

/** A preset sets the wheel, the middle button and the zoom speed; it never shows the tip again. */
export function choosePreset(preset: MousePreset): void {
  setMouseSettings({ ...PRESETS[preset], ...(preset === 'cad' ? { cadTipSeen: true } : {}) });
}

/** Clear all local data: back to the defaults (the CAD tip may show once more). */
export function resetMouseSettings(): void {
  mouseSettingsStore.setState({ ...DEFAULT_MOUSE });
  try {
    localStorage.removeItem(MOUSE_STORAGE_KEY);
  } catch {
    // nothing stored
  }
  notify();
}
