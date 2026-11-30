import { Dismiss20Regular } from '@fluentui/react-icons/svg/dismiss';
import { useTranslation } from 'react-i18next';
import { format, msg } from '../../i18n';
import { Button, Dialog, ProgressBar } from '../../ui/components';
import { dialogHelp } from '../help/openHelp';
import { showStatusToast } from '../snapshot/snapshot';
import { closeAutoLink, makeAutoLinks, useAutoLink } from './autoLink';

const n = (v: number): string => format.number(v, 0);

/**
 * Auto-link (M15-06, D-83): finds the addresses in the page text (progress,
 * Cancel), says how many will become links, and makes them on Make links.
 */
export function AutoLinkDialog() {
  const { t } = useTranslation();
  const docId = useAutoLink((s) => s.docId);
  const job = useAutoLink((s) => s.job);
  if (!docId || !job) return null;
  const plan = job.state === 'ready' ? job.plan : null;
  const count = plan?.links.length ?? 0;
  const progress =
    job.state === 'finding' || job.state === 'making'
      ? job.total > 0
        ? job.done / job.total
        : null
      : undefined;
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o && job.state !== 'making') closeAutoLink();
      }}
      title={t('links.auto.title')}
      description={t('links.auto.description')}
      closeIcon={<Dismiss20Regular />}
      help={dialogHelp('links')}
      footer={
        <>
          {plan && count > 0 ? (
            <Button
              label={t('links.auto.make', { count, n: n(count) })}
              variant="primary"
              onClick={() => {
                void makeAutoLinks().then((made) => {
                  showStatusToast(docId, t('links.auto.made', { count: made, n: n(made) }), true);
                });
              }}
            />
          ) : null}
          <Button
            label={t(plan && count === 0 ? msg('links.auto.close') : msg('links.cancel'))}
            disabled={job.state === 'making'}
            onClick={closeAutoLink}
          />
        </>
      }
    >
      <div className="auto-link" data-testid="auto-link">
        {progress !== undefined ? (
          <>
            <p role="status">
              {job.state === 'finding'
                ? job.total > 0
                  ? t('links.auto.finding', { done: n(job.done), total: n(job.total) })
                  : t('links.auto.findingStart')
                : t('links.auto.making')}
            </p>
            <ProgressBar
              label={t(
                job.state === 'finding' ? msg('links.auto.findingName') : msg('links.auto.making'),
              )}
              value={progress}
            />
          </>
        ) : null}
        {job.state === 'failed' ? <p role="alert">{t('links.auto.failed')}</p> : null}
        {plan ? (
          <div role="status" data-testid="auto-link-count">
            <p className="auto-link-count">
              {count > 0 ? t('links.auto.found', { count, n: n(count) }) : t('links.auto.none')}
            </p>
            {count > 0 ? (
              <ul className="auto-link-kinds">
                {plan.web > 0 ? (
                  <li>{t('links.auto.web', { count: plan.web, n: n(plan.web) })}</li>
                ) : null}
                {plan.email > 0 ? (
                  <li>{t('links.auto.email', { count: plan.email, n: n(plan.email) })}</li>
                ) : null}
              </ul>
            ) : null}
            {plan.linked > 0 ? (
              <p className="auto-link-note">
                {t('links.auto.linked', { count: plan.linked, n: n(plan.linked) })}
              </p>
            ) : null}
          </div>
        ) : null}
      </div>
    </Dialog>
  );
}
