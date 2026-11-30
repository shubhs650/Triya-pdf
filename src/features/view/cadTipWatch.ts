// When the one-time CAD tip shows (M15-08, D-85, ADR-036, Q20): the first time the
// page in view in a document's tab is about A2 or larger (model/mouse.ts
// isDrawingSize) while the mouse is on the Document preset. Answered either way it
// never shows again; choosing the CAD preset anywhere else counts as answered.
import { createStore, useStore } from 'zustand';
import { documentStore } from '../../app/store/documentStore';
import { isDrawingSize, presetOf } from '../../model/mouse';
import { choosePreset, mouseSettingsStore, setMouseSettings } from './mouseSettings';
import { pageSizeOf } from './pagePoint';

const tipStore = createStore<{ open: boolean }>()(() => ({ open: false }));

export const useCadTip = (): boolean => useStore(tipStore, (s) => s.open);

/** Use It (true) or No Thanks (false): either way the tip is done on this device. */
export function answerCadTip(useCad: boolean): void {
  tipStore.setState({ open: false });
  if (useCad) choosePreset('cad');
  setMouseSettings({ cadTipSeen: true });
}

/** Whether the tip may still be offered. */
function wanted(): boolean {
  const m = mouseSettingsStore.getState();
  return !m.cadTipSeen && presetOf(m) === 'document';
}

/** Offers the tip when a drawing-size page is in view; returns the uninstall. */
export function installCadTip(): () => void {
  let checked = '';
  const check = (): void => {
    if (tipStore.getState().open || !wanted()) return;
    const s = documentStore.getState();
    const id = s.activeId;
    const doc = id ? s.docs[id] : undefined;
    // Only a document's own tab: not a comparison's notes.
    if (!id || !doc || doc.meta.role === 'notes' || s.activeTab !== id) return;
    const key = `${id}:${String(doc.view.page)}`;
    if (key === checked) return;
    const size = pageSizeOf(id, doc.view.page);
    // Not laid out yet: asked again on the next change.
    if (!size) return;
    checked = key;
    if (isDrawingSize(size.width, size.height)) tipStore.setState({ open: true });
  };
  const offDocs = documentStore.subscribe(check);
  const offMouse = mouseSettingsStore.subscribe(() => {
    // The CAD preset chosen in Settings or Tell Me while the tip shows: it is done.
    if (tipStore.getState().open && !wanted()) tipStore.setState({ open: false });
  });
  check();
  return () => {
    offDocs();
    offMouse();
  };
}
