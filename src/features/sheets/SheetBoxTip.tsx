import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/components';
import { focusDocumentView } from '../view/focus';
import { cancelBox, skipTitle, useSheetDialog } from './sheetDialog';

/**
 * Read from Title Block, step by step (M15-10, D-86): a small card beside the
 * page says which box to draw next, with Skip Title and Cancel. It does not
 * take the focus from the page (Esc there also cancels); Tab reaches it.
 * When the box tool starts, the focus goes to the page rather than back to
 * the ribbon button that opened the table, so the first Esc cancels.
 */
export function SheetBoxTip() {
  const { t } = useTranslation();
  const drawing = useSheetDialog((s) => s.drawing);
  const docId = useSheetDialog((s) => s.docId);
  const started = drawing !== null;
  useEffect(() => {
    if (!started || !docId) return;
    // After the table's own focus return (a task queued as it closed).
    const timer = window.setTimeout(() => {
      focusDocumentView(docId);
    }, 0);
    return () => {
      window.clearTimeout(timer);
    };
  }, [started, docId]);
  return (
    <div className="sheet-box-tip-region" aria-live="polite">
      {drawing ? (
        <div
          className="compare-tip sheet-box-tip"
          role="dialog"
          aria-modal="false"
          aria-label={t('sheets.box.heading')}
          data-testid="sheet-box-tip"
        >
          <p className="compare-tip-count">
            {drawing === 'number' ? t('sheets.box.step1') : t('sheets.box.step2')}
          </p>
          <h2 className="compare-tip-title">{t('sheets.box.heading')}</h2>
          <p className="compare-tip-text">
            {drawing === 'number' ? t('sheets.box.number') : t('sheets.box.title')}
          </p>
          <div className="compare-tip-actions">
            <Button
              label={t('sheets.box.cancel')}
              size="small"
              variant="subtle"
              onClick={cancelBox}
            />
            {drawing === 'title' ? (
              <Button
                label={t('sheets.box.skip')}
                size="small"
                variant="primary"
                onClick={skipTitle}
              />
            ) : null}
          </div>
        </div>
      ) : null}
    </div>
  );
}
