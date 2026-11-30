// Organize's Page Marks button (M15-12, D-86, ADR-036 decision 9): the main
// part opens the dialog on the last kind used; its arrow lists Header &
// Footer, Page Numbers, Watermark, Update and Remove. Two toolbar stops, each
// with its own accessible name.
import { ChevronDown12Regular } from '@fluentui/react-icons/svg/chevron-down';
import { forwardRef, type Ref } from 'react';
import { useTranslation } from 'react-i18next';
import type { CommandDef } from '../../app/commands';
import { RibbonButton } from '../../app/ribbon/RibbonButton';
import { CommandDropdown, type ContextMenuEntry } from '../../ui/components';

export interface PageMarksSplitButtonProps {
  command: CommandDef;
  large: boolean;
  mainRef: Ref<HTMLButtonElement>;
  arrowRef: Ref<HTMLButtonElement>;
  mainTabIndex: number;
  arrowTabIndex: number;
}

const PAGE_MARKS_MENU: ContextMenuEntry[] = [
  { kind: 'command', id: 'organize.headerFooter' },
  { kind: 'command', id: 'organize.pageNumbers' },
  { kind: 'command', id: 'organize.watermark' },
  { kind: 'separator', key: 'marks-sep' },
  { kind: 'command', id: 'organize.updatePageMarks' },
  { kind: 'command', id: 'organize.removePageMarks' },
];

export function PageMarksSplitButton({
  command,
  large,
  mainRef,
  arrowRef,
  mainTabIndex,
  arrowTabIndex,
}: PageMarksSplitButtonProps) {
  const { t } = useTranslation();
  const label = t('pageMarks.menu');
  return (
    <span className="ribbon-split" data-split={command.id}>
      <RibbonButton ref={mainRef} command={command} large={large} tabIndex={mainTabIndex} />
      <CommandDropdown
        label={label}
        entries={PAGE_MARKS_MENU}
        trigger={<MarksArrow ref={arrowRef} label={label} tabIndex={arrowTabIndex} />}
      />
    </span>
  );
}

const MarksArrow = forwardRef<HTMLButtonElement, { label: string; tabIndex: number }>(
  function MarksArrow({ label, tabIndex, ...rest }, ref) {
    return (
      <button
        ref={ref}
        type="button"
        className="ribbon-split-arrow ui-focusable"
        data-page-marks-menu=""
        tabIndex={tabIndex}
        aria-label={label}
        title={label}
        // Radix's trigger props (aria-haspopup, aria-expanded, handlers) come through `rest`.
        {...rest}
      >
        <ChevronDown12Regular aria-hidden className="ribbon-split-chevron" />
      </button>
    );
  },
);
