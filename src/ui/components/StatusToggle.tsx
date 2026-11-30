import type { ReactNode } from 'react';
import { Tooltip } from './Tooltip';

export interface StatusToggleProps {
  /** The accessible name (rule 12), translated (rule 11); shown in the tooltip, not on the bar. */
  label: string;
  pressed: boolean;
  onPressedChange: (pressed: boolean) => void;
  /** The icon: Regular, or Filled while pressed (ADR-010); the caller picks. */
  icon: ReactNode;
  /** Tooltip text, e.g. the label with its shortcut; the label when left out. */
  tooltip?: string;
  /** The shortcut as `aria-keyshortcuts` spells it ("Control+5"), when there is one. */
  keys?: string;
  'data-testid'?: string;
}

/**
 * A status bar toggle (M13-04, D-70): an icon-only button since 2026-11-30 (owner;
 * ADR-036 Amendment 2), at least 28 px tall; its name is the tooltip (with the
 * shortcut where it has one) and stays in the button as hidden text. Pressed shows
 * the accent tint and the Filled icon, `aria-pressed` says so.
 */
export function StatusToggle({
  label,
  pressed,
  onPressedChange,
  icon,
  tooltip,
  keys,
  'data-testid': testId,
}: StatusToggleProps) {
  return (
    <Tooltip content={tooltip ?? label} side="top">
      <button
        type="button"
        className="status-toggle status-toggle--icon ui-focusable"
        aria-pressed={pressed}
        {...(keys ? { 'aria-keyshortcuts': keys } : {})}
        data-testid={testId}
        onClick={() => {
          onPressedChange(!pressed);
        }}
      >
        <span aria-hidden="true" className="status-toggle-icon">
          {icon}
        </span>
        <span className="ui-visually-hidden">{label}</span>
      </button>
    </Tooltip>
  );
}
