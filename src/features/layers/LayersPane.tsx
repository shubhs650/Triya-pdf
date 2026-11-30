import { ArrowMove20Regular } from '@fluentui/react-icons/svg/arrow-move';
import { ArrowReset20Regular } from '@fluentui/react-icons/svg/arrow-reset';
import { Delete20Regular } from '@fluentui/react-icons/svg/delete';
import { Eye20Regular } from '@fluentui/react-icons/svg/eye';
import { EyeOff20Regular } from '@fluentui/react-icons/svg/eye-off';
import { LayerDiagonalAdd20Regular } from '@fluentui/react-icons/svg/layer-diagonal-add';
import { LockClosed16Regular } from '@fluentui/react-icons/svg/lock-closed';
import { MoreHorizontal20Regular } from '@fluentui/react-icons/svg/more-horizontal';
import { Save20Regular } from '@fluentui/react-icons/svg/save';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { metaCan } from '../../app/store/capabilities';
import { useDocuments } from '../../app/store/documentStore';
import { effectiveStates, isFileDefault, isMarkupLayer, ownState } from '../../model/layerView';
import { MARKUP_HEADING, type Layer } from '../../model/ocg';
import { DropdownMenu, IconButton, type MenuEntry } from '../../ui/components';
import {
  deleteImportLayer,
  moveImportedContent,
  openImportLayer,
} from '../importLayer/importLayerStore';
import { MarkupLayersSection } from './MarkupLayersSection';
import { ensureMarkupLayers, useDocMarkup } from './markupLayerStore';
import {
  layersOf,
  loadLayers,
  resetLayers,
  saveAsFileDefault,
  setLayerShown,
  useDocLayers,
} from './layerViewStore';

/**
 * The Layers pane (D-80, M15-03; ADR-036, superseding ADR-012 decision 5):
 * Drawing layers (the file's own) with an eye switch each, nested as the file
 * lists them, locked layers shown as locked; Markup layers below with every
 * command (M15-05, MarkupLayersSection.tsx). A switch is the reader's view only, kept on this device for
 * the file; the menu's Save as file's default writes it into the file with the
 * next Ctrl+S, and Reset goes back to the file's default.
 */
export function LayersPane() {
  const { t } = useTranslation();
  const docId = useDocuments((s) => s.activeId);
  const meta = useDocuments((s) => (docId ? s.docs[docId]?.meta : undefined));
  const d = useDocLayers(docId);

  useEffect(() => {
    if (docId) {
      void loadLayers(docId);
      void ensureMarkupLayers(docId);
    }
  }, [docId]);
  // Markup layers are part of what the switches and Save as file's default cover.
  useDocMarkup(docId);

  if (!docId) return <p className="pane-empty">{t('layers.noDocument')}</p>;
  if (d.status === 'failed') return <p className="pane-empty">{t('layers.failed')}</p>;
  if (!d.list) return <p className="pane-empty">{t('layers.loading')}</p>;
  if (d.list.encrypted) return <p className="pane-empty">{t('layers.encrypted')}</p>;

  // The drawing's layers from the file; the markup layers as the app has them (M15-05).
  const layers = layersOf(docId, d);
  const drawing = layers.filter((l) => !isMarkupLayer(l));
  const shown = effectiveStates(layers, d.switches);
  const atDefault = isFileDefault(layers, d.switches);
  const canWrite = metaCan(meta, 'modify');
  const names = new Map(drawing.map((l) => [l.id, l.name || t('layers.unnamed')]));
  const id = docId;
  // Layers that hold imported pages (M15-11, D-82): Move or resize, Delete.
  const imports = new Set((d.list.imports ?? []).map((l) => l.layer));
  const importMenu = (layerId: number): MenuEntry[] => [
    {
      id: 'move-imported',
      label: t('layers.moveImported'),
      description: t('layers.moveImportedHint'),
      icon: <ArrowMove20Regular />,
      disabled: !canWrite,
      onSelect: () => {
        void moveImportedContent(id, layerId);
      },
    },
    {
      id: 'delete-import',
      label: t('layers.deleteImport'),
      description: t('layers.deleteImportHint'),
      icon: <Delete20Regular />,
      disabled: !canWrite,
      onSelect: () => {
        void deleteImportLayer(id, layerId);
      },
    },
  ];

  const entries: MenuEntry[] = [
    {
      id: 'save-default',
      label: t('layers.saveDefault'),
      description: canWrite ? t('layers.saveDefaultHint') : t('layers.saveDefaultDenied'),
      icon: <Save20Regular />,
      disabled: atDefault || !canWrite,
      onSelect: () => {
        void saveAsFileDefault(id).catch(() => undefined);
      },
    },
    {
      id: 'reset',
      label: t('layers.reset'),
      icon: <ArrowReset20Regular />,
      disabled: atDefault,
      onSelect: () => {
        resetLayers(id);
      },
    },
  ];

  return (
    <div className="layers-pane">
      <div className="layers-toolbar">
        <h2 className="layers-title" id="layers-drawing-title">
          {t('layers.drawing')}
        </h2>
        <IconButton
          label={t('layers.importLayer')}
          icon={<LayerDiagonalAdd20Regular />}
          disabled={!canWrite}
          onClick={() => {
            openImportLayer(id);
          }}
        />
        <DropdownMenu
          align="end"
          trigger={<IconButton label={t('layers.menu')} icon={<MoreHorizontal20Regular />} />}
          entries={entries}
        />
      </div>
      <p className="layers-note" data-testid="layers-note">
        {atDefault ? t('layers.viewOnly') : t('layers.differs')}
      </p>
      {drawing.length === 0 ? (
        <p className="layers-note">{t('layers.drawingEmpty')}</p>
      ) : (
        <ul className="layer-list" aria-labelledby="layers-drawing-title">
          {rowsOf(drawing).map((row, i) =>
            row.kind === 'heading' ? (
              <li key={`h${String(i)}`} className="layer-heading" style={indent(row.depth)}>
                {row.text}
              </li>
            ) : (
              <LayerRow
                key={row.layer.id}
                layer={row.layer}
                name={names.get(row.layer.id) ?? ''}
                on={ownState(row.layer, d.switches)}
                drawn={shown[row.layer.id] ?? true}
                parentName={
                  row.layer.parent === undefined ? '' : (names.get(row.layer.parent) ?? '')
                }
                focus={i === 0}
                menu={imports.has(row.layer.id) ? importMenu(row.layer.id) : null}
                onToggle={(on) => {
                  setLayerShown(id, row.layer.id, on);
                }}
              />
            ),
          )}
        </ul>
      )}
      <MarkupLayersSection docId={id} first={drawing.length === 0} />
    </div>
  );
}

