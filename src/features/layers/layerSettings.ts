// Automatic markup layers on or off (M15-05, D-81): on by default, new
// comments go on "Markups" and new measurements on "Measurements"; off, new
// items go on the active layer only when one is set. One setting for every
// document, kept on this device (localStorage; listed on the Privacy page,
// removed by Clear all local data).
import { createStore, useStore } from 'zustand';

/** localStorage key (storage names keep "pdftools", D-41). */
export const AUTO_LAYERS_STORAGE_KEY = 'pdftools.autoLayers';

function read(): boolean {
  try {
    return localStorage.getItem(AUTO_LAYERS_STORAGE_KEY) !== 'off';
  } catch {
    return true;
  }
}

export const autoLayersStore = createStore<{ on: boolean }>()(() => ({ on: read() }));

export const useAutoLayers = (): boolean => useStore(autoLayersStore, (s) => s.on);

export function setAutoLayers(on: boolean): void {
  autoLayersStore.setState({ on });
  try {
    if (on) localStorage.removeItem(AUTO_LAYERS_STORAGE_KEY);
    else localStorage.setItem(AUTO_LAYERS_STORAGE_KEY, 'off');
  } catch {
    // Not kept (private window): the choice holds until the app closes.
  }
}

/** Clear all local data: back to the default (on). */
export function resetAutoLayers(): void {
  setAutoLayers(true);
}
