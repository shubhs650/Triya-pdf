import { Dismiss20Regular } from '@fluentui/react-icons/svg/dismiss';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDocuments } from '../../../app/store/documentStore';
import { format, msg, type MessageKey } from '../../../i18n';
import { pickPdfFiles } from '../../../storage/fileAccess';
import { Button, Dialog, TextField } from '../../../ui/components';
import { dialogHelp } from '../../help/openHelp';
import {
  cancelSpotPick,
  closeLinkEdit,
  setDraft,
  startSpotPick,
  useLinkEdit,
  useThisView,
} from './linkEdit';
import { inputOf, linkTarget, LINK_KINDS, type LinkError, type LinkKindInput } from './linkTarget';

const KIND_KEYS: Record<LinkKindInput, MessageKey> = {
  page: msg('annotate.link.page'),
  spot: msg('annotate.link.spot'),
  url: msg('annotate.link.url'),
  email: msg('annotate.link.email'),
  file: msg('annotate.link.file'),
};

/**
 * The Link dialog (M3-09; M15-06, D-83): a page or a spot of this document, a
 * web address, an email address, or another PDF by its file name. While a
 * spot is being chosen the dialog steps aside for a small bar over the
 * document with Use this view and Cancel.
 */
export function LinkEditDialog() {
  const target = useLinkEdit((s) => s.target);
  const picking = useLinkEdit((s) => s.picking);
  if (!target) return null;
  if (picking) return <SpotPickBar />;
  return <LinkForm key={target.id} docId={target.docId} isNew={target.isNew} />;
}

function LinkForm({ docId, isNew }: { docId: string; isNew: boolean }) {
  const { t } = useTranslation();
  const pageCount = useDocuments((s) => s.docs[docId]?.meta.pageCount ?? 1);
  const draft = useLinkEdit((s) => s.draft);
  const [error, setError] = useState<LinkError | null>(null);
  const id = useId();
  const formId = `${id}-form`;
  const submit = (): void => {
    const r = linkTarget(inputOf(draft), pageCount);
    if (r.error) setError(r.error);
    else closeLinkEdit(r.target);
  };
  const change = (patch: Parameters<typeof setDraft>[0]): void => {
    setDraft(patch);
    setError(null);
  };
  const spot = draft.spot;
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) closeLinkEdit(null);
      }}
      title={t('annotate.link.title')}
      description={t('annotate.link.description')}
      closeIcon={<Dismiss20Regular />}
      help={dialogHelp('links')}
      footer={
        <>
          <Button
            label={t(isNew ? msg('annotate.link.ok') : msg('annotate.link.save'))}
            variant="primary"
            type="submit"
            form={formId}
          />
          <Button
            label={t('annotate.caret.cancel')}
            onClick={() => {
              closeLinkEdit(null);
            }}
          />
        </>
      }
    >
      <form
        id={formId}
        className="link-edit-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
      >
        <fieldset className="link-edit-kind">
          <legend className="ui-field-label">{t('annotate.link.goesTo')}</legend>
          {LINK_KINDS.map((k) => (
            <label key={k}>
              <input
                type="radio"
                name={`${id}-kind`}
                checked={draft.kind === k}
                onChange={() => {
                  change({ kind: k });
                }}
              />
              {t(KIND_KEYS[k])}
            </label>
          ))}
        </fieldset>
        {draft.kind === 'page' ? (
          <TextField
            label={t('annotate.link.pageNumber', { count: format.number(pageCount, 0) })}
            inputMode="numeric"
            value={draft.page}
            error={
              error === 'pageRange' ? t('annotate.link.pageRange', { count: pageCount }) : undefined
            }
            onChange={(e) => {
              change({ page: e.currentTarget.value });
            }}
          />
        ) : null}
        {draft.kind === 'spot' ? (
          <div className="link-edit-spot">
            <p className="link-edit-spot-text" id={`${id}-spot`} data-testid="link-spot">
              {spot
                ? spot.zoom
                  ? t('annotate.link.spotAt', {
                      page: format.number(spot.page + 1, 0),
                      zoom: format.zoom(spot.zoom),
                    })
                  : t('annotate.link.spotPage', { page: format.number(spot.page + 1, 0) })
                : t('annotate.link.noSpot')}
            </p>
            <Button
              label={t(spot ? msg('annotate.link.chooseAgain') : msg('annotate.link.chooseSpot'))}
              aria-describedby={`${id}-spot`}
              onClick={startSpotPick}
            />
            {error === 'spot' ? (
              <p className="ui-field-error" role="alert">
                {t('annotate.link.spotMissing')}
              </p>
            ) : null}
          </div>
        ) : null}
        {draft.kind === 'url' ? (
          <TextField
            label={t('annotate.link.address')}
            type="url"
            value={draft.url}
            error={error === 'url' ? t('annotate.link.badUrl') : undefined}
            onChange={(e) => {
              change({ url: e.currentTarget.value });
            }}
          />
        ) : null}
        {draft.kind === 'email' ? (
          <TextField
            label={t('annotate.link.emailAddress')}
            type="email"
            value={draft.email}
            error={error === 'email' ? t('annotate.link.badEmail') : undefined}
            onChange={(e) => {
              change({ email: e.currentTarget.value });
            }}
          />
        ) : null}
        {draft.kind === 'file' ? (
          <>
            <div className="link-edit-file">
              <TextField
                label={t('annotate.link.fileName')}
                value={draft.file}
                error={error === 'file' ? t('annotate.link.badFile') : undefined}
                onChange={(e) => {
                  change({ file: e.currentTarget.value });
                }}
              />
              <Button
                label={t('annotate.link.pickFile')}
                onClick={() => {
                  void pickPdfFiles().then((files) => {
                    const f = files[0];
                    if (f) change({ file: f.file.name });
                  });
                }}
              />
            </div>
            <TextField
              label={t('annotate.link.filePage')}
              inputMode="numeric"
              value={draft.filePage}
              error={error === 'filePage' ? t('annotate.link.badFilePage') : undefined}
              onChange={(e) => {
                change({ filePage: e.currentTarget.value });
              }}
            />
            <p className="link-edit-note">{t('annotate.link.fileNote')}</p>
          </>
        ) : null}
      </form>
    </Dialog>
  );
}

/**
 * While a spot is chosen: a bar over the document, not modal, so the person
 * can scroll, zoom and turn pages; Use this view takes the view as it is.
 */
function SpotPickBar() {
  const { t } = useTranslation();
  const use = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    use.current?.focus();
    // Esc goes back to the dialog, wherever the focus is (the bar is not modal).
    const onKeyDown = (e: globalThis.KeyboardEvent): void => {
      if (e.key !== 'Escape') return;
      e.preventDefault();
      e.stopPropagation();
      cancelSpotPick();
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
    };
  }, []);
  return (
    <div
      className="link-spot-bar"
      role="region"
      aria-label={t('annotate.link.spotBar')}
      data-testid="link-spot-bar"
    >
      <p className="link-spot-bar-text">{t('annotate.link.spotHint')}</p>
      <Button
        ref={use}
        label={t('annotate.link.useThisView')}
        variant="primary"
        onClick={useThisView}
      />
      <Button label={t('annotate.caret.cancel')} onClick={cancelSpotPick} />
    </div>
  );
}
