import { ArrowDown16Regular } from '@fluentui/react-icons/svg/arrow-down';
import { ArrowUp16Regular } from '@fluentui/react-icons/svg/arrow-up';
import { ChevronDown16Regular } from '@fluentui/react-icons/svg/chevron-down';
import { Delete16Regular } from '@fluentui/react-icons/svg/delete';
import { Dismiss20Regular } from '@fluentui/react-icons/svg/dismiss';
import { useEffect, useId, useRef, useState, type DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useDocuments } from '../../app/store/documentStore';
import { format, msg, type MessageKey } from '../../i18n';
import { COMBINE_MAX_SOURCES, type CombineOptions } from '../../model/combine';
import {
  Button,
  Dialog,
  DropdownMenu,
  IconButton,
  TextField,
  type MenuEntry,
} from '../../ui/components';
import { dialogHelp } from '../help/openHelp';
import { workClient } from '../view/host';
import { sourcePages } from './assemble';
import {
  addFiles,
  addTabs,
  closeCombine,
  moveSource,
  onSource,
  openDocuments,
  pagesOf,
  pickFiles,
  plannedRenames,
  removeSource,
  runCombine,
  setOption,
  setRange,
  unlock,
  useCombine,
  type CombineSource,
} from './combine';

// Combine Files (M15-09, D-84): open documents, PDF files and images in the
// order they go in (drag, or Move up/down for the keyboard), each PDF with a
// page range and a strip of the pages it gives; keep or drop bookmarks,
// comments and form fields, with the field names an earlier file already uses
// listed with their new names. Markup layers with one name join, and each
// file's drawing layers are grouped under its name (said in the note).

/** Pages shown in a source's strip (the rest are counted). */
const STRIP_PAGES = 12;
/** A thumbnail's height in CSS pixels. */
const THUMB_PX = 56;

const KIND_LABEL: Record<CombineSource['kind'], MessageKey> = {
  tab: msg('combine.kind.tab'),
  pdf: msg('combine.kind.pdf'),
  image: msg('combine.kind.image'),
};

const OPTIONS: readonly { key: keyof CombineOptions; label: MessageKey; hint: MessageKey }[] = [
  {
    key: 'bookmarks',
    label: msg('combine.options.bookmarks'),
    hint: msg('combine.options.bookmarksHint'),
  },
  {
    key: 'comments',
    label: msg('combine.options.comments'),
    hint: msg('combine.options.commentsHint'),
  },
  { key: 'fields', label: msg('combine.options.fields'), hint: msg('combine.options.fieldsHint') },
];

export function CombineDialog() {
  const open = useCombine((s) => s.open);
  return open ? <CombineForm /> : null;
}

