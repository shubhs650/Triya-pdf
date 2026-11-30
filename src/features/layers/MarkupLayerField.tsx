import type { PdfAnnotationObject } from '@embedpdf/models';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { depthOf, isLockedLayer } from '../../model/markupLayers';
import { MIXED } from '../annotate/properties/model';
import { SelectField } from '../annotate/properties/fields';
import { useAutoLayers } from './layerSettings';
import {
  ensureMarkupLayers,
  isLayerable,
  moveMarkupsTo,
  setActiveLayer,
  useDocMarkup,
} from './markupLayerStore';

/** The "no layer" choice (a select needs a string value). */
const NONE = '';

/** Each layer as a choice, indented as in the Layers pane; locked layers can't be chosen. */
function useLayerOptions(docId: string, keep: string | null) {
  const m = useDocMarkup(docId);
  useEffect(() => {
    void ensureMarkupLayers(docId);
  }, [docId]);
  return m.tree.layers
    .filter((l) => l.key === keep || !isLockedLayer(m.tree, l.key))
    .map((l) => ({
      value: l.key,
      label: `${' '.repeat(depthOf(m.tree, l.key) * 2)}${l.name}`,
    }));
}

/**
 * The selected markups' layer (M15-05, D-81): changing it moves them onto
 * another layer (one undo step). Not shown for links and form fields.
 */
export function MarkupLayerField({
  docId,
  sel,
  disabled,
}: {
  docId: string;
  sel: readonly PdfAnnotationObject[];
  disabled: boolean;
}) {
  const { t } = useTranslation();
  const m = useDocMarkup(docId);
  const markups = sel.filter(isLayerable);
  const keys = new Set(markups.map((a) => m.assign[a.id] ?? NONE));
  const one = keys.size === 1 ? [...keys][0] : undefined;
  const options = useLayerOptions(docId, one === undefined || one === NONE ? null : one);
  if (markups.length === 0 || markups.length !== sel.length || m.status !== 'ready') return null;
  return (
    <SelectField
      label={t('annotProps.layer')}
      value={one ?? MIXED}
      options={[{ value: NONE, label: t('annotProps.layerNone') }, ...options]}
      disabled={disabled}
      onCommit={(key) => {
        void moveMarkupsTo(
          docId,
          markups.map((a) => a.id),
          key === NONE ? null : key,
        );
      }}
    />
  );
}

/**
 * Tool Properties: where new items go, the active layer (set in the Layers
 * pane too); "Automatic" puts comments on Markups and measurements on
 * Measurements while automatic layers are on (File → Settings).
 */
export function ToolLayerField({ docId, disabled }: { docId: string; disabled: boolean }) {
  const { t } = useTranslation();
  const m = useDocMarkup(docId);
  const auto = useAutoLayers();
  const options = useLayerOptions(docId, m.active);
  if (m.status !== 'ready') return null;
  return (
    <SelectField
      label={t('annotProps.toolLayer')}
      value={m.active ?? NONE}
      options={[
        { value: NONE, label: auto ? t('annotProps.layerAuto') : t('annotProps.layerNone') },
        ...options,
      ]}
      disabled={disabled}
      onCommit={(key) => {
        setActiveLayer(docId, key === NONE ? null : key);
      }}
    />
  );
}
