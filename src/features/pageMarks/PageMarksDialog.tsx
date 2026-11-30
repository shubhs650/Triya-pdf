// Organize › Page Marks (M15-12, D-86): one dialog for headers and footers,
// page numbers and watermarks, with a live preview of the first page it goes
// on. Text in a font that ships with the app (size, colour from the standard
// swatch picker) or an image; six header and footer spots, or a centred or
// diagonal watermark; fields for the page number, the total, the sheet number,
// the date and the file name; the pages; opacity; shown on screen and printed,
// printed only or on screen only. Nothing changes until Apply (one undo step).
import { ChevronDown12Regular } from '@fluentui/react-icons/svg/chevron-down';
import { Dismiss20Regular } from '@fluentui/react-icons/svg/dismiss';
import {
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { useTranslation } from 'react-i18next';
import { useDocuments } from '../../app/store/documentStore';
import { format, msg, type MessageKey } from '../../i18n';
import {
  FIELDS,
  SPOTS,
  fieldToken,
  fillFields,
  imageSize,
  placeMark,
  setDraws,
  type Field,
  type MarkKind,
  type MarkSet,
  type MarkUsage,
  type Spot,
  type WatermarkPlace,
} from '../../model/pageMarks';
import { Button, ColorPicker, Dialog, DropdownMenu, TextField } from '../../ui/components';
import { hexToRgb } from '../../ui/components/colorPalette';
import { FontPicker } from '../annotate/fonts/FontPicker';
import { cssFontStack, registerCommentFonts } from '../annotate/fonts/commentFonts';
import { resolveScope, type Scope, type ScopeKind } from '../extract/scope';
import { dialogHelp } from '../help/openHelp';
import { cropPages } from '../pages/crop';
import { selectionOf } from '../pages/selection';
import { useSheetNames } from '../sheets/sheetStore';
import { ThumbImage } from '../thumbnails/ThumbImage';
import { usePages } from '../thumbnails/pageInfo';
import {
  applyPageMarks,
  closePageMarks,
  newSet,
  removePageMarks,
  usePageMarksDialog,
  type StoredState,
} from './pageMarksStore';

const KIND_LABEL: Record<MarkKind, MessageKey> = {
  headerFooter: msg('pageMarks.kind.headerFooter'),
  pageNumbers: msg('pageMarks.kind.pageNumbers'),
  watermark: msg('pageMarks.kind.watermark'),
};
const SPOT_LABEL: Record<Spot, MessageKey> = {
  'top-left': msg('pageMarks.spot.topLeft'),
  'top-centre': msg('pageMarks.spot.topCentre'),
  'top-right': msg('pageMarks.spot.topRight'),
  'bottom-left': msg('pageMarks.spot.bottomLeft'),
  'bottom-centre': msg('pageMarks.spot.bottomCentre'),
  'bottom-right': msg('pageMarks.spot.bottomRight'),
};
const FIELD_LABEL: Record<Field, MessageKey> = {
  page: msg('pageMarks.field.page'),
  total: msg('pageMarks.field.total'),
  sheet: msg('pageMarks.field.sheet'),
  date: msg('pageMarks.field.date'),
  file: msg('pageMarks.field.file'),
};
const USAGE_LABEL: Record<MarkUsage, MessageKey> = {
  both: msg('pageMarks.usage.both'),
  print: msg('pageMarks.usage.print'),
  screen: msg('pageMarks.usage.screen'),
};
const PLACE_LABEL: Record<WatermarkPlace, MessageKey> = {
  centre: msg('pageMarks.place.centre'),
  diagonal: msg('pageMarks.place.diagonal'),
};
const RANGE_ERRORS: Record<string, MessageKey> = {
  empty: msg('pages.error.empty'),
  syntax: msg('pages.error.syntax'),
  outOfRange: msg('pages.error.outOfRange'),
  noSelection: msg('pages.error.noSelection'),
};

const KINDS: readonly MarkKind[] = ['headerFooter', 'pageNumbers', 'watermark'];
const USAGES: readonly MarkUsage[] = ['both', 'print', 'screen'];
const PLACES: readonly WatermarkPlace[] = ['centre', 'diagonal'];
/** Test ids of the dialog's lists. */
const TID = {
  position: 'marks-position',
  place: 'marks-place',
  imageSpot: 'marks-image-spot',
  usage: 'marks-usage',
} as const;

const MM = 72 / 25.4;
/** The preview's longer side, CSS px. */
const PREVIEW = 260;
const IMAGE_TYPES = 'image/png,image/jpeg';

const toHex = (c: readonly number[]): string =>
  `#${c
    .map((v) =>
      Math.round(Math.min(1, Math.max(0, v)) * 255)
        .toString(16)
        .padStart(2, '0'),
    )
    .join('')}`;
const fromHex = (hex: string): [number, number, number] =>
  hexToRgb(hex).map((v) => Math.round((v / 255) * 1000) / 1000) as [number, number, number];
const num = (text: string): number | null => {
  const v = Number(text.replace(',', '.'));
  return text.trim() !== '' && Number.isFinite(v) ? v : null;
};
const mmText = (pt: number): string => String(Math.round((pt / MM) * 10) / 10);

/** The values as typed (numbers as text) for one kind. */
interface Draft {
  set: MarkSet;
  size: string;
  opacity: string;
  margin: string;
  /** Image size: header height in mm, watermark width in % of the page. */
  imageSize: string;
  /** Text or image (watermark). */
  useImage: boolean;
  /** A file chosen now. */
  file: File | null;
  scope: Scope;
}

function draftOf(set: MarkSet, current: number, pageCount: number): Draft {
  const pages = set.pages;
  let scope: Scope = { kind: 'all', custom: '' };
  if (pages?.length === 1 && pages[0] === current) scope = { kind: 'current', custom: '' };
  else if (pages && pages.length < pageCount) scope = { kind: 'custom', custom: rangeText(pages) };
  return {
    set,
    size: String(set.size),
    opacity: String(Math.round(set.opacity * 100)),
    margin: mmText(set.margin),
    imageSize: set.image
      ? set.kind === 'watermark'
        ? String(Math.round(set.image.size * 100))
        : mmText(set.image.size)
      : set.kind === 'watermark'
        ? '50'
        : '10',
    useImage: !!set.image && set.kind === 'watermark',
    file: null,
    scope,
  };
}

/** "1-3, 8" for 0-based pages. */
function rangeText(pages: readonly number[]): string {
  const out: string[] = [];
  let i = 0;
  while (i < pages.length) {
    const a = pages[i] ?? 0;
    let b = a;
    while (pages[i + 1] === b + 1) {
      b++;
      i++;
    }
    out.push(a === b ? String(a + 1) : `${String(a + 1)}-${String(b + 1)}`);
    i++;
  }
  return out.join(', ');
}

export function PageMarksDialog() {
  const docId = usePageMarksDialog((s) => s.docId);
  const kind = usePageMarksDialog((s) => s.kind);
  const stored = usePageMarksDialog((s) => s.stored);
  if (!docId || !stored) return null;
  return <MarksForm key={docId} docId={docId} first={kind} stored={stored} />;
}

function MarksForm({
  docId,
  first,
  stored,
}: {
  docId: string;
  first: MarkKind;
  stored: StoredState;
}) {
  const { t } = useTranslation();
  const ids = useId();
  const pageCount = useDocuments((s) => s.docs[docId]?.meta.pageCount ?? 0);
  const current = useDocuments((s) => s.docs[docId]?.view.page ?? 0);
  const fileName = useDocuments((s) => s.docs[docId]?.meta.name ?? '');
  const picked = selectionOf(docId).selected;
  const selection = picked.length > 1 ? picked : [];
  const sheets = useSheetNames(docId);
  const thumbs = usePages(docId);
  const sizes = cropPages(docId);
  const [kind, setKind] = useState<MarkKind>(first);
  const [drafts, setDrafts] = useState<Partial<Record<MarkKind, Draft>>>(() => ({}));
  const [busy, setBusy] = useState(false);
  const fileInput = useRef<HTMLInputElement>(null);
  const lastField = useRef<{ input: HTMLInputElement; key: Spot | 'watermark' } | null>(null);
  const has = (k: MarkKind) => stored.sets.some((s) => s.kind === k);
  const draft: Draft =
    drafts[kind] ??
    draftOf(stored.sets.find((s) => s.kind === kind) ?? newSet(kind), current, pageCount);
  const set = draft.set;
  const update = (d: Partial<Draft>) => {
    setDrafts((all) => ({ ...all, [kind]: { ...draft, ...d } }));
  };
  const updateSet = (s: Partial<MarkSet>) => {
    update({ set: { ...set, ...s } });
  };

  useEffect(() => {
    registerCommentFonts();
  }, []);

  // The image shown in the preview: a file chosen now, else the stored one.
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  useEffect(() => {
    if (!draft.file) {
      setFileUrl(null);
      return;
    }
    const url = URL.createObjectURL(draft.file);
    setFileUrl(url);
    return () => {
      URL.revokeObjectURL(url);
    };
  }, [draft.file]);
  const imageUrl = fileUrl ?? (set.image?.ref != null ? (stored.images[kind] ?? null) : null);

  // Values as typed.
  const size = num(draft.size);
  const opacity = num(draft.opacity);
  const margin = num(draft.margin);
  const imgSize = num(draft.imageSize);
  const sizeOk = size !== null && size >= 1 && size <= 500;
  const opacityOk = opacity !== null && opacity >= 5 && opacity <= 100;
  const marginOk = margin !== null && margin >= 0 && margin <= 200;
  const imgSizeOk =
    imgSize !== null &&
    (kind === 'watermark' ? imgSize >= 5 && imgSize <= 100 : imgSize >= 2 && imgSize <= 100);
  const r = resolveScope(draft.scope, { pageCount, current, selection });
  const rangeError = !r.ok && draft.scope.kind === 'custom' ? RANGE_ERRORS[r.error] : undefined;
  const withImage = kind === 'watermark' ? draft.useImage : !!set.image;

  /** The set as it will be applied (null: something typed is not valid). */
  const finalSet = useMemo((): MarkSet | null => {
    if (!sizeOk || !opacityOk || !marginOk || !r.ok) return null;
    if (withImage && !imgSizeOk) return null;
    const out: MarkSet = {
      ...set,
      size: size,
      opacity: Math.round(opacity) / 100,
      margin: Math.round(margin * MM * 100) / 100,
      pages: draft.scope.kind === 'all' ? null : r.pages,
    };
    if (kind === 'watermark' && draft.useImage) delete out.watermark;
    if (withImage && imgSizeOk) {
      const px = set.image?.px ?? [1, 1];
      out.image = {
        ref: draft.file ? null : (set.image?.ref ?? null),
        px,
        size: kind === 'watermark' ? imgSize / 100 : imgSize * MM,
        ...(kind !== 'watermark' ? { spot: set.image?.spot ?? 'top-left' } : {}),
      };
      if (out.image.ref === null && !draft.file) return null;
    } else delete out.image;
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- derived from the draft
  }, [draft, kind, r.ok, withImage]);
  const ready = !!finalSet && setDraws(finalSet) && !busy;

  const insertField = (f: Field) => {
    const at = lastField.current;
    const token = fieldToken(f);
    const key =
      at?.key ??
      (kind === 'watermark'
        ? 'watermark'
        : (SPOTS.find((p) => set.texts[p] !== undefined) ?? 'bottom-centre'));
    const text = key === 'watermark' ? (set.watermark ?? '') : (set.texts[key] ?? '');
    const start = at?.input.selectionStart ?? text.length;
    const end = at?.input.selectionEnd ?? text.length;
    const next = text.slice(0, start) + token + text.slice(end);
    if (key === 'watermark') updateSet({ watermark: next });
    else updateSet({ texts: { ...set.texts, [key]: next } });
    requestAnimationFrame(() => {
      const input = at?.input;
      if (!input) return;
      input.focus();
      input.setSelectionRange(start + token.length, start + token.length);
    });
  };

  const textField = (key: Spot | 'watermark', label: string) => (
    <TextField
      key={key}
      label={label}
      value={key === 'watermark' ? (set.watermark ?? '') : (set.texts[key] ?? '')}
      data-spot={key}
      onFocus={(e) => {
        lastField.current = { input: e.currentTarget, key };
      }}
      onChange={(e) => {
        const v = e.currentTarget.value;
        if (key === 'watermark') updateSet({ watermark: v });
        else updateSet({ texts: { ...set.texts, [key]: v } });
      }}
    />
  );

  const select = <T extends string>(
    label: string,
    value: T,
    options: readonly T[],
    labelOf: (v: T) => string,
    onChange: (v: T) => void,
    testId?: string,
  ) => (
    <div className="ui-field">
      <label className="ui-field-label" htmlFor={`${ids}-${testId ?? label}`}>
        {label}
      </label>
      <select
        id={`${ids}-${testId ?? label}`}
        className="ui-field-input"
        value={value}
        data-testid={testId}
        onChange={(e) => {
          onChange(e.currentTarget.value as T);
        }}
      >
        {options.map((o) => (
          <option key={o} value={o}>
            {labelOf(o)}
          </option>
        ))}
      </select>
    </div>
  );

  const chooseImage = () => {
    fileInput.current?.click();
  };
  const onFile = (file: File | undefined) => {
    if (!file) return;
    // The pixel size, read from the picture (decoding happens in the Work worker).
    void createImageBitmap(file)
      .then((bmp) => {
        const px: [number, number] = [bmp.width, bmp.height];
        bmp.close();
        setDrafts((all) => {
          const d = all[kind] ?? draft;
          return {
            ...all,
            [kind]: {
              ...d,
              file,
              useImage: kind === 'watermark' ? true : d.useImage,
              set: {
                ...d.set,
                image: {
                  ref: null,
                  px,
                  size: d.set.image?.size ?? (kind === 'watermark' ? 0.5 : 10 * MM),
                  ...(kind !== 'watermark' ? { spot: d.set.image?.spot ?? 'top-left' } : {}),
                },
              },
            },
          };
        });
      })
      .catch(() => {
        update({ file: null });
      });
  };

  const apply = async () => {
    if (!finalSet || !ready) return;
    setBusy(true);
    closePageMarks();
    await applyPageMarks(docId, finalSet, draft.file);
  };
  const remove = async () => {
    setBusy(true);
    closePageMarks();
    await removePageMarks(docId, kind);
  };

  const scopeRadio = (k: ScopeKind, label: string, disabled = false) => (
    <label className="scale-radio">
      <input
        type="radio"
        name={`${ids}-scope`}
        checked={draft.scope.kind === k}
        disabled={disabled}
        onChange={() => {
          update({ scope: { ...draft.scope, kind: k } });
        }}
      />
      {label}
    </label>
  );

  const firstPage = r.ok ? r.pages[0] : undefined;
  const previewPage = firstPage ?? current;
  const shown = sizes[previewPage];
  const thumb = thumbs[previewPage];

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) closePageMarks();
      }}
      title={t('pageMarks.title')}
      description={t('pageMarks.description')}
      closeIcon={<Dismiss20Regular />}
      help={dialogHelp('organize-pages')}
      className="marks-dialog"
      footer={
        <>
          <Button
            label={t('pageMarks.apply')}
            variant="primary"
            type="submit"
            form={`${ids}-form`}
            disabled={!ready}
          />
          {has(kind) ? (
            <Button
              label={t('pageMarks.removeKind', { kind: t(KIND_LABEL[kind]) })}
              disabled={busy}
              onClick={() => {
                void remove();
              }}
            />
          ) : null}
          <Button label={t('pageMarks.cancel')} onClick={closePageMarks} />
        </>
      }
    >
      <form
        id={`${ids}-form`}
        className="marks-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          void apply();
        }}
      >
        <div className="marks-fields">
          <fieldset className="marks-kinds" data-testid="marks-kinds">
            <legend className="ui-field-label">{t('pageMarks.kind.legend')}</legend>
            {KINDS.map((k) => (
              <label key={k} className="marks-kind">
                <input
                  type="radio"
                  name={`${ids}-kind`}
                  checked={kind === k}
                  onChange={() => {
                    lastField.current = null;
                    setKind(k);
                  }}
                />
                {t(KIND_LABEL[k])}
                {has(k) ? <span className="marks-kind-has">{t('pageMarks.kind.has')}</span> : null}
              </label>
            ))}
          </fieldset>

          {kind === 'headerFooter' ? (
            <fieldset className="marks-spots">
              <legend className="ui-field-label">{t('pageMarks.text')}</legend>
              <div className="marks-spot-grid">
                {SPOTS.map((p) => textField(p, t(SPOT_LABEL[p])))}
              </div>
            </fieldset>
          ) : null}

          {kind === 'pageNumbers' ? (
            <div className="marks-row">
              {select(
                t('pageMarks.position'),
                SPOTS.find((p) => set.texts[p] !== undefined) ?? 'bottom-right',
                SPOTS,
                (p) => t(SPOT_LABEL[p]),
                (p) => {
                  const text = SPOTS.map((q) => set.texts[q]).find((v) => v !== undefined) ?? '';
                  lastField.current = null;
                  updateSet({ texts: { [p]: text } });
                },
                TID.position,
              )}
              {textField(
                SPOTS.find((p) => set.texts[p] !== undefined) ?? 'bottom-right',
                t('pageMarks.format'),
              )}
            </div>
          ) : null}

          {kind === 'watermark' ? (
            <div className="marks-row">
              <fieldset className="marks-inline">
                <legend className="ui-field-label">{t('pageMarks.contentLabel')}</legend>
                {[false, true].map((img) => (
                  <label key={String(img)} className="scale-radio">
                    <input
                      type="radio"
                      name={`${ids}-content`}
                      checked={draft.useImage === img}
                      onChange={() => {
                        update({ useImage: img });
                      }}
                    />
                    {img ? t('pageMarks.content.image') : t('pageMarks.content.text')}
                  </label>
                ))}
              </fieldset>
              {select(
                t('pageMarks.placeLabel'),
                set.place ?? 'diagonal',
                PLACES,
                (p) => t(PLACE_LABEL[p]),
                (p) => {
                  updateSet({ place: p });
                },
                TID.place,
              )}
            </div>
          ) : null}
          {kind === 'watermark' && !draft.useImage
            ? textField('watermark', t('pageMarks.text'))
            : null}

          {kind !== 'watermark' || draft.useImage ? (
            <ImageRow
              label={kind === 'watermark' ? t('pageMarks.imageLabel') : t('pageMarks.logo')}
              name={draft.file?.name ?? (set.image?.ref != null ? t('pageMarks.image.kept') : null)}
              onChoose={chooseImage}
              onClear={
                kind === 'watermark'
                  ? undefined
                  : () => {
                      const rest = { ...set };
                      delete rest.image;
                      update({ set: rest, file: null });
                    }
              }
            >
              {withImage ? (
                <>
                  <TextField
                    label={
                      kind === 'watermark'
                        ? t('pageMarks.image.width')
                        : t('pageMarks.image.height')
                    }
                    inputMode="decimal"
                    value={draft.imageSize}
                    error={imgSizeOk ? undefined : t('pageMarks.error.imageSize')}
                    onChange={(e) => {
                      update({ imageSize: e.currentTarget.value });
                    }}
                  />
                  {kind !== 'watermark'
                    ? select(
                        t('pageMarks.position'),
                        set.image?.spot ?? 'top-left',
                        SPOTS,
                        (p) => t(SPOT_LABEL[p]),
                        (p) => {
                          if (set.image) updateSet({ image: { ...set.image, spot: p } });
                        },
                        TID.imageSpot,
                      )
                    : null}
                </>
              ) : null}
            </ImageRow>
          ) : null}
          <input
            ref={fileInput}
            type="file"
            accept={IMAGE_TYPES}
            hidden
            aria-hidden="true"
            tabIndex={-1}
            onChange={(e) => {
              onFile(e.currentTarget.files?.[0]);
              e.currentTarget.value = '';
            }}
          />

          {!(kind === 'watermark' && draft.useImage) ? (
            <div className="marks-row">
              <DropdownMenu
                inDialog
                trigger={
                  <Button
                    label={t('pageMarks.insertField')}
                    size="small"
                    icon={<ChevronDown12Regular />}
                  />
                }
                entries={FIELDS.map((f) => ({
                  id: f,
                  label: t(FIELD_LABEL[f]),
                  onSelect: () => {
                    insertField(f);
                  },
                }))}
              />
            </div>
          ) : null}

          <fieldset className="marks-style">
            <legend className="ui-field-label">{t('pageMarks.style')}</legend>
            <div className="marks-style-grid">
              {!(kind === 'watermark' && draft.useImage) ? (
                <>
                  <div className="ui-field">
                    <span className="ui-field-label" id={`${ids}-font`}>
                      {t('pageMarks.font')}
                    </span>
                    <FontPicker
                      labelId={`${ids}-font`}
                      label={t('pageMarks.font')}
                      value={set.family}
                      libraryOnly
                      onChange={(family) => {
                        updateSet({ family });
                      }}
                    />
                  </div>
                  <TextField
                    label={t('pageMarks.size')}
                    inputMode="decimal"
                    value={draft.size}
                    error={sizeOk ? undefined : t('pageMarks.error.size')}
                    onChange={(e) => {
                      update({ size: e.currentTarget.value });
                    }}
                  />
                  <div className="ui-field">
                    <label className="ui-field-label" htmlFor={`${ids}-colour`}>
                      {t('pageMarks.colour')}
                    </label>
                    <ColorPicker
                      id={`${ids}-colour`}
                      label={t('pageMarks.colour')}
                      value={toHex(set.colour)}
                      onChange={(hex) => {
                        updateSet({ colour: fromHex(hex) });
                      }}
                    />
                  </div>
                </>
              ) : null}
              <TextField
                label={t('pageMarks.opacity')}
                inputMode="numeric"
                value={draft.opacity}
                error={opacityOk ? undefined : t('pageMarks.error.opacity')}
                onChange={(e) => {
                  update({ opacity: e.currentTarget.value });
                }}
              />
              {kind !== 'watermark' ? (
                <TextField
                  label={t('pageMarks.margin')}
                  inputMode="decimal"
                  value={draft.margin}
                  error={marginOk ? undefined : t('pageMarks.error.margin')}
                  onChange={(e) => {
                    update({ margin: e.currentTarget.value });
                  }}
                />
              ) : null}
              {select(
                t('pageMarks.usageLabel'),
                set.usage,
                USAGES,
                (u) => t(USAGE_LABEL[u]),
                (u) => {
                  updateSet({ usage: u });
                },
                TID.usage,
              )}
            </div>
          </fieldset>

          <fieldset className="scale-where">
            <legend className="ui-field-label">{t('pages.scope.legend')}</legend>
            {scopeRadio('all', t('pageMarks.scope.all', { count: format.number(pageCount, 0) }))}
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
            {draft.scope.kind === 'custom' ? (
              <TextField
                label={t('pages.scope.customLabel')}
                placeholder={t('pages.scope.customHint')}
                value={draft.scope.custom}
                error={rangeError ? t(rangeError) : undefined}
                onChange={(e) => {
                  update({ scope: { kind: 'custom', custom: e.currentTarget.value } });
                }}
              />
            ) : null}
          </fieldset>
        </div>

        {shown && thumb ? (
          <MarksPreview
            docId={docId}
            pageIndex={previewPage}
            page={thumb}
            size={shown}
            set={finalSet ?? set}
            usage={set.usage}
            imageUrl={withImage ? imageUrl : null}
            text={(s) =>
              fillFields(s, previewPage, pageCount, {
                sheets: (sheets ?? []).map((n) => n.number),
                date: format.date(new Date()),
                file: fileName,
              })
            }
            label={t('pageMarks.preview', { page: format.number(previewPage + 1, 0) })}
          />
        ) : null}
      </form>
    </Dialog>
  );
}

