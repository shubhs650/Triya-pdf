// Organize › Page Marks (M15-12, D-86): the commands, and keeping the marks
// right after page operations.
import { registerCommand } from '../../app/commands/dispatch';
import { documentStore } from '../../app/store/documentStore';
import type { MarkKind } from '../../model/pageMarks';
import { pagesBusy } from '../pages/pageOps';
import { msg } from '../../i18n';
import {
  closeMarksNote,
  closePageMarks,
  followPageOps,
  openPageMarks,
  pageMarksDialog,
  pageMarksNote,
  removePageMarks,
  updatePageMarks,
} from './pageMarksStore';

const activeId = (): string | null => documentStore.getState().activeId;

/** Busy reasons; the permission itself is checked by `requires`. */
const busy = () => (pagesBusy() ? msg('pages.busy') : null);

export function registerPageMarkCommands(): () => void {
  const open = (kind?: MarkKind) => () => {
    const id = activeId();
    if (id) void openPageMarks(id, kind);
  };
  const handler = (run: () => void) => ({
    requiresDocument: true,
    requires: 'modify' as const,
    disabledReason: busy,
    run,
  });
  const offs = [
    registerCommand('organize.pageMarks', handler(open())),
    registerCommand('organize.headerFooter', handler(open('headerFooter'))),
    registerCommand('organize.pageNumbers', handler(open('pageNumbers'))),
    registerCommand('organize.watermark', handler(open('watermark'))),
    registerCommand(
      'organize.updatePageMarks',
      handler(() => {
        const id = activeId();
        if (id) void updatePageMarks(id);
      }),
    ),
    registerCommand(
      'organize.removePageMarks',
      handler(() => {
        const id = activeId();
        if (id) void removePageMarks(id);
      }),
    ),
    followPageOps(),
    // A closed document's dialog and note go.
    documentStore.subscribe((s) => {
      const d = pageMarksDialog.getState().docId;
      if (d && !s.docs[d]) closePageMarks();
      const n = pageMarksNote.getState().docId;
      if (n && !s.docs[n]) closeMarksNote();
    }),
  ];
  return () => {
    for (const o of offs) o();
  };
}
