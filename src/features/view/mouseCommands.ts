// Mouse and tool polish (M15-08, D-85, ADR-036): the commands Tell Me and the page
// menu reach (Use the CAD Mouse, Return to Select After Each Markup, Previous Tool,
// Bring Off-Page Markups Back), the mouse's back and forward buttons, and the
// one-time CAD tip's watch.
import { registerCommand, runCommand } from '../../app/commands/dispatch';
import { appStore, type Tool } from '../../app/store/appStore';
import { documentStore, selectActive } from '../../app/store/documentStore';
import { msg } from '../../i18n';
import { BACK_BUTTON, FORWARD_BUTTON, presetOf } from '../../model/mouse';
import { bringBackBlocked, bringBackOffPage } from '../annotate/offPageMarkups';
import { isMeasureTool } from '../measure/measureTools';
import { loadScales } from '../measure/scaleStore';
import { installCadTip } from './cadTipWatch';
import { choosePreset, mouseSettingsStore, setMouseSettings } from './mouseSettings';

const activeId = (): string | null => selectActive(documentStore.getState())?.meta.id ?? null;

/** Previous Tool: back to the tool in use before this one (M15-08, Q26). */
export function previousTool(): void {
  const s = appStore.getState();
  const to: Tool | null = s.previousTool;
  if (!to || to === s.tool) return;
  // A measuring tool reads the page's scales first, as its own command does.
  const id = activeId();
  if (id && isMeasureTool(to)) void loadScales(id);
  s.setTool(to);
}

/**
 * The mouse's back and forward buttons are Previous View and Next View in both
 * presets (M15-08, D-85), anywhere in the window. The browser's own history move
 * on those buttons (it would leave the app) is stopped.
 */
function installBackForward(): () => void {
  const isSide = (e: MouseEvent): boolean =>
    e.button === BACK_BUTTON || e.button === FORWARD_BUTTON;
  const stop = (e: MouseEvent): void => {
    if (isSide(e)) e.preventDefault();
  };
  const up = (e: MouseEvent): void => {
    if (!isSide(e)) return;
    e.preventDefault();
    void runCommand(e.button === BACK_BUTTON ? 'view.prevView' : 'view.nextView');
  };
  window.addEventListener('mousedown', stop);
  window.addEventListener('mouseup', up);
  window.addEventListener('auxclick', stop);
  return () => {
    window.removeEventListener('mousedown', stop);
    window.removeEventListener('mouseup', up);
    window.removeEventListener('auxclick', stop);
  };
}

export function registerMouseCommands(): () => void {
  const offs = [
    registerCommand('view.cadMouse', {
      isPressed: () => presetOf(mouseSettingsStore.getState()) === 'cad',
      run: () => {
        choosePreset(presetOf(mouseSettingsStore.getState()) === 'cad' ? 'document' : 'cad');
      },
    }),
    registerCommand('view.returnToSelect', {
      isPressed: () => mouseSettingsStore.getState().returnToSelect,
      run: () => {
        setMouseSettings({ returnToSelect: !mouseSettingsStore.getState().returnToSelect });
      },
    }),
    registerCommand('tool.previous', {
      requiresDocument: true,
      disabledReason: () => {
        const s = appStore.getState();
        return s.previousTool && s.previousTool !== s.tool ? null : msg('mouse.noPreviousTool');
      },
      run: previousTool,
    }),
    registerCommand('comment.bringBackOffPage', {
      requires: 'annotate',
      disabledReason: () => bringBackBlocked(activeId()),
      run: () => {
        const id = activeId();
        if (id) bringBackOffPage(id);
      },
    }),
    installBackForward(),
    installCadTip(),
  ];
  return () => {
    for (const off of offs) off();
  };
}