type Row = { kind: 'heading'; text: string; depth: number } | { kind: 'layer'; layer: Layer };

/** The drawing layers with a heading row wherever an /Order heading starts (not "Markups"). */
function rowsOf(layers: readonly Layer[]): Row[] {
  const out: Row[] = [];
  let heading: string | undefined;
  for (const l of layers) {
    if (l.heading !== heading) {
      heading = l.heading;
      if (heading !== undefined && heading !== MARKUP_HEADING)
        out.push({ kind: 'heading', text: heading, depth: l.depth ?? 0 });
    }
    out.push({ kind: 'layer', layer: l });
  }
  return out;
}

const indent = (depth: number) =>
  depth > 0
    ? { paddingInlineStart: `calc(var(--space-2) + ${String(depth)} * var(--space-5))` }
    : undefined;

function LayerRow({
  layer,
  name,
  on,
  drawn,
  parentName,
  focus,
  menu,
  onToggle,
}: {
  layer: Layer;
  name: string;
  on: boolean;
  drawn: boolean;
  parentName: string;
  focus: boolean;
  /** An import layer's commands (M15-11). */
  menu: MenuEntry[] | null;
  onToggle: (on: boolean) => void;
}) {
  const { t } = useTranslation();
  const locked = layer.locked === true;
  const label = on ? t('layers.hide', { name }) : t('layers.show', { name });
  const notes: string[] = [];
  if (on && !drawn) notes.push(t('layers.hiddenWith', { name: parentName }));
  if (locked) notes.push(t('layers.lockedHint'));
  const descId = `layer-desc-${String(layer.id)}`;
  return (
    <li
      className="layer"
      data-layer-id={layer.id}
      data-shown={drawn ? 'true' : 'false'}
      data-dimmed={on && !drawn ? 'true' : undefined}
      style={indent(layer.depth ?? 0)}
    >
      <IconButton
        className="layer-eye"
        label={locked ? `${label} (${t('layers.locked')})` : label}
        aria-pressed={on}
        aria-disabled={locked || undefined}
        aria-describedby={notes.length ? descId : undefined}
        data-pane-focus={focus || undefined}
        tooltip={false}
        icon={on ? <Eye20Regular /> : <EyeOff20Regular />}
        onClick={() => {
          if (!locked) onToggle(!on);
        }}
      />
      <span className="layer-name">{name}</span>
      <span className="layer-badges">
        {layer.print === 'never' ? (
          <span className="layer-badge">{t('layers.neverPrint')}</span>
        ) : layer.print === 'only' ? (
          <span className="layer-badge">{t('layers.printOnly')}</span>
        ) : null}
        {menu ? <span className="layer-badge">{t('layers.imported')}</span> : null}
        {locked ? (
          <span className="layer-lock" title={t('layers.locked')}>
            <LockClosed16Regular aria-hidden="true" />
          </span>
        ) : null}
      </span>
      {menu ? (
        <DropdownMenu
          align="end"
          trigger={
            <IconButton
              label={t('layers.layerMenu', { name })}
              icon={<MoreHorizontal20Regular />}
              tooltip={false}
            />
          }
          entries={menu}
        />
      ) : null}
      {notes.length ? (
        <span id={descId} className="layer-desc">
          {notes.join(' ')}
        </span>
      ) : null}
    </li>
  );
}
