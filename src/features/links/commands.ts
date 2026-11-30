// The Links pane's commands (M15-06, D-83), also found by Tell Me: Check links
// opens the pane and checks; Auto-link… opens its dialog.
import { appStore } from '../../app/store/appStore';
import { registerCommand } from '../../app/commands/dispatch';
import { documentStore } from '../../app/store/documentStore';
import { openAutoLink } from './autoLink';
import { checkLinks } from './linkActions';

const activeId = (): string | null => documentStore.getState().activeId;

export function registerLinkCommands(): () => void {
  const offs = [
    registerCommand('links.check', {
      requiresDocument: true,
      run: async () => {
        const id = activeId();
        if (!id) return;
        const a = appStore.getState();
        if (!(a.leftPaneOpen && a.leftPane === 'rail.links')) a.choosePane('rail.links');
        await checkLinks(id);
      },
    }),
    registerCommand('links.autoLink', {
      requires: 'annotate',
      run: async () => {
        const id = activeId();
        if (id) await openAutoLink(id);
      },
    }),
  ];
  return () => {
    for (const off of offs) off();
  };
}
