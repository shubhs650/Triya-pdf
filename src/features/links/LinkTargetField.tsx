import { useSheetNames } from '../sheets/sheetStore';
import type { PdfAnnotationObject } from '@embedpdf/models';
import { useTranslation } from 'react-i18next';
import { useDocuments } from '../../app/store/documentStore';
import { linkInfo } from '../../model/links/linkInfo';
import { isLink } from '../../model/links/linkTypes';
import { Button } from '../../ui/components';
import { InfoField } from '../annotate/properties/fields';
import { GridSection } from '../annotate/properties/GridSection';
import { problemText, targetText } from './describe';
import { canEditLinks, editLink } from './linkActions';

/**
 * The Properties pane's Link section (M15-06, D-83): where the selected link
 * goes, what is wrong with it when that is plain, and Edit… (the Link dialog).
 */
export function LinkTargetField({
  docId,
  link,
  disabled,
}: {
  docId: string;
  link: PdfAnnotationObject;
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const pageCount = useDocuments((s) => s.docs[docId]?.meta.pageCount ?? 1);
  const sheets = useSheetNames(docId);
  if (!isLink(link)) return null;
  const info = linkInfo(link, pageCount);
  return (
    <GridSection id="link" title={t('annotProps.section.link')}>
      <InfoField label={t('annotProps.link.goesTo')} value={targetText(info, sheets)} />
      {info.problem ? (
        <p className="prop-link-problem" role="note">
          {problemText(info.problem, info)}
        </p>
      ) : null}
      <div className="prop-field prop-link-edit">
        <Button
          label={t('annotProps.link.edit')}
          disabled={disabled || !canEditLinks(docId)}
          onClick={() => {
            editLink(docId, link);
          }}
        />
      </div>
    </GridSection>
  );
}
