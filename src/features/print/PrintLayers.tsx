import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { format } from '../../i18n';
import { hiddenCount, isFileDefault } from '../../model/layerView';
import { loadLayers, useDocLayers } from '../layers/layerViewStore';

/**
 * Print and Print-Ready with switched drawing layers (M15-03, D-80): the copy
 * prints the layers as shown ("3 layers hidden"), or, ticked, as the file's
 * default. Nothing to say when the view is the file's default.
 */
export function PrintLayers({
  docId,
  fileDefault,
  disabled,
  onChange,
}: {
  docId: string;
  fileDefault: boolean;
  disabled: boolean;
  onChange: (fileDefault: boolean) => void;
}) {
  const { t } = useTranslation();
  const d = useDocLayers(docId);
  useEffect(() => {
    void loadLayers(docId);
  }, [docId]);
  if (!d.list || d.list.layers.length === 0 || isFileDefault(d.list.layers, d.switches))
    return null;
  const hidden = hiddenCount(d.list.layers, d.switches);
  return (
    <fieldset data-testid="print-layers">
      <legend>{t('print.layers.legend')}</legend>
      <p className="print-note">
        {fileDefault
          ? t('print.layers.asFile')
          : t('print.layers.hidden', { count: hidden, n: format.number(hidden, 0) })}
      </p>
      <label className="scale-radio">
        <input
          type="checkbox"
          checked={fileDefault}
          disabled={disabled}
          onChange={(e) => {
            onChange(e.currentTarget.checked);
          }}
        />
        {t('print.layers.useDefault')}
      </label>
    </fieldset>
  );
}
