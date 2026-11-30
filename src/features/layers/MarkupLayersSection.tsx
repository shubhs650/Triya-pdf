import { Add20Regular } from '@fluentui/react-icons/svg/add';
import { ArrowDown20Regular } from '@fluentui/react-icons/svg/arrow-down';
import { ArrowSort20Regular } from '@fluentui/react-icons/svg/arrow-sort';
import { ArrowUp20Regular } from '@fluentui/react-icons/svg/arrow-up';
import { CheckmarkCircle20Regular } from '@fluentui/react-icons/svg/checkmark-circle';
import { Delete20Regular } from '@fluentui/react-icons/svg/delete';
import { Dismiss20Regular } from '@fluentui/react-icons/svg/dismiss';
import { Eye20Regular } from '@fluentui/react-icons/svg/eye';
import { EyeOff20Regular } from '@fluentui/react-icons/svg/eye-off';
import { LockClosed20Regular } from '@fluentui/react-icons/svg/lock-closed';
import { LockOpen20Regular } from '@fluentui/react-icons/svg/lock-open';
import { MoreHorizontal20Regular } from '@fluentui/react-icons/svg/more-horizontal';
import { Print20Regular } from '@fluentui/react-icons/svg/print';
import { Rename20Regular } from '@fluentui/react-icons/svg/rename';
import { SelectAllOn20Regular } from '@fluentui/react-icons/svg/select-all-on';
import { TextIndentDecrease20Regular } from '@fluentui/react-icons/svg/text-indent-decrease';
import { TextIndentIncrease20Regular } from '@fluentui/react-icons/svg/text-indent-increase';
import { useEffect, useId, useRef, useState, type DragEvent, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { metaCan } from '../../app/store/capabilities';
import { useDocuments } from '../../app/store/documentStore';
import { ownState } from '../../model/layerView';
import {
  MAX_NAME,
  asLayers,
  childrenOf,
  depthOf,
  descendantsOf,
  isLockedLayer,
  layerOf,
  removedKeys,
  type MarkupLayer,
  type MarkupLayerTree,
} from '../../model/markupLayers';
import { Button, Dialog, DropdownMenu, IconButton, type MenuEntry } from '../../ui/components';
import { useAnnotationState, useSelectedAnnotations } from '../annotate/selection';
import { setLayersShown, useDocLayers } from './layerViewStore';
import {
  deleteMarkupLayer,
  deleteMovesTo,
  hideOtherLayers,
  isLayerable,
  lockMarkupLayer,
  markupsOnLayer,
  markupsOnNoLayer,
  mergeMarkupLayer,
  moveMarkupLayer,
  moveMarkupsTo,
  nestMarkupLayer,
  newLayer,
  placeMarkupLayer,
  printMarkupLayer,
  renameMarkupLayer,
  selectAllOnLayer,
  setActiveLayer,
  useDocMarkup,
} from './markupLayerStore';

const DRAG_TYPE = 'application/x-triya-markup-layer';
type Where = 'before' | 'inside' | 'after';

/**
 * Markup layers in the Layers pane (M15-05, D-81, ADR-036): the layers the
 * document's comments and measurements are on, as a tree. Each row has an eye
 * (the reader's view, as for drawing layers), its name (a click makes it the
 * active layer new items go on), a lock and an options menu with every
 * command. Keys on a name: F2 renames, Delete deletes, Alt+Up/Down moves,
 * Alt+Right/Left nests and un-nests, Shift+F10 or the Menu key opens the
 * options, Up/Down go to the next row. Rows can also be dragged. Every change
 * of the file is one undo step and written with the next Ctrl+S.
 */
export function MarkupLayersSection({ docId, first }: { docId: string; first: boolean }) {
  const { t } = useTranslation();
  const m = useDocMarkup(docId);
  const v = useDocLayers(docId);
  const meta = useDocuments((s) => s.docs[docId]?.meta);
  // The markups' layers and counts follow every change of the document's markups.
  useAnnotationState(docId);
  const selected = useSelectedAnnotations(docId).filter(isLayerable);
  const canEdit = metaCan(meta, 'annotate');
  const [renaming, setRenaming] = useState<string | null>(null);
  const [deleting, setDeleting] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState<string | null>(null);
  const [drag, setDrag] = useState<{ from: string; over: string | null; where: Where } | null>(
    null,
  );
  const list = useRef<HTMLUListElement>(null);
  const focusKey = useRef<string | null>(null);
  /** What a menu item does once the menu has closed (a rename field or a dialog takes focus). */
  const afterMenu = useRef<(() => void) | null>(null);
  const hintId = useId();

  const nameOf = (key: string): HTMLElement | null =>
    list.current?.querySelector<HTMLElement>(`[data-markup-layer="${key}"] .layer-name-button`) ??
    null;
  // After a keyboard move or a rename, focus goes back to the layer's name.
  useEffect(() => {
    const k = focusKey.current;
    if (!k || renaming !== null) return;
    focusKey.current = null;
    list.current
      ?.querySelector<HTMLElement>(`[data-markup-layer="${k}"] .layer-name-button`)
      ?.focus();
  });

  const tree = m.tree;
  const switchLayers = asLayers(tree);
  const byNum = new Map(switchLayers.map((l) => [l.id, l]));
  const shownNum = (l: MarkupLayer): boolean | undefined => {
    if (l.num === undefined) return undefined;
    const sl = byNum.get(l.num);
    return sl ? ownState(sl, v.switches) : undefined;
  };
  const drawn = (l: MarkupLayer): boolean =>
    [l, ...ancestorsOf(tree, l.key)].every((x) => shownNum(x) !== false);
  const markupCount = (key: string): number => markupsOnLayer(docId, key).length;
  const noLayer = m.status === 'ready' ? markupsOnNoLayer(docId) : [];

  const header = (
    <div className="layers-toolbar layers-section">
      <h2 className="layers-title" id="layers-markup-title">
        {t('layers.markup')}
      </h2>
      <Button
        label={t('layers.new')}
        variant="subtle"
        size="small"
        icon={<Add20Regular />}
        disabled={!canEdit || m.status !== 'ready'}
        data-pane-focus={first || undefined}
        onClick={() => {
          const key = newLayer(docId);
          if (key) setRenaming(key);
        }}
      />
    </div>
  );
  if (m.status === 'loading')
    return (
      <>
        {header}
        <p className="layers-note">{t('layers.loading')}</p>
      </>
    );
  if (m.status === 'failed')
    return (
      <>
        {header}
        <p className="layers-note">{t('layers.failed')}</p>
      </>
    );

  const focusRow = (key: string): void => {
    focusKey.current = key;
  };
  const keyNav = (e: KeyboardEvent<HTMLButtonElement>, key: string): void => {
    const l = layerOf(tree, key);
    if (!l) return;
    const locked = isLockedLayer(tree, key);
    if (e.key === 'F2' && canEdit) {
      e.preventDefault();
      setRenaming(key);
    } else if (e.key === 'Delete' && canEdit) {
      e.preventDefault();
      setDeleting(key);
    } else if (e.key === 'ContextMenu' || (e.key === 'F10' && e.shiftKey)) {
      e.preventDefault();
      setMenuOpen(key);
    } else if (e.altKey && canEdit && !locked) {
      const run =
        e.key === 'ArrowUp'
          ? () => moveMarkupLayer(docId, key, 'up')
          : e.key === 'ArrowDown'
            ? () => moveMarkupLayer(docId, key, 'down')
            : e.key === 'ArrowRight'
              ? () => nestMarkupLayer(docId, key, 'in')
              : e.key === 'ArrowLeft'
                ? () => nestMarkupLayer(docId, key, 'out')
                : null;
      if (!run) return;
      e.preventDefault();
      focusRow(key);
      void run();
    } else if (
      !e.altKey &&
      !e.ctrlKey &&
      !e.metaKey &&
      (e.key === 'ArrowUp' || e.key === 'ArrowDown')
    ) {
      const names = [...(list.current?.querySelectorAll<HTMLElement>('.layer-name-button') ?? [])];
      const i = names.indexOf(e.currentTarget);
      const next = names[e.key === 'ArrowUp' ? i - 1 : i + 1];
      if (next) {
        e.preventDefault();
        next.focus();
      }
    }
  };

  const dropOf = (e: DragEvent<HTMLElement>) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-markup-layer]');
    const over = row?.dataset['markupLayer'];
    if (!drag || !row || !over || over === drag.from) return null;
    if (descendantsOf(tree, drag.from).some((d) => d.key === over)) return null;
    const r = row.getBoundingClientRect();
    const y = (e.clientY - r.top) / Math.max(1, r.height);
    const where: Where = y < 0.3 ? 'before' : y > 0.7 ? 'after' : 'inside';
    return { over, where };
  };
  const onDrop = (e: DragEvent<HTMLElement>): void => {
    const d = dropOf(e);
    const from = drag?.from;
    setDrag(null);
    if (!d || !from) return;
    e.preventDefault();
    const over = layerOf(tree, d.over);
    if (!over) return;
    focusRow(from);
    if (d.where === 'inside') {
      const n = childrenOf(tree, over.key).filter((c) => c.key !== from).length;
      void placeMarkupLayer(docId, from, over.key, n);
      return;
    }
    const sibs = childrenOf(tree, over.parent).filter((c) => c.key !== from);
    const i = sibs.findIndex((c) => c.key === over.key);
    void placeMarkupLayer(docId, from, over.parent, d.where === 'before' ? i : i + 1);
  };

  const menuFor = (l: MarkupLayer): MenuEntry[] => {
    const locked = isLockedLayer(tree, l.key);
    const sibs = childrenOf(tree, l.parent);
    const i = sibs.findIndex((s) => s.key === l.key);
    const mergeTargets = tree.layers.filter(
      (x) => x.key !== l.key && !removedKeys(tree, l.key).includes(x.key),
    );
    const entries: MenuEntry[] = [
      {
        id: 'new-sub',
        label: t('layers.newSub'),
        icon: <Add20Regular />,
        disabled: !canEdit,
        onSelect: () => {
          const key = newLayer(docId, { parent: l.key });
          if (key)
            afterMenu.current = () => {
              setRenaming(key);
            };
        },
      },
      {
        id: 'rename',
        label: t('layers.rename'),
        icon: <Rename20Regular />,
        disabled: !canEdit,
        onSelect: () => {
          afterMenu.current = () => {
            setRenaming(l.key);
          };
        },
      },
      {
        id: 'delete',
        label: t('layers.delete'),
        icon: <Delete20Regular />,
        disabled: !canEdit,
        onSelect: () => {
          afterMenu.current = () => {
            nameOf(l.key)?.focus();
            setDeleting(l.key);
          };
        },
      },
      { kind: 'separator', id: 's1' },
      {
        id: 'active',
        label: m.active === l.key ? t('layers.clearActive') : t('layers.setActive'),
        icon: <CheckmarkCircle20Regular />,
        disabled: !canEdit,
        onSelect: () => {
          setActiveLayer(docId, m.active === l.key ? null : l.key);
        },
      },
      {
        kind: 'checkbox',
        id: 'lock',
        label: t('layers.lockItem'),
        checked: l.locked,
        disabled: !canEdit,
        onCheckedChange: (on) => {
          void lockMarkupLayer(docId, l.key, on);
        },
      },
      {
        kind: 'submenu',
        id: 'print',
        label: t('layers.printing'),
        icon: <Print20Regular />,
        entries: [
          {
            kind: 'radio',
            id: 'print-usage',
            label: t('layers.printing'),
            value: l.print ?? 'shown',
            options: [
              { value: 'shown', label: t('layers.printWhenShown') },
              { value: 'never', label: t('layers.neverPrint') },
              { value: 'only', label: t('layers.printOnly') },
            ],
            onValueChange: (value) => {
              if (!canEdit) return;
              void printMarkupLayer(
                docId,
                l.key,
                value === 'never' || value === 'only' ? value : undefined,
              );
            },
          },
        ],
      },
      { kind: 'separator', id: 's2' },
      {
        id: 'move-here',
        label: t('layers.moveHere'),
        disabled: !canEdit || locked || selected.length === 0,
        onSelect: () => {
          void moveMarkupsTo(
            docId,
            selected.map((a) => a.id),
            l.key,
          );
        },
      },
      {
        id: 'select-all',
        label: t('layers.selectAll'),
        icon: <SelectAllOn20Regular />,
        disabled: locked || !drawn(l),
        onSelect: () => {
          selectAllOnLayer(docId, l.key);
        },
      },
      {
        id: 'hide-others',
        label: t('layers.hideOthers'),
        icon: <EyeOff20Regular />,
        onSelect: () => {
          hideOtherLayers(docId, l.key);
        },
      },
      {
        id: 'show-all',
        label: t('layers.showAll'),
        icon: <Eye20Regular />,
        onSelect: () => {
          setLayersShown(
            docId,
            switchLayers.map((x) => x.id),
            true,
          );
        },
      },
      {
        kind: 'submenu',
        id: 'merge',
        label: t('layers.mergeInto'),
        entries: mergeTargets.length
          ? mergeTargets.map((x) => ({
              id: `merge-${x.key}`,
              label: x.name,
              disabled: !canEdit || locked,
              onSelect: () => {
                void mergeMarkupLayer(docId, l.key, x.key);
              },
            }))
          : [{ id: 'merge-none', label: t('layers.markupEmpty'), disabled: true, onSelect: noop }],
      },
      {
        kind: 'submenu',
        id: 'arrange',
        label: t('layers.arrange'),
        icon: <ArrowSort20Regular />,
        entries: [
          {
            id: 'up',
            label: t('layers.moveUp'),
            icon: <ArrowUp20Regular />,
            disabled: !canEdit || i <= 0,
            onSelect: () => {
              focusRow(l.key);
              void moveMarkupLayer(docId, l.key, 'up');
            },
          },
          {
            id: 'down',
            label: t('layers.moveDown'),
            icon: <ArrowDown20Regular />,
            disabled: !canEdit || i < 0 || i >= sibs.length - 1,
            onSelect: () => {
              focusRow(l.key);
              void moveMarkupLayer(docId, l.key, 'down');
            },
          },
          {
            id: 'nest-in',
            label: t('layers.nestIn'),
            icon: <TextIndentIncrease20Regular />,
            disabled: !canEdit || i <= 0,
            onSelect: () => {
              focusRow(l.key);
              void nestMarkupLayer(docId, l.key, 'in');
            },
          },
          {
            id: 'nest-out',
            label: t('layers.nestOut'),
            icon: <TextIndentDecrease20Regular />,
            disabled: !canEdit || l.parent === undefined,
            onSelect: () => {
              focusRow(l.key);
              void nestMarkupLayer(docId, l.key, 'out');
            },
          },
        ],
      },
    ];
    return entries;
  };

  const noLayerEntries: MenuEntry[] = [
    {
      id: 'move-here',
      label: t('layers.moveHere'),
      disabled: !canEdit || selected.length === 0,
      onSelect: () => {
        void moveMarkupsTo(
          docId,
          selected.map((a) => a.id),
          null,
        );
      },
    },
    {
      id: 'select-all',
      label: t('layers.selectAll'),
      icon: <SelectAllOn20Regular />,
      disabled: noLayer.length === 0,
      onSelect: () => {
        selectAllOnLayer(docId, null);
      },
    },
  ];

  const deletingLayer = deleting ? layerOf(tree, deleting) : undefined;

  return (
    <>
      {header}
      {m.error ? (
        <p className="layers-note layers-error" role="alert">
          {m.error === 'layers-encrypted' ? t('layers.stageEncrypted') : t('layers.stageFailed')}
        </p>
      ) : null}
      {!canEdit ? <p className="layers-note">{t('layers.denied')}</p> : null}
      {tree.layers.length === 0 ? <p className="layers-note">{t('layers.markupEmpty')}</p> : null}
      {/* Drops land on the rows (each name is draggable); Alt+arrows on a name do the same. */}
      {/* eslint-disable-next-line jsx-a11y/no-static-element-interactions -- the drop target of a drag; the keyboard way is Alt+arrows */}
      <div
        className="markup-layer-drop"
        onDragOver={(e) => {
          const d = dropOf(e);
          if (!d || !drag) {
            if (drag?.over) setDrag({ ...drag, over: null });
            return;
          }
          e.preventDefault();
          e.dataTransfer.dropEffect = 'move';
          if (drag.over !== d.over || drag.where !== d.where)
            setDrag({ ...drag, over: d.over, where: d.where });
        }}
        onDrop={onDrop}
        onDragEnd={() => {
          setDrag(null);
        }}
      >
        <ul
          ref={list}
          className="layer-list markup-layer-list"
          aria-labelledby="layers-markup-title"
          aria-describedby={hintId}
        >
          {tree.layers.map((l) => {
            const own = shownNum(l);
            const isDrawn = drawn(l);
            const locked = isLockedLayer(tree, l.key);
            const count = markupCount(l.key);
            const active = m.active === l.key;
            const eyeLabel =
              own === false
                ? t('layers.show', { name: l.name })
                : t('layers.hide', { name: l.name });
            const parent = l.parent ? layerOf(tree, l.parent) : undefined;
            const notes: string[] = [];
            if (own !== false && !isDrawn && parent)
              notes.push(t('layers.hiddenWith', { name: parent.name }));
            if (locked) notes.push(t('layers.lockedMarkupHint'));
            if (active) notes.push(t('layers.activeHint'));
            const descId = `markup-layer-desc-${l.key}`;
            return (
              <li
                key={l.key}
                className={[
                  'layer',
                  'markup-layer',
                  drag?.over === l.key ? `layer--drop-${drag.where}` : '',
                ]
                  .filter(Boolean)
                  .join(' ')}
                data-markup-layer={l.key}
                data-shown={isDrawn ? 'true' : 'false'}
                data-active={active ? 'true' : undefined}
                data-locked={locked ? 'true' : undefined}
                data-dimmed={own !== false && !isDrawn ? 'true' : undefined}
                style={indent(depthOf(tree, l.key))}
              >
                <IconButton
                  className="layer-eye"
                  label={l.locked ? `${eyeLabel} (${t('layers.locked')})` : eyeLabel}
                  aria-pressed={own !== false}
                  aria-disabled={l.locked || own === undefined || undefined}
                  aria-describedby={notes.length ? descId : undefined}
                  tooltip={false}
                  icon={own === false ? <EyeOff20Regular /> : <Eye20Regular />}
                  onClick={() => {
                    if (l.locked || l.num === undefined || own === undefined) return;
                    setLayersShown(docId, [l.num], !own);
                  }}
                />
                {renaming === l.key ? (
                  <RenameField
                    name={l.name}
                    onDone={(name) => {
                      setRenaming(null);
                      focusRow(l.key);
                      if (name !== null) void renameMarkupLayer(docId, l.key, name);
                    }}
                  />
                ) : (
                  <button
                    type="button"
                    className="layer-name-button"
                    aria-pressed={active}
                    aria-describedby={notes.length ? `${descId} ${hintId}` : hintId}
                    draggable={canEdit && renaming === null}
                    onDragStart={(e) => {
                      if (!canEdit) {
                        e.preventDefault();
                        return;
                      }
                      e.dataTransfer.setData(DRAG_TYPE, l.key);
                      e.dataTransfer.effectAllowed = 'move';
                      setDrag({ from: l.key, over: null, where: 'inside' });
                    }}
                    onClick={() => {
                      if (canEdit) setActiveLayer(docId, active ? null : l.key);
                    }}
                    onKeyDown={(e) => {
                      keyNav(e, l.key);
                    }}
                  >
                    {l.name}
                  </button>
                )}
                <span className="layer-badges">
                  {active ? (
                    <span className="layer-badge layer-badge--active">{t('layers.active')}</span>
                  ) : null}
                  {l.print === 'never' ? (
                    <span className="layer-badge">{t('layers.neverPrint')}</span>
                  ) : l.print === 'only' ? (
                    <span className="layer-badge">{t('layers.printOnly')}</span>
                  ) : null}
                  <span className="layer-count">{t('layers.count', { count })}</span>
                </span>
                <IconButton
                  className="layer-lock-button"
                  label={
                    l.locked
                      ? t('layers.unlock', { name: l.name })
                      : t('layers.lock', { name: l.name })
                  }
                  aria-pressed={l.locked}
                  disabled={!canEdit}
                  tooltip={false}
                  icon={l.locked ? <LockClosed20Regular /> : <LockOpen20Regular />}
                  onClick={() => {
                    void lockMarkupLayer(docId, l.key, !l.locked);
                  }}
                />
                <DropdownMenu
                  align="end"
                  open={menuOpen === l.key}
                  onOpenChange={(o) => {
                    setMenuOpen(o ? l.key : null);
                  }}
                  onCloseAutoFocus={(e) => {
                    const then = afterMenu.current;
                    afterMenu.current = null;
                    if (!then) return;
                    e.preventDefault();
                    then();
                  }}
                  trigger={
                    <IconButton
                      label={t('layers.markupMenu', { name: l.name })}
                      icon={<MoreHorizontal20Regular />}
                      tooltip={false}
                    />
                  }
                  entries={menuFor(l)}
                />
                {notes.length ? (
                  <span id={descId} className="layer-desc">
                    {notes.join(' ')}
                  </span>
                ) : null}
              </li>
            );
          })}
          <li className="layer markup-layer markup-layer--none" data-markup-layer-none>
            <span className="layer-name">{t('layers.noLayer')}</span>
            <span className="layer-badges">
              <span className="layer-count">{t('layers.count', { count: noLayer.length })}</span>
            </span>
            <DropdownMenu
              align="end"
              trigger={
                <IconButton
                  label={t('layers.noLayerMenu')}
                  icon={<MoreHorizontal20Regular />}
                  tooltip={false}
                />
              }
              entries={noLayerEntries}
            />
          </li>
        </ul>
      </div>
      <p id={hintId} hidden>
        {t('layers.markupHint')}
      </p>
      {deletingLayer ? (
        <DeleteDialog
          name={deletingLayer.name}
          count={markupCount(deletingLayer.key)}
          to={deleteMovesTo(tree, deletingLayer.key)}
          onClose={(choice) => {
            const key = deletingLayer.key;
            setDeleting(null);
            if (choice) void deleteMarkupLayer(docId, key, choice);
          }}
        />
      ) : null}
    </>
  );
}

