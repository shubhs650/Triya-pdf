import { Dismiss20Regular } from '@fluentui/react-icons/svg/dismiss';
import { useStore } from 'zustand';
import { useTranslation } from 'react-i18next';
import { IconButton } from '../../ui/components';
import { closeMarksNote, pageMarksNote } from './pageMarksStore';

/**
 * Over the top of the document after a page insert, delete or move drew the
 * page marks' fields again (M15-12, D-86): a short note that goes by itself.
 * The operation's own Undo takes both back.
 */
export function PageMarksNote({ documentId }: { documentId: string }) {
  const { t } = useTranslation();
  const shown = useStore(pageMarksNote, (s) => s.docId === documentId);
  if (!shown) return null;
  return (
    <section className="permission-banner scale-prompt" aria-label={t('pageMarks.note.name')}>
      <p className="permission-banner-text" data-testid="marks-note" role="status">
        {t('pageMarks.note.text')}
      </p>
      <IconButton
        label={t('frame.closeMessage')}
        icon={<Dismiss20Regular />}
        size="small"
        onClick={closeMarksNote}
      />
    </section>
  );
}
