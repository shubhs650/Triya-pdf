import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { setAutoLayers, useAutoLayers } from '../layers/layerSettings';

/**
 * File → Settings → Markup layers (M15-05, D-81): whether the first comment
 * goes on a new layer "Markups" and the first measurement on "Measurements".
 * On by default; off, new items go on the active layer only when one is set.
 * Kept on this device.
 */
export function LayersSection() {
  const { t } = useTranslation();
  const on = useAutoLayers();
  const hint = useId();
  return (
    <div className="profile-section" data-testid="layers-section">
      <h3 className="local-data-title">{t('settings.layers.title')}</h3>
      <label className="scale-radio">
        <input
          type="checkbox"
          checked={on}
          aria-describedby={hint}
          onChange={(e) => {
            setAutoLayers(e.currentTarget.checked);
          }}
        />
        {t('settings.layers.auto')}
      </label>
      <p id={hint} className="ui-field-hint appearance-hint">
        {t('settings.layers.autoHint')}
      </p>
      <p className="local-data-note">{t('settings.layers.note')}</p>
    </div>
  );
}
