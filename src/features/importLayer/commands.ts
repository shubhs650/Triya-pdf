// Import as layer (M15-11, D-82): Organize › Import as Layer, and the Layers
// pane reading its layers again after page changes (an import, its Undo).
import { registerCommand } from '../../app/commands/dispatch';
import { documentStore } from '../../app/store/documentStore';
import { msg } from '../../i18n';
import { pagesBusy } from '../pages/pageOps';
import {
  cancelPlacing,
  closeImportLayer,
  followLayerChanges,
  importDialog,
  importPlacing,
  openImportLayer,
} from './importLayerStore';

/** Busy reasons; the permission itself is checked by `requires`. */
const busy = () => (pagesBusy() ? msg('pages.busy') : null);

export function registerImportLayerCommands(): () => void {
  const offs = [
    registerCommand('organize.importLayer', {
      requiresDocument: true,
      requires: 'modify',
      disabledReason: busy,
      run: () => {
        const id = documentStore.getState().activeId;
        if (id) openImportLayer(id);
      },
    }),
    followLayerChanges(),
    // A closed document's dialog and placement go.
    documentStore.subscribe((s) => {
      const d = importDialog.getState().docId;
      if (d && !s.docs[d]) closeImportLayer();
      const p = importPlacing.getState().placing;
      if (p && !s.docs[p.docId]) cancelPlacing();
    }),
  ];
  return () => {
    for (const o of offs) o();
  };
}
