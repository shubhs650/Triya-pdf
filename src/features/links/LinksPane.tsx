import { useSheetNames } from '../sheets/sheetStore';
import { Delete20Regular } from '@fluentui/react-icons/svg/delete';
import { CheckmarkCircle20Regular } from '@fluentui/react-icons/svg/checkmark-circle';
import { Edit20Regular } from '@fluentui/react-icons/svg/edit';
import { LinkAdd20Regular } from '@fluentui/react-icons/svg/link-add';
import { ArrowRight20Regular } from '@fluentui/react-icons/svg/arrow-right';
import { useEffect, useId, useMemo, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { metaCan } from '../../app/store/capabilities';
import { useDocuments } from '../../app/store/documentStore';
import { format } from '../../i18n';
import { linkInfo, type LinkProblem } from '../../model/links/linkInfo';
import type { TriyaLink } from '../../model/links/linkTypes';
import { Button } from '../../ui/components';
import { objectsOf, useAnnotationMap } from '../annotate/comments/commentsStore';
import { useSelectedAnnotations } from '../annotate/selection';
import { openAutoLink } from './autoLink';
import { problemText, targetText } from './describe';
import { cancelCheck, checkLinks, deleteLink, editLink, showLink } from './linkActions';
import {
  linksOf,
  setLinksScope,
  setOnlyProblems,
  useLinksPane,
  type CheckState,
  type LinksScope,
} from './linksStore';

const SCOPES: readonly LinksScope[] = ['page', 'all'];
const n = (v: number): string => format.number(v, 0);

interface Row {
  link: TriyaLink;
  text: string;
  problem: string | null;
}

/**
 * The Links pane (M15-06, D-83, plan M15 §6): the document's links on This
 * page or All pages, where each one goes and its page; Go to, Edit… and
 * Delete for the active link; Check links names the links that go nowhere,
 * and Auto-link… turns the addresses in the text into links. The list is one
 * tab stop (arrows move, Enter goes to the link, Delete removes it; rule 12).
 */
export function LinksPane() {
  const { t } = useTranslation();
  const docId = useDocuments((s) => s.activeId);
  const page = useDocuments((s) => (docId ? (s.docs[docId]?.view.page ?? 0) : 0));
  const pageCount = useDocuments((s) => (docId ? (s.docs[docId]?.meta.pageCount ?? 1) : 1));
  const canEdit = useDocuments((s) => metaCan(docId ? s.docs[docId]?.meta : undefined, 'annotate'));
  const byUid = useAnnotationMap(docId);
  // Pages named with their sheet numbers (M15-10).
  const names = useSheetNames(docId);
  const scope = useLinksPane((s) => s.scope);
  const check = useLinksPane((s) => (docId ? s.checks[docId] : undefined));
  const onlyProblems = useLinksPane((s) => s.onlyProblems);
  const ids = useId();

  const all = useMemo(() => (byUid ? linksOf(objectsOf(byUid)) : null), [byUid]);
  const rows = useMemo((): Row[] => {
    if (!all) return [];
    const found = new Map<string, { problem: LinkProblem; name?: string }>();
    if (check?.state === 'done') for (const p of check.result.problems) found.set(p.id, p);
    return all
      .filter((l) => scope === 'all' || l.pageIndex === page)
      .map((link) => {
        const info = linkInfo(link, pageCount);
        const p = found.get(link.id);
        return {
          link,
          text: targetText(info, names),
          problem: p
            ? problemText(p.problem, { page: info.page, name: p.name ?? info.name })
            : null,
        };
      })
      .filter((r) => !onlyProblems || r.problem !== null);
  }, [all, check, scope, page, pageCount, onlyProblems, names]);

  if (!docId) return <p className="pane-empty">{t('links.pane.noDocument')}</p>;
  return (
    <div className="links-pane" data-testid="links-pane">
      <div className="lpane-actions" role="group" aria-label={t('links.pane.actions')}>
        <Button
          size="small"
          icon={<CheckmarkCircle20Regular />}
          label={t('links.pane.check')}
          disabled={!all || all.length === 0 || check?.state === 'running'}
          onClick={() => {
            void checkLinks(docId);
          }}
        />
        <Button
          size="small"
          icon={<LinkAdd20Regular />}
          label={t('links.pane.autoLink')}
          disabled={!canEdit}
          onClick={() => {
            void openAutoLink(docId);
          }}
        />
      </div>
      <fieldset className="lpane-scope">
        <legend className="ui-visually-hidden">{t('links.pane.scope')}</legend>
        {SCOPES.map((v) => (
          <label key={v} className="lpane-scope-option">
            <input
              type="radio"
              name={`${ids}-scope`}
              checked={scope === v}
              onChange={() => {
                setLinksScope(v);
              }}
            />
            {v === 'page' ? t('links.pane.thisPage') : t('links.pane.allPages')}
          </label>
        ))}
      </fieldset>
      <CheckSummary docId={docId} check={check} onlyProblems={onlyProblems} />
      {all === null ? (
        <p className="pane-empty" role="status">
          {t('links.pane.loading')}
        </p>
      ) : rows.length === 0 ? (
        <p className="pane-empty" data-pane-focus tabIndex={-1}>
          {all.length === 0
            ? t('links.pane.none')
            : onlyProblems
              ? t('links.pane.noProblems')
              : t('links.pane.noneOnPage')}
        </p>
      ) : (
        <LinkList docId={docId} rows={rows} showPage={scope === 'all'} canEdit={canEdit} />
      )}
      <p className="links-count" role="status">
        {rows.length > 0 ? t('links.pane.count', { count: rows.length, n: n(rows.length) }) : ''}
      </p>
    </div>
  );
}

/** Check links: progress with Cancel, then what it found. */
function CheckSummary({
  docId,
  check,
  onlyProblems,
}: {
  docId: string;
  check: CheckState | undefined;
  onlyProblems: boolean;
}) {
  const { t } = useTranslation();
  if (!check) return null;
  if (check.state === 'running')
    return (
      <div className="lpane-check" data-testid="links-check">
        <p role="status">
          {check.total > 0
            ? t('links.check.running', { done: n(check.done), total: n(check.total) })
            : t('links.check.starting')}
        </p>
        <Button
          size="small"
          label={t('links.cancel')}
          onClick={() => {
            cancelCheck(docId);
          }}
        />
      </div>
    );
  if (check.state === 'failed')
    return (
      <div className="lpane-check" data-testid="links-check">
        <p role="alert">{t('links.check.failed')}</p>
      </div>
    );
  const { links, problems, outside } = check.result;
  return (
    <div
      className={problems.length > 0 ? 'lpane-check has-problems' : 'lpane-check'}
      data-testid="links-check"
    >
      <p role="status">
        {problems.length > 0
          ? t('links.check.problems', {
              count: problems.length,
              n: n(problems.length),
              links: n(links),
            })
          : t('links.check.ok', { count: links, n: n(links) })}
      </p>
      {outside > 0 ? (
        <p className="lpane-check-note">
          {t('links.check.outside', { count: outside, n: n(outside) })}
        </p>
      ) : null}
      {problems.length > 0 ? (
        <label className="lpane-only">
          <input
            type="checkbox"
            checked={onlyProblems}
            onChange={(e) => {
              setOnlyProblems(e.currentTarget.checked);
            }}
          />
          {t('links.check.onlyProblems')}
        </label>
      ) : null}
    </div>
  );
}

function LinkList({
  docId,
  rows,
  showPage,
  canEdit,
}: {
  docId: string;
  rows: readonly Row[];
  showPage: boolean;
  canEdit: boolean;
}) {
  const { t } = useTranslation();
  const listId = useId();
  const selected = useSelectedAnnotations(docId);
  const selectedIds = useMemo(() => new Set(selected.map((a) => a.id)), [selected]);
  const [activeId, setActiveId] = useState<string | null>(null);
  // The active row: the one moved to, else the first selected, else the first.
  const moved = rows.findIndex((r) => r.link.id === activeId);
  const active = Math.max(
    0,
    moved >= 0 ? moved : rows.findIndex((r) => selectedIds.has(r.link.id)),
  );
  const activeRow = rows[active];
  const optionId = (r: Row): string => `${listId}-${r.link.id}`;
  const editable = canEdit && !!activeRow && !activeRow.link.flags?.includes('locked');

  // A link selected on the page scrolls into view here.
  const firstSelected = rows.find((r) => selectedIds.has(r.link.id))?.link.id ?? null;
  useEffect(() => {
    if (!firstSelected) return;
    document.getElementById(`${listId}-${firstSelected}`)?.scrollIntoView({ block: 'nearest' });
  }, [firstSelected, listId]);

  const moveTo = (i: number): void => {
    const r = rows[Math.min(Math.max(0, i), rows.length - 1)];
    if (!r) return;
    setActiveId(r.link.id);
    document.getElementById(optionId(r))?.scrollIntoView({ block: 'nearest' });
  };
  const remove = (): void => {
    if (!activeRow || !editable) return;
    // The next row becomes active, so Delete can be pressed again.
    const next = rows[active + 1] ?? rows[active - 1];
    setActiveId(next ? next.link.id : null);
    deleteLink(docId, activeRow.link);
  };
  const onKeyDown = (e: KeyboardEvent): void => {
    if (e.ctrlKey || e.metaKey || e.altKey) return;
    const keys: Record<string, () => void> = {
      ArrowDown: () => {
        moveTo(active + 1);
      },
      ArrowUp: () => {
        moveTo(active - 1);
      },
      Home: () => {
        moveTo(0);
      },
      End: () => {
        moveTo(rows.length - 1);
      },
      Enter: () => {
        if (activeRow) showLink(docId, activeRow.link);
      },
      ' ': () => {
        if (activeRow) showLink(docId, activeRow.link);
      },
      Delete: remove,
    };
    const action = keys[e.key];
    if (!action) return;
    e.preventDefault();
    e.stopPropagation();
    action();
  };

  return (
    <>
      <div
        className="lpane-list"
        role="listbox"
        tabIndex={0}
        aria-label={t('links.pane.list')}
        aria-describedby={`${listId}-hint`}
        {...(activeRow ? { 'aria-activedescendant': optionId(activeRow) } : {})}
        data-testid="links-list"
        data-pane-focus
        onKeyDown={onKeyDown}
        onClick={(ev) => {
          const id = (ev.target as HTMLElement).closest<HTMLElement>('[data-link-id]')?.dataset[
            'linkId'
          ];
          const r = rows.find((x) => x.link.id === id);
          if (!r) return;
          setActiveId(r.link.id);
          showLink(docId, r.link);
        }}
      >
        {rows.map((r) => (
          <div
            key={r.link.id}
            id={optionId(r)}
            role="option"
            aria-selected={selectedIds.has(r.link.id)}
            className={`lpane-row${selectedIds.has(r.link.id) ? ' is-selected' : ''}${r === activeRow ? ' is-active' : ''}${r.problem ? ' has-problem' : ''}`}
            data-testid="links-row"
            data-link-id={r.link.id}
          >
            <span className="lpane-row-target">{r.text}</span>
            {showPage ? (
              <span className="lpane-row-meta">
                {t('links.pane.onPage', { page: n(r.link.pageIndex + 1) })}
              </span>
            ) : null}
            {r.problem ? (
              <span className="lpane-flag" data-testid="links-problem">
                {r.problem}
              </span>
            ) : null}
          </div>
        ))}
        <span id={`${listId}-hint`} hidden>
          {t('links.pane.listHint')}
        </span>
      </div>
      <div className="lpane-row-actions" role="group" aria-label={t('links.pane.rowActions')}>
        <Button
          size="small"
          icon={<ArrowRight20Regular />}
          label={t('links.pane.goTo')}
          disabled={!activeRow}
          onClick={() => {
            if (activeRow) showLink(docId, activeRow.link);
          }}
        />
        <Button
          size="small"
          icon={<Edit20Regular />}
          label={t('links.pane.edit')}
          disabled={!editable}
          onClick={() => {
            if (activeRow) editLink(docId, activeRow.link);
          }}
        />
        <Button
          size="small"
          icon={<Delete20Regular />}
          label={t('links.pane.delete')}
          disabled={!editable}
          onClick={remove}
        />
      </div>
    </>
  );
}
