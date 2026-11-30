import { Dismiss20Regular } from '@fluentui/react-icons/svg/dismiss';
import { useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { format, msg, type MessageKey } from '../../i18n';
import { MAX_NUMBER, MAX_TITLE } from '../../model/sheetNames';
import { Button, Dialog, TextField } from '../../ui/components';
import { dialogHelp } from '../help/openHelp';
import {
  applySheetNames,
  clearAll,
  closeSheetNames,
  fillRange,
  recognizeEmpty,
  setRow,
  startBox,
  useSheetDialog,
  type RangeErrorKey,
  type Row,
} from './sheetDialog';

// Organize › Sheet Names (M15-10, D-86): one row per page with its sheet
// number and title, edited in place; a number range (pages, prefix, start);
// Read from Title Block; Apply as one undo step. Only the rows in view are
// drawn (a 2,000-sheet set stays quick); the arrow keys and Tab move between
// rows, so every row can be reached from the keyboard (rule 12).

const ROW = 36;
/** Rows drawn above and below the ones in view. */
const OVERSCAN = 6;
const BODY = 320;

const RANGE_ERRORS: Record<RangeErrorKey, MessageKey> = {
  start: msg('sheets.range.errorStart'),
  empty: msg('pages.error.empty'),
  syntax: msg('pages.error.syntax'),
  outOfRange: msg('pages.error.outOfRange'),
  noSelection: msg('pages.error.noSelection'),
};

/** Test ids (never shown). */
const TEST = {
  sheetNamesApply: 'sheet-names-apply',
  sheetNamesClear: 'sheet-names-clear',
  sheetNamesNote: 'sheet-names-note',
  sheetRangeFill: 'sheet-range-fill',
  sheetRangePages: 'sheet-range-pages',
  sheetRangePrefix: 'sheet-range-prefix',
  sheetRangeStart: 'sheet-range-start',
  sheetReadBox: 'sheet-read-box',
  sheetRecognize: 'sheet-recognize',
  sheetRow: 'sheet-row',
} as const;

type Field = 'number' | 'title';

export function SheetNamesDialog() {
  const { t } = useTranslation();
  const open = useSheetDialog((s) => s.open);
  const docId = useSheetDialog((s) => s.docId);
  // Closed for the box tool: the focus goes to the page (SheetBoxTip), not the ribbon.
  const drawing = useSheetDialog((s) => s.drawing !== null);
  if (!docId) return null;
  return (
    <Dialog
      open={open}
      onOpenChange={(o) => {
        if (!o) closeSheetNames();
      }}
      title={t('sheets.title')}
      description={t('sheets.description')}
      closeIcon={<Dismiss20Regular />}
      className="sheet-names-dialog"
      help={dialogHelp('organize-pages')}
      returnFocus={!drawing}
      footer={<Footer />}
    >
      <Body />
    </Dialog>
  );
}

function Footer() {
  const { t } = useTranslation();
  const rows = useSheetDialog((s) => s.rows);
  return (
    <>
      <Button
        label={t('sheets.clearAll')}
        variant="subtle"
        disabled={!rows}
        onClick={clearAll}
        data-testid={TEST.sheetNamesClear}
      />
      <Button label={t('sheets.cancel')} onClick={closeSheetNames} />
      <Button
        label={t('sheets.apply')}
        variant="primary"
        disabled={!rows}
        onClick={() => {
          void applySheetNames();
        }}
        data-testid={TEST.sheetNamesApply}
      />
    </>
  );
}

function Body() {
  const { t } = useTranslation();
  const rows = useSheetDialog((s) => s.rows);
  const empty = useSheetDialog((s) => s.empty);
  const read = useSheetDialog((s) => s.read);
  const error = useSheetDialog((s) => s.error);
  const [pages, setPages] = useState('');
  const [prefix, setPrefix] = useState('');
  const [start, setStart] = useState('');
  const [rangeError, setRangeError] = useState<RangeErrorKey | null>(null);
  const review = rows ? rows.filter((r) => r.review).length : 0;

  return (
    <>
      <div className="sheet-names-tools" role="group" aria-label={t('sheets.range.heading')}>
        <TextField
          className="sheet-names-range-pages"
          label={t('sheets.range.pages')}
          placeholder={t('sheets.range.pagesHint')}
          value={pages}
          onChange={(e) => {
            setPages(e.target.value);
            setRangeError(null);
          }}
          data-testid={TEST.sheetRangePages}
        />
        <TextField
          className="sheet-names-range-prefix"
          label={t('sheets.range.prefix')}
          value={prefix}
          maxLength={MAX_NUMBER}
          onChange={(e) => {
            setPrefix(e.target.value);
          }}
          data-testid={TEST.sheetRangePrefix}
        />
        <TextField
          className="sheet-names-range-start"
          label={t('sheets.range.start')}
          value={start}
          inputMode="numeric"
          onChange={(e) => {
            setStart(e.target.value);
            setRangeError(null);
          }}
          data-testid={TEST.sheetRangeStart}
        />
        <Button
          label={t('sheets.range.fill')}
          disabled={!rows}
          onClick={() => {
            setRangeError(fillRange(pages, prefix, start));
          }}
          data-testid={TEST.sheetRangeFill}
        />
        <span className="sheet-names-divider" aria-hidden="true" />
        <Button
          label={t('sheets.readBox')}
          disabled={!rows}
          onClick={startBox}
          data-testid={TEST.sheetReadBox}
        />
      </div>
      {rangeError ? (
        <p className="ui-field-error" role="alert">
          {t(RANGE_ERRORS[rangeError])}
        </p>
      ) : null}
      {error ? (
        <p className="ui-field-error" role="alert">
          {t(error)}
        </p>
      ) : null}
      {read || empty.length ? (
        <div className="sheet-names-note" role="status" data-testid={TEST.sheetNamesNote}>
          {read ? (
            <span>
              {read.recognized
                ? t('sheets.recognized', { count: read.filled, n: format.number(read.filled, 0) })
                : t('sheets.read', { count: read.filled, n: format.number(read.filled, 0) })}{' '}
              {review ? t('sheets.check', { count: review, n: format.number(review, 0) }) : null}
            </span>
          ) : null}
          {empty.length ? (
            <>
              <span>
                {t('sheets.noText', { count: empty.length, n: format.number(empty.length, 0) })}
              </span>
              <Button
                size="small"
                label={t('sheets.recognize')}
                onClick={() => {
                  void recognizeEmpty();
                }}
                data-testid={TEST.sheetRecognize}
              />
            </>
          ) : null}
        </div>
      ) : null}
      {rows ? <Table rows={rows} /> : <p>{t('sheets.loading')}</p>}
    </>
  );
}

function Table({ rows }: { rows: readonly Row[] }) {
  const { t } = useTranslation();
  const body = useRef<HTMLDivElement>(null);
  const [scroll, setScroll] = useState(0);
  const first = Math.max(0, Math.floor(scroll / ROW) - OVERSCAN);
  const last = Math.min(rows.length - 1, Math.ceil((scroll + BODY) / ROW) + OVERSCAN);

  /** Focuses `field` of row `i`, scrolling it into view first (it may not be drawn yet). */
  const focusCell = (i: number, field: Field): void => {
    const el = body.current;
    if (!el || i < 0 || i >= rows.length) return;
    const top = i * ROW;
    if (top < el.scrollTop) el.scrollTop = top;
    else if (top + ROW > el.scrollTop + el.clientHeight) el.scrollTop = top + ROW - el.clientHeight;
    setScroll(el.scrollTop);
    requestAnimationFrame(() => {
      el.querySelector<HTMLInputElement>(
        `[data-row="${String(i)}"][data-field="${field}"]`,
      )?.focus();
    });
  };

  const onKey = (e: KeyboardEvent<HTMLInputElement>, i: number, field: Field): void => {
    const next = (to: number, f: Field) => {
      if (to < 0 || to >= rows.length) return;
      e.preventDefault();
      focusCell(to, f);
    };
    if (e.key === 'ArrowDown' || (e.key === 'Enter' && !e.shiftKey)) next(i + 1, field);
    else if (e.key === 'ArrowUp' || (e.key === 'Enter' && e.shiftKey)) next(i - 1, field);
    // Tab leaves the last drawn row: the next row is drawn and takes the focus.
    else if (e.key === 'Tab' && !e.shiftKey && field === 'title') next(i + 1, 'number');
    else if (e.key === 'Tab' && e.shiftKey && field === 'number') next(i - 1, 'title');
  };

  const items = [];
  for (let i = first; i <= last; i++) {
    const r = rows[i];
    if (!r) continue;
    const page = format.number(i + 1, 0);
    items.push(
      <div
        key={i}
        role="row"
        aria-rowindex={i + 2}
        className={`sheet-names-row${r.review ? ' sheet-names-row--review' : ''}`}
        style={{ top: i * ROW }}
        data-testid={TEST.sheetRow}
      >
        <span role="cell">{page}</span>
        <span role="cell">
          <input
            type="text"
            aria-label={t('sheets.numberOf', { page })}
            value={r.number}
            maxLength={MAX_NUMBER}
            data-row={i}
            data-field="number"
            onChange={(e) => {
              setRow(i, { number: e.target.value });
            }}
            onKeyDown={(e) => {
              onKey(e, i, 'number');
            }}
          />
        </span>
        <span role="cell">
          <input
            type="text"
            aria-label={t('sheets.titleOf', { page })}
            value={r.title}
            maxLength={MAX_TITLE}
            data-row={i}
            data-field="title"
            onChange={(e) => {
              setRow(i, { title: e.target.value });
            }}
            onKeyDown={(e) => {
              onKey(e, i, 'title');
            }}
          />
        </span>
        <span role="cell" className="sheet-names-check">
          {r.review ? t('sheets.checkRow') : null}
        </span>
      </div>,
    );
  }

  return (
    <div
      className="sheet-names-table"
      role="table"
      aria-label={t('sheets.table')}
      aria-rowcount={rows.length + 1}
    >
      <div role="row" aria-rowindex={1} className="sheet-names-row sheet-names-head">
        <span role="columnheader">{t('sheets.col.page')}</span>
        <span role="columnheader">{t('sheets.col.number')}</span>
        <span role="columnheader">{t('sheets.col.title')}</span>
        <span role="columnheader">
          <span className="ui-visually-hidden">{t('sheets.col.check')}</span>
        </span>
      </div>
      <div
        ref={body}
        className="sheet-names-body"
        role="rowgroup"
        onScroll={(e) => {
          setScroll(e.currentTarget.scrollTop);
        }}
      >
        <div style={{ height: rows.length * ROW }} />
        {items}
      </div>
    </div>
  );
}
