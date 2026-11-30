// Organize › Sheet Names (M15-10, D-86): the command, the box tool's way
// out, and keeping sheet names with their pages after page operations.
import { registerCommand } from '../../app/commands/dispatch';
import { appStore } from '../../app/store/appStore';
import { documentStore } from '../../app/store/documentStore';
import { msg } from '../../i18n';
import { deselectAnnotations } from '../annotate/commands';
import { clearSelection } from '../select/commands';
import { cancelBox, openSheetNames, sheetDialogStore, sheetsBlocked } from './sheetDialog';
import { dropSheets, followPageOps, sheetStore } from './sheetStore';

const activeId = (): string | null => documentStore.getState().activeId;

/** Busy/saving reasons; the permission itself is checked by `requires`. */
function blocked() {
  const id = activeId();
  if (!id) return null;
  const why = sheetsBlocked(id);
  return why === msg('sheets.restricted') ? null : why;
}

export function registerSheetCommands(): () => void {
  const offs = [
    registerCommand('organize.sheetNames', {
      requiresDocument: true,
      requires: 'organizePages',
      disabledReason: blocked,
      run: () => {
        const id = activeId();
        if (!id) return;
        clearSelection();
        deselectAnnotations();
        void openSheetNames(id);
      },
    }),
    followPageOps(),
    // The box tool left (Esc, another tool, the document closed): back to the table.
    appStore.subscribe((s, prev) => {
      if (prev.tool === 'sheetBox' && s.tool !== 'sheetBox') cancelBox();
    }),
    // A closed document's names and table go.
    documentStore.subscribe((s) => {
      for (const id of Object.keys(sheetStore.getState().docs)) if (!s.docs[id]) dropSheets(id);
      const open = sheetDialogStore.getState().docId;
      if (open && !s.docs[open])
        sheetDialogStore.setState({ docId: null, open: false, drawing: null });
    }),
  ];
  return () => {
    for (const o of offs) o();
  };
}