const noop = (): void => undefined;

function ancestorsOf(tree: MarkupLayerTree, key: string): MarkupLayer[] {
  const out: MarkupLayer[] = [];
  let p = layerOf(tree, key)?.parent;
  while (p !== undefined && out.length < 64) {
    const l = layerOf(tree, p);
    if (!l) break;
    out.push(l);
    p = l.parent;
  }
  return out;
}

const indent = (depth: number) =>
  depth > 0
    ? { paddingInlineStart: `calc(var(--space-2) + ${String(depth)} * var(--space-5))` }
    : undefined;

/** The name edited in place (F2, Rename, New Layer): Enter or leaving it keeps it, Esc not. */
function RenameField({ name, onDone }: { name: string; onDone: (name: string | null) => void }) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const done = useRef(false);
  useEffect(() => {
    input.current?.focus();
    input.current?.select();
  }, []);
  const finish = (value: string | null): void => {
    if (done.current) return;
    done.current = true;
    const v = value?.trim() ?? '';
    onDone(v && v !== name ? v : null);
  };
  return (
    <input
      ref={input}
      className="layer-rename"
      aria-label={t('layers.renameField')}
      defaultValue={name}
      maxLength={MAX_NAME}
      onKeyDownCapture={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          finish(input.current?.value ?? null);
        } else if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          finish(null);
        }
      }}
      onKeyDown={(e) => {
        e.stopPropagation();
      }}
      onBlur={() => {
        finish(input.current?.value ?? null);
      }}
    />
  );
}

