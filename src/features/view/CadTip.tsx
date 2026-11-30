import { Lightbulb20Regular } from '@fluentui/react-icons/svg/lightbulb';
import { useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Button } from '../../ui/components';
import { answerCadTip, useCadTip } from './cadTipWatch';

/**
 * The one-time CAD tip (M15-08, D-85, ADR-036, Q20): the first time a page of about
 * A2 or larger is shown with the Document preset, a small card in the window's
 * corner asks "Use the CAD mouse?" with Use It and No Thanks. Either answer, or
 * Escape in the card, and it never shows again on this device. It does not take
 * the focus from the page: it is announced politely and Tab reaches it. Settings ›
 * Mouse and Tell Me ("CAD mouse") switch the preset at any time.
 */
export function CadTip() {
  const { t } = useTranslation();
  const open = useCadTip();
  const titleId = useId();
  const textId = useId();
  const card = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = card.current;
    if (!el) return;
    const key = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      answerCadTip(false);
    };
    el.addEventListener('keydown', key);
    return () => {
      el.removeEventListener('keydown', key);
    };
  }, [open]);

  return (
    <div className="cad-tip-region" aria-live="polite">
      {open ? (
        <div
          ref={card}
          className="compare-tip cad-tip"
          role="dialog"
          aria-modal="false"
          aria-labelledby={titleId}
          aria-describedby={textId}
          data-testid="cad-tip"
        >
          <p className="compare-tip-count">
            <span aria-hidden="true" className="compare-tip-icon">
              <Lightbulb20Regular />
            </span>
            {t('mouse.tip.kicker')}
          </p>
          <h2 id={titleId} className="compare-tip-title">
            {t('mouse.tip.title')}
          </h2>
          <p id={textId} className="compare-tip-text">
            {t('mouse.tip.text')}
          </p>
          <div className="compare-tip-actions">
            <Button
              label={t('mouse.tip.no')}
              size="small"
              variant="subtle"
              onClick={() => {
                answerCadTip(false);
              }}
            />
            <Button
              label={t('mouse.tip.yes')}
              size="small"
              variant="primary"
              onClick={() => {
                answerCadTip(true);
              }}
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}
