import { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { shortcutText } from '../../app/keys/labels';
import { msg, type MessageKey } from '../../i18n';
import {
  MIDDLE_USES,
  PRESET_LIST,
  WHEEL_USES,
  ZOOM_SPEEDS,
  presetOf,
  type MiddleUse,
  type MousePreset,
  type WheelUse,
  type ZoomSpeed,
} from '../../model/mouse';
import { choosePreset, setMouseSettings, useMouseSettings } from '../view/mouseSettings';

const PRESET_NAMES: Readonly<Record<MousePreset, { label: MessageKey; hint: MessageKey }>> = {
  document: { label: msg('settings.mouse.document'), hint: msg('settings.mouse.documentHint') },
  cad: { label: msg('settings.mouse.cad'), hint: msg('settings.mouse.cadHint') },
};
const WHEEL_NAMES: Readonly<Record<WheelUse, MessageKey>> = {
  scroll: msg('settings.mouse.wheelScroll'),
  zoom: msg('settings.mouse.wheelZoom'),
};
const MIDDLE_NAMES: Readonly<Record<MiddleUse, MessageKey>> = {
  pan: msg('settings.mouse.middlePan'),
  panFit: msg('settings.mouse.middlePanFit'),
  scroll: msg('settings.mouse.middleScroll'),
};
const SPEED_NAMES: Readonly<Record<ZoomSpeed, MessageKey>> = {
  slow: msg('settings.mouse.slow'),
  normal: msg('settings.mouse.normal'),
  fast: msg('settings.mouse.fast'),
};

/**
 * File → Settings → Mouse and tools (M15-08, D-85, ADR-036): the Document (default)
 * or CAD preset, the separate settings under it (what the wheel does, the middle
 * button, the zoom speed; settings that match neither preset read "Custom"), and
 * Return to Select after each markup. Kept on this device. Tell Me finds "CAD
 * mouse" and "Return to Select" too.
 */
export function MouseSection() {
  const { t } = useTranslation();
  const s = useMouseSettings((x) => x);
  const preset = presetOf(s);
  const presetName = useId();
  const wheelName = useId();
  const middleName = useId();
  const middleHint = useId();
  const speedName = useId();
  const customId = useId();
  const bothId = useId();
  const selectHint = useId();
  return (
    <div className="profile-section" data-testid="mouse-section">
      <h3 className="local-data-title">{t('settings.mouse.title')}</h3>
      <fieldset
        className="appearance-themes"
        aria-describedby={preset ? bothId : `${customId} ${bothId}`}
        data-testid="mouse-presets"
      >
        <legend>{t('settings.mouse.preset')}</legend>
        {PRESET_LIST.map((value) => (
          <label key={value} className="scale-radio mouse-preset">
            <input
              type="radio"
              name={presetName}
              value={value}
              checked={preset === value}
              onChange={() => {
                choosePreset(value);
              }}
            />
            <span>
              {t(PRESET_NAMES[value].label)}
              <span className="ui-field-hint mouse-preset-hint">{t(PRESET_NAMES[value].hint)}</span>
            </span>
          </label>
        ))}
        {preset ? null : (
          <p id={customId} className="ui-field-hint appearance-hint" data-testid="mouse-custom">
            {t('settings.mouse.custom')}
          </p>
        )}
        <p id={bothId} className="ui-field-hint appearance-hint">
          {t('settings.mouse.both')}
        </p>
      </fieldset>
      <fieldset className="appearance-themes">
        <legend>{t('settings.mouse.wheel')}</legend>
        {WHEEL_USES.map((value) => (
          <label key={value} className="scale-radio">
            <input
              type="radio"
              name={wheelName}
              value={value}
              checked={s.wheel === value}
              onChange={() => {
                setMouseSettings({ wheel: value });
              }}
            />
            {t(WHEEL_NAMES[value])}
          </label>
        ))}
      </fieldset>
      <fieldset
        className="appearance-themes"
        aria-describedby={s.middle === 'scroll' ? middleHint : undefined}
        data-testid="mouse-middle"
      >
        <legend>{t('settings.mouse.middle')}</legend>
        {MIDDLE_USES.map((value) => (
          <label key={value} className="scale-radio">
            <input
              type="radio"
              name={middleName}
              value={value}
              checked={s.middle === value}
              onChange={() => {
                setMouseSettings({ middle: value });
              }}
            />
            {t(MIDDLE_NAMES[value])}
          </label>
        ))}
        {s.middle === 'scroll' ? (
          <p id={middleHint} className="ui-field-hint appearance-hint">
            {t('settings.mouse.middleScrollHint')}
          </p>
        ) : null}
      </fieldset>
      <fieldset className="appearance-themes">
        <legend>{t('settings.mouse.speed')}</legend>
        {ZOOM_SPEEDS.map((value) => (
          <label key={value} className="scale-radio">
            <input
              type="radio"
              name={speedName}
              value={value}
              checked={s.zoomSpeed === value}
              onChange={() => {
                setMouseSettings({ zoomSpeed: value });
              }}
            />
            {t(SPEED_NAMES[value])}
          </label>
        ))}
      </fieldset>
      <label className="scale-radio">
        <input
          type="checkbox"
          checked={s.returnToSelect}
          aria-describedby={selectHint}
          onChange={(e) => {
            setMouseSettings({ returnToSelect: e.currentTarget.checked });
          }}
        />
        {t('settings.mouse.returnToSelect')}
      </label>
      <p id={selectHint} className="ui-field-hint appearance-hint">
        {t('settings.mouse.returnToSelectHint', { key: shortcutText('tool.previous', t) })}
      </p>
      <p className="local-data-note">{t('settings.mouse.note')}</p>
    </div>
  );
}