/** Delete asks what happens to the layer's markups (D-81). */
function DeleteDialog({
  name,
  count,
  to,
  onClose,
}: {
  name: string;
  count: number;
  to: 'markups' | 'none';
  onClose: (choice: 'delete' | 'move' | null) => void;
}) {
  const { t } = useTranslation();
  const cancel = useRef<HTMLButtonElement>(null);
  const body =
    count === 0
      ? t('layers.deleteEmpty')
      : to === 'markups'
        ? t('layers.deleteBody', { count })
        : t('layers.deleteBodyNone', { count });
  return (
    <Dialog
      open
      onOpenChange={(o) => {
        if (!o) onClose(null);
      }}
      title={t('layers.deleteTitle', { name })}
      description={body}
      closeIcon={<Dismiss20Regular />}
      initialFocus={cancel}
      footer={
        <>
          {count > 0 ? (
            <>
              <Button
                label={to === 'markups' ? t('layers.moveToMarkups') : t('layers.moveToNone')}
                variant="primary"
                onClick={() => {
                  onClose('move');
                }}
              />
              <Button
                label={t('layers.deleteMarkups')}
                onClick={() => {
                  onClose('delete');
                }}
              />
            </>
          ) : (
            <Button
              label={t('layers.deleteOnly')}
              variant="primary"
              onClick={() => {
                onClose('delete');
              }}
            />
          )}
          <Button
            ref={cancel}
            label={t('layers.cancel')}
            onClick={() => {
              onClose(null);
            }}
          />
        </>
      }
    />
  );
}
