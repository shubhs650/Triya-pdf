import { Dismiss20Regular } from '@fluentui/react-icons/svg/dismiss';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDocuments } from '../../app/store/documentStore';
import { format, msg } from '../../i18n';
import { Button, Dialog } from '../../ui/components';
import { closeLinkDialog, useLinks } from '../view/links';
import { hasPicked, openPendingFile, openTabFor } from './fileLink';

/**
 * Before a link to another PDF is followed (M15-06, D-83): which file and
 * page, and how it will open (its open tab, or a file the person picks once).
 */
export function FileLinkDialog() {
  const { t } = useTranslation();
  const pending = useLinks((s) => s.pendingFile);
  // Tabs opening or closing while the dialog is up change the button.
  useDocuments((s) => s.order);
  const [busy, setBusy] = useState(false);
  if (pending === null) return null;
  const tab = openTabFor(pending.file);
  const label = tab
    ? t('links.file.goToTab')
    : hasPicked(pending.file)
      ? t('links.file.open')
      : t('links.file.choose');
  return (
    <Dialog
      open
      onOpenChange={(open) => {
        if (!open) closeLinkDialog();
      }}
      title={t('links.file.title')}
      description={t('links.file.body', { page: format.number(pending.page + 1, 0) })}
      closeIcon={<Dismiss20Regular />}
      footer={
        <>
          <Button
            label={label}
            variant="primary"
            disabled={busy}
            onClick={() => {
              setBusy(true);
              void openPendingFile().finally(() => {
                setBusy(false);
              });
            }}
          />
          <Button label={t('links.cancel')} onClick={closeLinkDialog} />
        </>
      }
    >
      <p className="link-url" data-testid="link-file">
        {pending.file}
      </p>
      <p className="link-file-note">
        {t(tab ? msg('links.file.inTab') : msg('links.file.pickNote'))}
      </p>
    </Dialog>
  );
}
