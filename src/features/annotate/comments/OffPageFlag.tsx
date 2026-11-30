import { Warning16Regular } from '@fluentui/react-icons/svg/warning';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { runCommand } from '../../../app/commands/dispatch';
import { useCommandState } from '../../../app/commands/useCommandState';
import { format } from '../../../i18n';
import { Button } from '../../../ui/components';
import { pageSizeOf } from '../../view/pagePoint';
import { offPageMarkups } from '../offPageMarkups';
import type { Comment } from './commentsModel';

/** The page menu's command the flag's button runs. */
const BRING_BACK = 'comment.bringBackOffPage';

/**
 * The Comments pane's flag for markups outside the page (M15-08, D-85, ADR-036,
 * Q27): "3 outside the page", with Bring Back, the page menu's Bring Off-Page
 * Markups Back. Nothing shows when every markup is on its page; nothing moves
 * on its own.
 */
export function OffPageFlag({ docId, comments }: { docId: string; comments: readonly Comment[] }) {
  const { t } = useTranslation();
  const state = useCommandState(BRING_BACK);
  const count = useMemo(
    () =>
      offPageMarkups(
        comments.map((c) => c.annot),
        (page) => pageSizeOf(docId, page),
      ).length,
    [comments, docId],
  );
  if (count === 0) return null;
  return (
    <div className="comments-offpage" role="status" data-testid="offpage-flag">
      <Warning16Regular aria-hidden="true" className="comments-offpage-icon" />
      <span className="comments-offpage-text">
        {t('offPage.flag', { count, n: format.number(count, 0) })}
      </span>
      <Button
        label={t('offPage.bringBack')}
        size="small"
        variant="subtle"
        disabled={!state.enabled}
        {...(state.enabled ? {} : { title: t(state.reason) })}
        onClick={() => {
          void runCommand(BRING_BACK);
        }}
      />
    </div>
  );
}
