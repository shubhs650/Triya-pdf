// Import as layer (M15-11, D-82): the dialog from the Layers pane toolbar and
// Organize. The source (an open document or a PDF file) and its pages; the
// target pages, with the same source page on each or the source pages one to
// one; a new layer or an earlier import's layer; scale, turn, opacity, tint
// (the standard swatch picker); in front of the page or behind it. Place on
// Page starts the live placement on the first target page: nothing changes in
// the document until Enter there.
import { Dismiss20Regular } from '@fluentui/react-icons/svg/dismiss';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useDocuments } from '../../app/store/documentStore';
import { format, msg, type MessageKey } from '../../i18n';
import {
  OPACITY_RANGE,
  SCALE_RANGE,
  fitScale,
  layerNameFrom,
  pairTargets,
  startPlacement,
  type ImportZ,
  type Size,
  type TargetMode,
} from '../../model/importLayer';
import { Button, ColorPicker, Dialog, TextField } from '../../ui/components';
import { NATIVE_START, STANDARD_COLORS, hexToRgb } from '../../ui/components/colorPalette';
import { resolveScope, type Scope, type ScopeKind } from '../extract/scope';
import { dialogHelp } from '../help/openHelp';
import { useDocLayers } from '../layers/layerViewStore';
import { cropPages } from '../pages/crop';
import { selectionOf } from '../pages/selection';
import { parseRange } from '../print/options';
import {
  ImportMessage,
  closeImportLayer,
  pickSourceFile,
  sourcePreview,
  startPlacing,
  useImportDialog,
  type ImportSourceRef,
} from './importLayerStore';

const RANGE_ERRORS: Record<string, MessageKey> = {
  empty: msg('pages.error.empty'),
  syntax: msg('pages.error.syntax'),
  outOfRange: msg('pages.error.outOfRange'),
  noSelection: msg('pages.error.noSelection'),
};
const TURNS = [0, 90, 180, 270] as const;
/** The source select's value for the file picked in the dialog. */
const FILE_SOURCE = 'file';
/** The radio groups' names. */
const GROUP = { scope: 'scope', mode: 'mode', layer: 'layer', z: 'z' } as const;
const THUMB_HEIGHT = 160;
/** The tint starts as the palette's blue (a typical colour for a reference drawing). */
const DEFAULT_TINT =
  STANDARD_COLORS.find((c) => c.name === msg('colorPicker.color.blue'))?.hex ?? NATIVE_START;

const num = (text: string): number | null => {
  const v = Number(text.replace(',', '.'));
  return text.trim() !== '' && Number.isFinite(v) ? v : null;
};

export function ImportLayerDialog() {
  const docId = useImportDialog((s) => s.docId);
  if (!docId) return null;
  return <ImportForm key={docId} docId={docId} />;
}

