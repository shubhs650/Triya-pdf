import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { format } from '../../../i18n';
import type { LeftOutByLayers } from '../../../model/measureList';
import { Button } from '../../../ui/components';
import { showMarkupLayers } from '../../layers/markupLayerStore';

/**
 * "2 layers hidden: 14 measurements not counted": the note over the Measurements pane's list (and in the export dialog) when
 * measurements sit on layers the view hides: they are left out of the list,
 * the totals, the summary and the export (M15-07, D-81, plan M15 §7). Show
 * them turns those layers (and the layers they are nested under) back on.
 */
export function HiddenLayersNote({
  docId,
  leftOut,
  showButton = true,
}: {
  docId: string;
  leftOut: LeftOutByLayers;
  showButton?: boolean;
}) {
  const { t } = useTranslation();
  const id = useId();
  if (leftOut.count === 0) return null;
  const text = t('measurements.hiddenNote', {
    layers: t('measurements.hiddenLayers', {
      count: leftOut.layers.length,
      n: format.number(leftOut.layers.length, 0),
    }),
    measurements: t('measurements.notCounted', {
      count: leftOut.count,
      n: format.number(leftOut.count, 0),
    }),
  });
  return (
    <div className="mpane-hidden" data-testid="measure-hidden-note">
      <p id={id} className="mpane-hidden-text" role="status">
        {text}
      </p>
      {showButton ? (
        <Button
          size="small"
          label={t('measurements.showHidden')}
          aria-describedby={id}
          onClick={() => {
            showMarkupLayers(docId, leftOut.layers);
          }}
        />
      ) : null}
    </div>
  );
}
