// Comment Review Sheet rows (M3-19, D-15, §7.5; M3-Q1: shared with M4's
// annotation export). One row per comment, in the Comments pane's numbering
// (M3-Q5), with its replies flattened in thread order and its review status
// (M3-Q3). Pure: labels, dates and disciplines come from the caller.
import type { PdfAnnotationObject, PdfAnnotationState } from '@embedpdf/models';
import {
  commentsOf,
  matches,
  onLayers,
  type CommentFilter,
  type LayerInfo,
} from '../annotate/comments/commentsModel';
import { buildThread, childrenOf } from '../annotate/comments/thread';

/** The §7.5 columns, in order. */
export const CRS_COLUMNS = [
  'number',
  'page',
  'type',
  'reviewer',
  'discipline',
  'comment',
  'replies',
  'status',
  'snapshot',
  'vendorResponse',
  'finalStatus',
] as const;

/**
 * With a Sheet column after Page (M15-10, D-86): used when the document has
 * sheet names, "P-101 · Ground floor piping plan".
 */
export const CRS_SHEET_COLUMNS = ['number', 'page', 'sheet', ...CRS_COLUMNS.slice(2)] as const;

export type CrsColumn = (typeof CRS_SHEET_COLUMNS)[number];

/** The columns of a CRS: with Sheet when the document has sheet names. */
export const crsColumns = (withSheets: boolean): readonly CrsColumn[] =>
  withSheets ? CRS_SHEET_COLUMNS : CRS_COLUMNS;

export interface CrsHeader {
  title: string;
  docNumber: string;
  revision: string;
  reviewer: string;
  date: string;
  /** The status scheme's name and its codes ("AP Approved, AN …"). */
  scheme: string;
  codes: string;
}

export interface CrsRow {
  id: string;
  number: number;
  /** 1-based. */
  page: number;
  /** The page's sheet number and title ('' without, M15-10). */
  sheet: string;
  type: string;
  reviewer: string;
  discipline: string;
  comment: string;
  replies: string;
  status: string;
  /** The markup's region for its snapshot (page points, top-left origin, 0-based page). */
  region: { page: number; x: number; y: number; width: number; height: number };
}

export interface RowOptions {
  /** Only the comments the Comments pane shows (scope "filtered"). */
  filter?: CommentFilter | null;
  typeLabel(a: PdfAnnotationObject): string;
  statusLabel(s: PdfAnnotationState | null): string;
  date(d: Date): string;
  /** The reviewer's discipline, when known (the profile's, for its own name). */
  discipline(author: string): string;
  /** "Anonymous" / "an unknown author" for comments without /T. */
  noAuthor: string;
  /**
   * Measurements in the rows (M14-08, Q34): the CRS passes its "Include
   * measurements" (off by default); absent (the annotation export): included.
   */
  measurements?: boolean;
  /** Each comment's markup layer (M15-07): the Layer filter and Only visible layers need it. */
  layers?: LayerInfo | null;
  /** "Only visible layers" (M15-07, D-81): comments on hidden layers left out; off by default. */
  visibleOnly?: boolean;
  /** The page's sheet number and title, '' without (0-based page; M15-10). */
  sheet?: (page: number) => string;
}

const oneLine = (s: string): string => s.replace(/\r\n|\r/gu, '\n').trim();

/** The CRS rows of `all` (every annotation of the document). */
export function buildCrsRows(all: readonly PdfAnnotationObject[], o: RowOptions): CrsRow[] {
  const out: CrsRow[] = [];
  for (const batch of crsRowBatches(all, o, Infinity)) out.push(...batch);
  return out;
}

/**
 * The same rows in batches of `size`, so a caller on the main thread can yield
 * between them (M4-08: 10,000 comments must not make one long task, rule 1).
 */
export function* crsRowBatches(
  all: readonly PdfAnnotationObject[],
  o: RowOptions,
  size: number,
): Generator<CrsRow[]> {
  const comments = onLayers(commentsOf(all), o.layers).filter(
    (c) =>
      (!o.filter || matches(c, o.filter)) &&
      (o.measurements !== false || !c.measure) &&
      !(o.visibleOnly && c.hidden),
  );
  const kids = childrenOf(all);
  const row = (c: (typeof comments)[number]): CrsRow => {
    const thread = buildThread(all, c.id, kids);
    const replies = thread.replies
      .map(({ annot, depth }) => {
        const who = (annot.author ?? '') === '' ? o.noAuthor : (annot.author ?? '');
        const when = annot.created ?? annot.modified;
        const head = when ? `${who} (${o.date(when)})` : who;
        return `${'  '.repeat(depth)}${head}: ${oneLine(annot.contents ?? '')}`;
      })
      .join('\n');
    const r = c.annot.rect;
    return {
      id: c.id,
      number: c.number,
      page: c.page + 1,
      sheet: o.sheet?.(c.page) ?? '',
      type: o.typeLabel(c.annot),
      reviewer: c.author || o.noAuthor,
      discipline: c.author ? o.discipline(c.author) : '',
      comment: oneLine(c.contents),
      replies,
      status: c.status ? o.statusLabel(c.status) : '',
      region: {
        page: c.page,
        x: r.origin.x,
        y: r.origin.y,
        width: r.size.width,
        height: r.size.height,
      },
    };
  };
  for (let i = 0; i < comments.length; i += size) yield comments.slice(i, i + size).map(row);
}

/** A row's cells in column order (snapshot and the vendor's columns empty). */
export function rowCells(r: CrsRow, columns: readonly CrsColumn[] = CRS_COLUMNS): string[] {
  const v: Record<CrsColumn, string> = {
    number: String(r.number),
    page: String(r.page),
    sheet: r.sheet,
    type: r.type,
    reviewer: r.reviewer,
    discipline: r.discipline,
    comment: r.comment,
    replies: r.replies,
    status: r.status,
    snapshot: '',
    vendorResponse: '',
    finalStatus: '',
  };
  return columns.map((k) => v[k]);
}