function ImportForm({ docId }: { docId: string }) {
  const { t } = useTranslation();
  const ids = useId();
  const pageCount = useDocuments((s) => s.docs[docId]?.meta.pageCount ?? 0);
  const current = useDocuments((s) => s.docs[docId]?.view.page ?? 0);
  const order = useDocuments((s) => s.order);
  const docs = useDocuments((s) => s.docs);
  // Other open documents (not the comparison notes), as sources.
  const others = useMemo(
    () =>
      order.flatMap((id) => {
        const m = docs[id]?.meta;
        return m && id !== docId && m.role !== 'notes'
          ? [{ id, name: m.name, pageCount: m.pageCount }]
          : [];
      }),
    [order, docs, docId],
  );
  const file = useImportDialog((s) => s.file);
  const layers = useDocLayers(docId);
  const importLayers = useMemo(() => {
    const ids = new Set((layers.list?.imports ?? []).map((l) => l.layer));
    return (layers.list?.layers ?? []).filter((l) => ids.has(l.id));
  }, [layers.list]);
  const picked = selectionOf(docId).selected;
  const selection = picked.length > 1 ? picked : [];
  const sizes = cropPages(docId);

  const [sourceId, setSourceId] = useState<string>(() => others[0]?.id ?? '');
  const [sourceError, setSourceError] = useState<MessageKey | null>(null);
  const [pagesText, setPagesText] = useState('1');
  const [scope, setScope] = useState<Scope>({ kind: 'all', custom: '' });
  const [mode, setMode] = useState<TargetMode>('repeat');
  const [newLayer, setNewLayer] = useState(true);
  /** As typed; null: named after the source. */
  const [layerName, setLayerName] = useState<string | null>(null);
  const [layerId, setLayerId] = useState<number | null>(null);
  const [z, setZ] = useState<ImportZ>('front');
  /** As typed; null: the scale that fits the first target page. */
  const [scaleText, setScaleText] = useState<string | null>(null);
  const [turn, setTurn] = useState<number>(0);
  const [opacityText, setOpacityText] = useState('100');
  const [tintOn, setTintOn] = useState(false);
  const [tint, setTint] = useState(DEFAULT_TINT);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ key: string; url: string; size: Size } | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const source: ImportSourceRef | null = useMemo(() => {
    if (sourceId === FILE_SOURCE) return file;
    const d = others.find((o) => o.id === sourceId);
    return d ? { kind: 'doc', docId: d.id, name: d.name, pageCount: d.pageCount } : null;
  }, [sourceId, file, others]);

  // The source pages as typed.
  const src = source ? parseRange(pagesText, source.pageCount) : null;
  const sourcePages = src?.ok ? src.pages : [];
  const pagesError =
    source && src && !src.ok ? t(RANGE_ERRORS[src.error] ?? msg('pages.error.syntax')) : undefined;
  const r = resolveScope(scope, { pageCount, current, selection });
  const rangeError = !r.ok && scope.kind === 'custom' ? RANGE_ERRORS[r.error] : undefined;
  const targets = r.ok ? pairTargets(sourcePages.length, r.pages, mode) : [];
  const firstTarget = targets[0]?.page ?? current;
  const targetSize = sizes[firstTarget];
  const firstSource = sourcePages[0];

  // The first source page's preview and size (for the scale that fits, and the picture).
  const previewKey =
    source && firstSource !== undefined
      ? `${source.kind === 'doc' ? source.docId : source.key}:${String(firstSource)}`
      : null;
  const shown = preview?.key === previewKey ? preview : null;
  useEffect(() => {
    if (!source || firstSource === undefined || !previewKey) return;
    let live = true;
    let url: string | null = null;
    void sourcePreview(source, firstSource, THUMB_HEIGHT)
      .then(async ({ bitmap, size }) => {
        const c = new OffscreenCanvas(bitmap.width, bitmap.height);
        c.getContext('2d')?.drawImage(bitmap, 0, 0);
        bitmap.close();
        const blob = await c.convertToBlob({ type: 'image/png' });
        if (!live) return;
        url = URL.createObjectURL(blob);
        setPreview({ key: previewKey, url, size });
      })
      .catch(() => {
        if (live) setPreview(null);
      });
    return () => {
      live = false;
      if (url) URL.revokeObjectURL(url);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- by the source page's key
  }, [previewKey]);

  // The scale starts as the one that fits the first target page; the name as the source's.
  const fit =
    shown && targetSize
      ? fitScale(shown.size, { w: targetSize.width, h: targetSize.height }, turn)
      : null;
  const scaleValue = scaleText ?? (fit !== null ? format.number(fit * 100, 1) : '');
  const nameValue = layerName ?? (source ? layerNameFrom(source.name) : '');

  const scale = num(scaleValue);
  const opacity = num(opacityText);
  const scaleOk = scale !== null && scale >= SCALE_RANGE[0] * 100 && scale <= SCALE_RANGE[1] * 100;
  const opacityOk =
    opacity !== null && opacity >= OPACITY_RANGE[0] * 100 && opacity <= OPACITY_RANGE[1] * 100;
  const layerOk = newLayer ? nameValue.trim() !== '' : layerId !== null;
  const ready = sourcePages.length > 0 && targets.length > 0 && opacityOk && layerOk && !busy;
  /** What Place on Page sends (null: something is missing or not valid). */
  const placeable =
    ready && source && shown && targetSize && scaleOk ? { source, targetSize, scale } : null;

  const onFile = (f: File | undefined) => {
    if (!f) return;
    setSourceError(null);
    setBusy(true);
    void pickSourceFile(f)
      .then(() => {
        setSourceId(FILE_SOURCE);
        setPagesText('1');
        setLayerName(null);
        setScaleText(null);
      })
      .catch((err: unknown) => {
        setSourceError(
          err instanceof ImportMessage ? err.key : msg('importLayer.error.unreadable'),
        );
      })
      .finally(() => {
        setBusy(false);
      });
  };

  const place = async () => {
    if (!placeable || opacity === null) return;
    const { source, targetSize, scale } = placeable;
    setBusy(true);
    const [rr, gg, bb] = hexToRgb(tint);
    try {
      await startPlacing(
        docId,
        {
          source,
          sourcePages,
          targets,
          z,
          opacity: Math.round(opacity) / 100,
          tint: tintOn ? [rr, gg, bb] : null,
          layer: newLayer ? { name: nameValue.trim() } : { id: layerId ?? 0 },
        },
        startPlacement({ w: targetSize.width, h: targetSize.height }, scale / 100, turn),
      );
    } catch {
      setSourceError(msg('importLayer.error.unreadable'));
      setBusy(false);
    }
  };

  const radio = (
    name: string,
    checked: boolean,
    label: string,
    onChange: () => void,
    disabled = false,
  ) => (
    <label className="scale-radio">
      <input
        type="radio"
        name={`${ids}-${name}`}
        checked={checked}
        disabled={disabled}
        onChange={onChange}
      />
      {label}
    </label>
  );
  const scopeRadio = (k: ScopeKind, label: string, disabled = false) =>
    radio(
      GROUP.scope,
      scope.kind === k,
      label,
      () => {
        setScope({ ...scope, kind: k });
      },
      disabled,
    );

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) closeImportLayer();
      }}
      title={t('importLayer.title')}
      description={t('importLayer.description')}
      closeIcon={<Dismiss20Regular />}
      help={dialogHelp('organize-pages')}
      className="marks-dialog import-dialog"
      footer={
        <>
          <Button
            label={t('importLayer.place')}
            variant="primary"
            type="submit"
            form={`${ids}-form`}
            disabled={!placeable}
          />
          <Button
            label={t('importLayer.cancel')}
            onClick={() => {
              closeImportLayer();
            }}
          />
        </>
      }
    >
      <form
        id={`${ids}-form`}
        className="marks-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void place();
        }}
      >
        <div className="marks-fields">
          <fieldset>
            <legend className="ui-field-label">{t('importLayer.source')}</legend>
            <div className="marks-row">
              <div className="ui-field">
                <label className="ui-field-label" htmlFor={`${ids}-source`}>
                  {t('importLayer.sourceFile')}
                </label>
                <select
                  id={`${ids}-source`}
                  className="ui-field-input"
                  data-testid="import-source"
                  value={sourceId}
                  onChange={(e) => {
                    setSourceId(e.currentTarget.value);
                    setPagesText('1');
                    setScaleText(null);
                    setLayerName(null);
                  }}
                >
                  {sourceId === '' ? <option value="">{t('importLayer.noSource')}</option> : null}
                  {others.map((o) => (
                    <option key={o.id} value={o.id}>
                      {o.name}
                    </option>
                  ))}
                  {file ? <option value={FILE_SOURCE}>{file.name}</option> : null}
                </select>
              </div>
              <Button
                label={t('importLayer.chooseFile')}
                disabled={busy}
                onClick={() => fileInput.current?.click()}
              />
              <TextField
                label={t('importLayer.sourcePages')}
                placeholder={t('pages.scope.customHint')}
                value={pagesText}
                error={pagesError}
                onChange={(e) => {
                  setPagesText(e.currentTarget.value);
                }}
              />
            </div>
            {sourceError ? (
              <p className="ui-field-error" role="alert">
                {t(sourceError)}
              </p>
            ) : null}
            {source ? (
              <p className="import-source-note">
                {t('importLayer.sourceCount', {
                  count: source.pageCount,
                  formatted: format.number(source.pageCount, 0),
                })}
              </p>
            ) : null}
            <input
              ref={fileInput}
              type="file"
              accept="application/pdf,.pdf"
              hidden
              aria-hidden="true"
              tabIndex={-1}
              data-testid="import-file"
              onChange={(e) => {
                onFile(e.currentTarget.files?.[0]);
                e.currentTarget.value = '';
              }}
            />
          </fieldset>

          <fieldset className="scale-where">
            <legend className="ui-field-label">{t('importLayer.targets')}</legend>
            {scopeRadio('all', t('importLayer.allPages', { count: format.number(pageCount, 0) }))}
            {scopeRadio(
              'current',
              t('pages.scope.current', { page: format.number(current + 1, 0) }),
            )}
            {scopeRadio(
              'selection',
              t('pages.scope.selected', { count: selection.length }),
              selection.length === 0,
            )}
            {scopeRadio('custom', t('pages.scope.custom'))}
            {scope.kind === 'custom' ? (
              <TextField
                label={t('pages.scope.customLabel')}
                placeholder={t('pages.scope.customHint')}
                value={scope.custom}
                error={rangeError ? t(rangeError) : undefined}
                onChange={(e) => {
                  setScope({ kind: 'custom', custom: e.currentTarget.value });
                }}
              />
            ) : null}
          </fieldset>

          <fieldset className="scale-where">
            <legend className="ui-field-label">{t('importLayer.pairing')}</legend>
            {radio(GROUP.mode, mode === 'repeat', t('importLayer.mode.repeat'), () => {
              setMode('repeat');
            })}
            {radio(GROUP.mode, mode === 'oneToOne', t('importLayer.mode.oneToOne'), () => {
              setMode('oneToOne');
            })}
          </fieldset>

          <fieldset className="scale-where">
            <legend className="ui-field-label">{t('importLayer.layer')}</legend>
            {radio(GROUP.layer, newLayer, t('importLayer.newLayer'), () => {
              setNewLayer(true);
            })}
            {newLayer ? (
              <TextField
                label={t('importLayer.layerName')}
                value={nameValue}
                error={nameValue.trim() ? undefined : t('importLayer.error.name')}
                onChange={(e) => {
                  setLayerName(e.currentTarget.value);
                }}
              />
            ) : null}
            {radio(
              GROUP.layer,
              !newLayer,
              t('importLayer.existingLayer'),
              () => {
                setNewLayer(false);
                setLayerId((v) => v ?? importLayers[0]?.id ?? null);
              },
              importLayers.length === 0,
            )}
            {!newLayer ? (
              <div className="ui-field">
                <label className="ui-field-label" htmlFor={`${ids}-existing`}>
                  {t('importLayer.existingName')}
                </label>
                <select
                  id={`${ids}-existing`}
                  className="ui-field-input"
                  value={layerId ?? ''}
                  onChange={(e) => {
                    setLayerId(Number(e.currentTarget.value));
                  }}
                >
                  {importLayers.map((l) => (
                    <option key={l.id} value={l.id}>
                      {l.name || t('layers.unnamed')}
                    </option>
                  ))}
                </select>
              </div>
            ) : null}
          </fieldset>

          <fieldset>
            <legend className="ui-field-label">{t('importLayer.look')}</legend>
            <div className="marks-style-grid">
              <TextField
                label={t('importLayer.scale')}
                inputMode="decimal"
                value={scaleValue}
                error={scaleOk || scaleValue === '' ? undefined : t('importLayer.error.scale')}
                onChange={(e) => {
                  setScaleText(e.currentTarget.value);
                }}
              />
              <div className="ui-field">
                <label className="ui-field-label" htmlFor={`${ids}-turn`}>
                  {t('importLayer.rotation')}
                </label>
                <select
                  id={`${ids}-turn`}
                  className="ui-field-input"
                  value={turn}
                  onChange={(e) => {
                    setTurn(Number(e.currentTarget.value));
                  }}
                >
                  {TURNS.map((d) => (
                    <option key={d} value={d}>
                      {t('importLayer.degrees', { value: format.number(d, 0) })}
                    </option>
                  ))}
                </select>
              </div>
              <TextField
                label={t('importLayer.opacity')}
                inputMode="numeric"
                value={opacityText}
                error={opacityOk ? undefined : t('importLayer.error.opacity')}
                onChange={(e) => {
                  setOpacityText(e.currentTarget.value);
                }}
              />
            </div>
            <div className="marks-row">
              <Button
                label={t('importLayer.fit')}
                size="small"
                disabled={fit === null}
                onClick={() => {
                  if (fit !== null) setScaleText(format.number(fit * 100, 1));
                }}
              />
              <label className="scale-radio">
                <input
                  type="checkbox"
                  checked={tintOn}
                  onChange={(e) => {
                    setTintOn(e.currentTarget.checked);
                  }}
                />
                {t('importLayer.tint')}
              </label>
              {tintOn ? (
                <ColorPicker label={t('importLayer.tintColour')} value={tint} onChange={setTint} />
              ) : null}
            </div>
          </fieldset>

          <fieldset className="marks-inline">
            <legend className="ui-field-label">{t('importLayer.z')}</legend>
            {radio(GROUP.z, z === 'front', t('importLayer.front'), () => {
              setZ('front');
            })}
            {radio(GROUP.z, z === 'behind', t('importLayer.behind'), () => {
              setZ('behind');
            })}
          </fieldset>
        </div>

        <figure className="marks-preview import-preview" data-testid="import-preview">
          {shown ? (
            <img
              className="import-preview-image"
              src={shown.url}
              alt={t('importLayer.previewAlt', {
                page: format.number((firstSource ?? 0) + 1, 0),
              })}
              style={tintOn ? { filter: 'grayscale(1)' } : undefined}
            />
          ) : (
            <div className="import-preview-empty">{t('importLayer.previewEmpty')}</div>
          )}
          <figcaption className="marks-preview-caption">
            {targets.length
              ? t('importLayer.summary', {
                  count: targets.length,
                  formatted: format.number(targets.length, 0),
                })
              : t('importLayer.summaryNone')}
          </figcaption>
        </figure>
      </form>
    </Dialog>
  );
}