function ImageRow({
  label,
  name,
  onChoose,
  onClear,
  children,
}: {
  label: string;
  name: string | null;
  onChoose: () => void;
  onClear: (() => void) | undefined;
  children: ReactNode;
}) {
  const { t } = useTranslation();
  return (
    <fieldset className="marks-image">
      <legend className="ui-field-label">{label}</legend>
      <div className="marks-row">
        <Button
          label={name ? t('pageMarks.image.change') : t('pageMarks.image.choose')}
          size="small"
          onClick={onChoose}
        />
        {name ? <span className="marks-image-name">{name}</span> : null}
        {name && onClear ? (
          <Button label={t('pageMarks.image.remove')} size="small" onClick={onClear} />
        ) : null}
      </div>
      {name ? <div className="marks-row">{children}</div> : null}
    </fieldset>
  );
}

/**
 * The first page the marks go on, as it is shown now, with the marks drawn
 * where they will be (the same placement as the file's, scaled). A picture
 * only: the fields are the way to change it (rule 12).
 */
function MarksPreview({
  docId,
  pageIndex,
  page,
  size,
  set,
  usage,
  imageUrl,
  text,
  label,
}: {
  docId: string;
  pageIndex: number;
  page: Parameters<typeof ThumbImage>[0]['page'];
  size: { width: number; height: number };
  set: MarkSet;
  usage: MarkUsage;
  imageUrl: string | null;
  text: (template: string) => string;
  label: string;
}) {
  const wide = size.width >= size.height;
  const width = wide ? PREVIEW : Math.round((PREVIEW * size.width) / Math.max(1, size.height));
  const height = Math.round((width * size.height) / Math.max(1, size.width));
  const k = width / Math.max(1, size.width);
  const W = size.width;
  const H = size.height;
  const items: ReactNode[] = [];
  const style = {
    fontFamily: cssFontStack(set.family),
    fontSize: `${String(Math.max(1, set.size * k))}px`,
    color: toHex(set.colour),
    opacity: set.opacity,
  };
  // Positions from the same rule as the file's (placeMark: centre, y up), in CSS (y down).
  const at = (p: { x: number; y: number; turn: number }) => ({
    left: p.x * k,
    top: (H - p.y) * k,
    transform: `translate(-50%, -50%) rotate(${String(-p.turn)}deg)`,
  });
  if (set.kind === 'watermark') {
    if (imageUrl && set.image) {
      const { w, h } = imageSize(set, W);
      const p = placeMark(set.place ?? 'centre', W, H, w, h, 0);
      items.push(
        <img
          key="img"
          className="marks-preview-item"
          src={imageUrl}
          alt=""
          style={{ ...at(p), width: w * k, height: h * k, opacity: set.opacity }}
        />,
      );
    } else if (set.watermark?.trim()) {
      // A diagonal's turn does not depend on the text's size.
      const p = placeMark(set.place ?? 'centre', W, H, 0, 0, 0);
      items.push(
        <span key="wm" className="marks-preview-item" style={{ ...style, ...at(p) }}>
          {text(set.watermark)}
        </span>,
      );
    }
  } else {
    const lineH = set.size * 1.18 + 2;
    for (const spot of SPOTS) {
      const v = set.texts[spot];
      if (!v?.trim()) continue;
      const top = spot.startsWith('top');
      const align = spot.endsWith('left') ? 'left' : spot.endsWith('right') ? 'right' : 'centre';
      const y = top ? H - set.margin - lineH / 2 : set.margin + lineH / 2;
      const css: CSSProperties = {
        ...style,
        top: (H - y) * k,
        transform: `translate(${align === 'centre' ? '-50%' : '0'}, -50%)`,
      };
      if (align === 'left') css.left = (set.margin + 1) * k;
      else if (align === 'right') css.right = (set.margin + 1) * k;
      else css.left = (W / 2) * k;
      items.push(
        <span key={spot} className="marks-preview-item" data-spot={spot} style={css}>
          {text(v)}
        </span>,
      );
    }
    if (imageUrl && set.image) {
      const { w, h } = imageSize(set, W);
      const p = placeMark(set.image.spot ?? 'top-left', W, H, w, h, set.margin);
      items.push(
        <img
          key="img"
          className="marks-preview-item"
          src={imageUrl}
          alt=""
          style={{ ...at(p), width: w * k, height: h * k, opacity: set.opacity }}
        />,
      );
    }
  }
  return (
    <figure className="marks-preview" data-testid="marks-preview">
      <div
        className={`marks-preview-page thumb-image${usage === 'print' ? ' marks-preview--print' : ''}`}
        style={{ width, height }}
      >
        <ThumbImage
          documentId={docId}
          pageIndex={pageIndex}
          page={page}
          width={width}
          priority={0}
        />
        <div className="marks-preview-layer" aria-hidden="true">
          {items}
        </div>
      </div>
      <figcaption className="marks-preview-caption">{label}</figcaption>
    </figure>
  );
}