function CombineForm() {
  const { t } = useTranslation();
  const ids = useId();
  const sources = useCombine((s) => s.sources);
  const options = useCombine((s) => s.options);
  const overflow = useCombine((s) => s.overflow);
  // Re-read the open documents when tabs open or close while the dialog is up.
  useDocuments((s) => s.order.length);
  const [dragged, setDragged] = useState<number | null>(null);
  const [dropping, setDropping] = useState(false);
  const pages = sources.map(pagesOf);
  const total = pages.reduce((n, p) => n + (p?.length ?? 0), 0);
  const ready = sources.length > 0 && pages.every((p) => p !== null && p.length > 0);
  const renames = options.fields ? plannedRenames(sources) : [];
  const tabs = openDocuments();
  const addEntries: MenuEntry[] = [
    ...tabs.map((m) => ({
      id: m.id,
      label: m.name,
      onSelect: () => {
        addTabs([m.id]);
      },
    })),
    { kind: 'separator', id: 'sep' },
    {
      id: 'all',
      label: t('combine.addAllOpen'),
      onSelect: () => {
        addTabs(tabs.map((m) => m.id));
      },
    },
  ];

  const dropFiles = (e: DragEvent) => {
    if (dragged !== null || e.dataTransfer.files.length === 0) return false;
    e.preventDefault();
    e.stopPropagation();
    setDropping(false);
    void addFiles([...e.dataTransfer.files]);
    return true;
  };

  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) closeCombine();
      }}
      title={t('combine.title')}
      description={t('combine.description')}
      closeIcon={<Dismiss20Regular />}
      help={dialogHelp('organize-pages')}
      className="combine-dialog"
      footer={
        <>
          <span className="combine-total print-note" data-testid="combine-total">
            {t('combine.total', {
              count: total,
              n: format.number(total, 0),
              files: format.number(sources.length, 0),
            })}
          </span>
          <Button
            label={t('combine.confirm')}
            variant="primary"
            type="submit"
            form={`${ids}-form`}
            disabled={!ready}
          />
          <Button
            label={t('combine.cancel')}
            onClick={() => {
              closeCombine();
            }}
          />
        </>
      }
    >
      <form
        id={`${ids}-form`}
        className="scale-form combine-form"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          if (ready) void runCombine();
        }}
      >
        <div className="combine-add">
          <DropdownMenu
            trigger={
              <Button
                label={t('combine.addOpen')}
                icon={<ChevronDown16Regular />}
                className="combine-menu-button"
                disabled={tabs.length === 0}
              />
            }
            entries={addEntries}
            inDialog
          />
          <Button
            label={t('combine.addFiles')}
            onClick={() => {
              void pickFiles();
            }}
          />
        </div>
        {/* Files dropped here join the list (not opened as tabs); the buttons are the keyboard path. */}
        {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions */}
        <div
          className={dropping ? 'combine-drop combine-drop--over' : 'combine-drop'}
          onDragOver={(e: DragEvent) => {
            if (dragged !== null) return;
            if (![...e.dataTransfer.types].includes('Files')) return;
            e.preventDefault();
            e.stopPropagation();
            setDropping(true);
          }}
          onDragLeave={() => {
            setDropping(false);
          }}
          onDrop={dropFiles}
        >
          {sources.length === 0 ? (
            <p className="print-note combine-empty">{t('combine.empty')}</p>
          ) : (
            <ol className="combine-list" aria-label={t('combine.list')} data-testid="combine-list">
              {sources.map((src, i) => (
                // Drag is the pointer shortcut; the Move up/down buttons are the keyboard path (rule 12).
                // eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions
                <li
                  key={src.id}
                  className={dragged === i ? 'combine-item combine-item--dragged' : 'combine-item'}
                  draggable
                  onDragStart={(e: DragEvent) => {
                    setDragged(i);
                    e.dataTransfer.effectAllowed = 'move';
                  }}
                  onDragOver={(e: DragEvent) => {
                    if (dragged !== null) e.preventDefault();
                  }}
                  onDrop={(e: DragEvent) => {
                    if (dragged === null) return;
                    e.preventDefault();
                    e.stopPropagation();
                    moveSource(dragged, i);
                    setDragged(null);
                  }}
                  onDragEnd={() => {
                    setDragged(null);
                  }}
                >
                  <span className="combine-number" aria-hidden="true">
                    {format.number(i + 1, 0)}
                  </span>
                  <SourceRow src={src} pages={pages[i] ?? null} />
                  <span className="combine-controls">
                    <IconButton
                      label={t('combine.up', { name: src.name })}
                      icon={<ArrowUp16Regular />}
                      disabled={i === 0}
                      onClick={() => {
                        moveSource(i, i - 1);
                      }}
                    />
                    <IconButton
                      label={t('combine.down', { name: src.name })}
                      icon={<ArrowDown16Regular />}
                      disabled={i === sources.length - 1}
                      onClick={() => {
                        moveSource(i, i + 1);
                      }}
                    />
                    <IconButton
                      label={t('combine.remove', { name: src.name })}
                      icon={<Delete16Regular />}
                      onClick={() => {
                        removeSource(src.id);
                      }}
                    />
                  </span>
                </li>
              ))}
            </ol>
          )}
        </div>
        {overflow ? (
          <p className="print-error" role="alert">
            {t('combine.overflow', {
              count: overflow,
              n: format.number(overflow, 0),
              max: format.number(COMBINE_MAX_SOURCES, 0),
            })}
          </p>
        ) : null}
        <fieldset className="scale-where combine-options">
          <legend className="ui-field-label">{t('combine.options.legend')}</legend>
          {OPTIONS.map((o) => (
            <label key={o.key} className="scale-radio combine-option">
              <input
                type="checkbox"
                checked={options[o.key]}
                aria-describedby={`${ids}-${o.key}`}
                onChange={(e) => {
                  setOption(o.key, e.currentTarget.checked);
                }}
              />
              <span>
                {t(o.label)}
                <span id={`${ids}-${o.key}`} className="combine-hint">
                  {t(o.hint)}
                </span>
              </span>
            </label>
          ))}
        </fieldset>
        {renames.length ? (
          <div className="combine-renames" data-testid="combine-renames">
            <p className="print-note">
              {t('combine.renames', { count: renames.length, n: format.number(renames.length, 0) })}
            </p>
            <ul aria-label={t('combine.renamesList')}>
              {renames.map((r) => (
                <li key={`${String(r.part)}-${r.from}`}>
                  {t('combine.rename', {
                    from: r.from,
                    to: r.to,
                    name: sources[r.part]?.name ?? '',
                  })}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
        <p className="print-note">{t('combine.layersNote')}</p>
      </form>
    </Dialog>
  );
}

/** One source: its name and kind, a password field or its page range, and its pages' strip. */
function SourceRow({ src, pages }: { src: CombineSource; pages: number[] | null }) {
  const { t } = useTranslation();
  const [password, setPassword] = useState('');
  const range = sourcePages(src);
  const status = (() => {
    if (src.status === 'opening') return t('combine.opening');
    if (src.status === 'unreadable')
      return t(
        src.kind === 'image' ? msg('combine.imageUnreadable') : msg('pages.file.unreadable'),
      );
    if (src.status === 'password') return null;
    if (src.kind === 'image') return t(KIND_LABEL.image);
    return t('combine.pageCount', {
      kind: t(KIND_LABEL[src.kind]),
      count: src.pageCount,
      n: format.number(src.pageCount, 0),
    });
  })();
  return (
    <div className="combine-source">
      <span className="combine-name">{src.name}</span>
      {status ? (
        <span
          className={src.status === 'unreadable' ? 'combine-status print-error' : 'combine-status'}
          {...(src.status === 'unreadable' ? { role: 'alert' } : {})}
        >
          {status}
        </span>
      ) : null}
      {src.status === 'password' || (src.status === 'ready' && !src.fullAccess) ? (
        <div className="combine-password">
          {src.status === 'ready' ? (
            <p className="print-error" role="alert">
              {t('pages.file.restricted')}
            </p>
          ) : null}
          {src.kind === 'tab' ? null : (
            <>
              <TextField
                label={t('pages.file.password', { name: src.name })}
                type="password"
                value={password}
                error={src.wrongPassword ? t('pages.file.wrongPassword') : undefined}
                onChange={(e) => {
                  setPassword(e.currentTarget.value);
                }}
              />
              <Button
                label={t('pages.file.unlock')}
                onClick={() => {
                  unlock(src.id, password);
                }}
              />
            </>
          )}
        </div>
      ) : null}
      {src.status === 'ready' && src.fullAccess && src.kind !== 'image' && src.pageCount > 1 ? (
        <TextField
          label={t('pages.file.range', { name: src.name })}
          placeholder={t('pages.file.rangeHint')}
          value={src.range}
          error={range.ok ? undefined : t(range.error)}
          onChange={(e) => {
            setRange(src.id, e.currentTarget.value);
          }}
        />
      ) : null}
      {pages?.length ? <Strip src={src} pages={pages} /> : null}
    </div>
  );
}

/** The first pages the source gives, small, in order; the rest counted. */
function Strip({ src, pages }: { src: CombineSource; pages: number[] }) {
  const { t } = useTranslation();
  const shown = pages.slice(0, STRIP_PAGES);
  const key = shown.join(',');
  const [thumbs, setThumbs] = useState<Map<number, ImageBitmap>>(() => new Map());
  const cache = useRef(new Map<number, ImageBitmap>());

  useEffect(() => {
    let live = true;
    const want = [...new Set(shown)].filter((p) => !cache.current.has(p));
    // A short pause: typing a range asks once it settles.
    const timer = setTimeout(() => {
      if (want.length === 0) {
        setThumbs(new Map(cache.current));
        return;
      }
      const height = Math.round(THUMB_PX * Math.min(2, window.devicePixelRatio || 1));
      const call = () =>
        workClient().run('combineThumbs', {
          ...(src.kind === 'tab' && src.docId ? { docId: src.docId } : { key: src.id }),
          pages: want,
          height,
        }).promise;
      onSource(src, call)
        .then(({ thumbs: got }) => {
          for (const g of got) {
            if (live) cache.current.set(g.page, g.bitmap);
            else g.bitmap.close();
          }
          if (live) setThumbs(new Map(cache.current));
        })
        .catch(() => undefined);
    }, 250);
    return () => {
      live = false;
      clearTimeout(timer);
    };
    // `shown` is keyed by `key`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, src.id, src.status]);

  useEffect(
    () => () => {
      for (const b of cache.current.values()) b.close();
      cache.current.clear();
    },
    [],
  );

  const more = pages.length - shown.length;
  return (
    <div className="combine-strip" data-testid="combine-strip">
      <span className="combine-strip-pages" aria-hidden="true">
        {shown.map((p, i) => (
          <Thumb key={`${String(i)}-${String(p)}`} bitmap={thumbs.get(p)} page={p} />
        ))}
      </span>
      <span className="combine-strip-count">
        {more > 0 ? t('combine.stripMore', { count: more, n: format.number(more, 0) }) : null}
        <span className="ui-visually-hidden">
          {t('combine.stripPages', { count: pages.length, n: format.number(pages.length, 0) })}
        </span>
      </span>
    </div>
  );
}

function Thumb({ bitmap, page }: { bitmap: ImageBitmap | undefined; page: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const c = ref.current;
    if (!c || !bitmap) return;
    c.width = bitmap.width;
    c.height = bitmap.height;
    c.getContext('2d')?.drawImage(bitmap, 0, 0);
  }, [bitmap]);
  const ratio = bitmap ? bitmap.width / bitmap.height : 0.75;
  return (
    <span className="combine-thumb" data-page={page + 1}>
      <canvas
        ref={ref}
        style={{ height: THUMB_PX, width: Math.round(THUMB_PX * ratio) }}
        className={bitmap ? undefined : 'combine-thumb--loading'}
      />
      <span className="combine-thumb-number">{format.number(page + 1, 0)}</span>
    </span>
  );
}
