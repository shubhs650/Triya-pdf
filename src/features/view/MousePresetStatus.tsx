import { useTranslation } from 'react-i18next';
import { runCommand } from '../../app/commands/dispatch';
import { useDocuments } from '../../app/store/documentStore';
import { presetOf } from '../../model/mouse';
import { Tooltip } from '../../ui/components';
import { CommandIcon } from '../../ui/icons/CommandIcon';
import { useMouseSettings } from './mouseSettings';

const COMMAND = 'view.cadMouse';

/**
 * Status bar (§5): the mouse preset in words, Document or CAD (owner, 2026-11-30;
 * ADR-036 Amendment 2). A click switches to the other preset, as Home › Tools' Use the
 * CAD Mouse does; settings that match neither read "Custom". Its words hide only when
 * the bar folds to level 2 (D-70); the name says the preset either way.
 */
export function MousePresetStatus() {
  const { t } = useTranslation();
  const hasDoc = useDocuments((s) => s.activeId !== null);
  const preset = useMouseSettings((s) => presetOf(s));
  if (!hasDoc) return null;
  const word =
    preset === 'cad'
      ? t('mouse.status.cad')
      : preset === 'document'
        ? t('mouse.status.document')
        : t('mouse.status.custom');
  const name = t('mouse.status.name', { preset: word });
  const tip =
    preset === 'cad'
      ? t('mouse.status.tipCad')
      : preset === 'document'
        ? t('mouse.status.tipDocument')
        : t('mouse.status.tipCustom');
  return (
    <Tooltip content={tip} side="top">
      <button
        type="button"
        className="status-toggle status-mouse ui-focusable"
        aria-label={name}
        data-testid="mouse-preset-status"
        data-preset={preset ?? 'custom'}
        onClick={() => {
          void runCommand(COMMAND);
        }}
      >
        <span aria-hidden="true" className="status-toggle-icon">
          <CommandIcon id={COMMAND} pressed={false} />
        </span>
        <span className="status-toggle-label" aria-hidden="true">
          {word}
        </span>
      </button>
    </Tooltip>
  );
}
