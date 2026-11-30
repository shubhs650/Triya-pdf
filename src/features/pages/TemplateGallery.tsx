import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { TEMPLATE_KINDS } from '../../model/templates/geometry';
import { TEMPLATE_DETAIL, TEMPLATE_LABEL } from './templateLabels';
import { openNewDialog } from './newChoices';
import { TemplatePreview } from './TemplatePreview';

// File › New's template list (M15-13, D-87): engineering paper next to Blank.
// Each opens the New PDF dialog with that template chosen, for its page size,
// spacing and number of pages.
export function TemplateGallery({ onPicked }: { onPicked: () => void }) {
  const { t } = useTranslation();
  const ids = useId();
  return (
    <section className="template-gallery" aria-labelledby={`${ids}-heading`}>
      <h3 id={`${ids}-heading`} className="template-gallery-heading">
        {t('blank.template.gallery')}
      </h3>
      <p className="backstage-description">{t('blank.template.galleryHint')}</p>
      <ul className="template-gallery-list">
        {TEMPLATE_KINDS.filter((k) => k !== 'blank').map((k) => (
          <li key={k}>
            <button
              type="button"
              className="template-tile ui-focusable"
              aria-describedby={`${ids}-${k}`}
              onClick={() => {
                onPicked();
                openNewDialog(k);
              }}
            >
              <TemplatePreview kind={k} />
              <span className="template-tile-name">{t(TEMPLATE_LABEL[k])}</span>
              <span id={`${ids}-${k}`} className="template-tile-detail">
                {t(TEMPLATE_DETAIL[k])}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
