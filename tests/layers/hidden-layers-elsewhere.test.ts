import { PdfAnnotationSubtype as S, type PdfAnnotationObject } from '@embedpdf/models';
import { describe, expect, it } from 'vitest';
import {
  commentsOf,
  layoutComments,
  NO_LAYER,
  onLayers,
  type LayerInfo,
} from '../../src/features/annotate/comments/commentsModel';
import { buildCrsRows, type RowOptions } from '../../src/features/crs/crsModel';

// M15-07 (D-81, plan M15 §7): the Comments pane lists every comment, dims those
// on hidden layers and filters by layer (a layer takes in its sub-layers); the
// CRS leaves hidden layers' comments out only with "Only visible layers".

const rect = { origin: { x: 10, y: 20 }, size: { width: 30, height: 40 } };
const a = (id: string) =>
  ({ id, type: S.SQUARE, pageIndex: 0, rect, author: 'Ana' }) as PdfAnnotationObject;

// A review: two on Markups, one on its sub-layer Electrical (hidden), one on no layer.
const doc = [a('m1'), a('m2'), a('e1'), a('free')];
const chain: Record<string, string[]> = {
  m1: ['markups'],
  m2: ['markups'],
  e1: ['electrical', 'markups'],
};
const info: LayerInfo = {
  layers: (id) => chain[id] ?? [],
  hidden: (id) => chain[id]?.[0] === 'electrical',
};

const opts: RowOptions = {
  typeLabel: () => 'x',
  statusLabel: () => '',
  date: (x) => x.toISOString(),
  discipline: () => '',
  noAuthor: 'Anonymous',
  layers: info,
};

describe('hidden layers in the Comments pane (M15-07)', () => {
  const comments = onLayers(commentsOf(doc), info);

  it('lists every comment and marks the hidden ones', () => {
    expect(layoutComments(comments, {}, 'page').shown).toBe(4);
    expect(comments.filter((c) => c.hidden).map((c) => c.id)).toEqual(['e1']);
  });

  it('the Layer filter: a layer takes in its sub-layers; Not on a layer', () => {
    const ids = (layers: string[]) =>
      layoutComments(comments, { layers }, 'page')
        .order.map((c) => c.id)
        .sort();
    expect(ids(['markups'])).toEqual(['e1', 'm1', 'm2']);
    expect(ids(['electrical'])).toEqual(['e1']);
    expect(ids([NO_LAYER])).toEqual(['free']);
  });
});

describe('Only visible layers in the CRS (M15-07)', () => {
  it('off by default: every comment; on: the hidden layer left out', () => {
    expect(buildCrsRows(doc, opts)).toHaveLength(4);
    const ids = buildCrsRows(doc, { ...opts, visibleOnly: true }).map((r) => r.id);
    expect(ids.sort()).toEqual(['free', 'm1', 'm2']);
  });

  it('the Comments pane Layer filter applies to "Only what the pane shows"', () => {
    const ids = buildCrsRows(doc, { ...opts, filter: { layers: ['electrical'] } }).map((r) => r.id);
    expect(ids).toEqual(['e1']);
  });
});
