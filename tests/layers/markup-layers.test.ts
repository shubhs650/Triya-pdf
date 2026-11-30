// M15-05 (D-81): the markup layer tree the Layers pane edits — add, rename,
// delete with sub-layers, move, nest, merge, and the markups that follow.
import { describe, expect, it } from 'vitest';
import {
  EMPTY_TREE,
  addLayer,
  asLayers,
  assignmentDelta,
  cleanName,
  depthOf,
  indentLayer,
  isLockedLayer,
  layerForOc,
  markupsOn,
  mergeLayer,
  moveLayer,
  outdentLayer,
  placeAmongSiblings,
  reassign,
  removeLayer,
  removedKeys,
  renameLayer,
  setLocked,
  setPrint,
  topLayerNamed,
  treeFromFile,
  uniqueName,
  withNumbers,
  type MarkupLayerTree,
} from '../../src/model/markupLayers';
import { MARKUP_HEADING, type Layer } from '../../src/model/ocg';

const names = (t: MarkupLayerTree) =>
  t.layers.map((l) => `${'  '.repeat(depthOf(t, l.key))}${l.name}`);

/** Markups, Measurements, Site walk (with Client review under it). */
function sample(): MarkupLayerTree {
  let t = EMPTY_TREE;
  t = addLayer(t, 'Markups', { key: 'a' }).tree;
  t = addLayer(t, 'Measurements', { key: 'b' }).tree;
  t = addLayer(t, 'Site walk', { key: 'c' }).tree;
  t = addLayer(t, 'Client review', { key: 'd', parent: 'c' }).tree;
  return t;
}

describe('the markup layer tree', () => {
  it('adds layers at the top level and as sub-layers, shown and unlocked', () => {
    const t = sample();
    expect(names(t)).toEqual(['Markups', 'Measurements', 'Site walk', '  Client review']);
    expect(t.layers.every((l) => l.on && !l.locked)).toBe(true);
    // A sub-layer of an earlier layer sits right under it, not at the end.
    const u = addLayer(t, 'Snags', { key: 'e', parent: 'a' }).tree;
    expect(names(u)).toEqual([
      'Markups',
      '  Snags',
      'Measurements',
      'Site walk',
      '  Client review',
    ]);
  });

  it('gives new layers unique names and keys', () => {
    const t = sample();
    expect(uniqueName(t, 'Layer')).toBe('Layer');
    expect(uniqueName(t, 'markups')).toBe('markups 2');
    const u = addLayer(t, 'Layer').tree;
    expect(new Set(u.layers.map((l) => l.key)).size).toBe(5);
  });

  it('cleans names: one line, trimmed, never empty after a rename', () => {
    expect(cleanName('  Walk\nround \t ')).toBe('Walk round');
    const t = renameLayer(sample(), 'a', '   ');
    expect(t.layers[0]?.name).toBe('Markups');
    expect(renameLayer(sample(), 'a', 'Redlines').layers[0]?.name).toBe('Redlines');
  });

  it('deletes a layer with its sub-layers and lists the file groups removed', () => {
    const t = withNumbers(sample(), { c: { num: 30 }, d: { num: 31, ocmd: 32 } });
    expect(removedKeys(t, 'c')).toEqual(['c', 'd']);
    const u = removeLayer(t, 'c');
    expect(names(u)).toEqual(['Markups', 'Measurements']);
    expect(u.removed).toEqual([30, 31]);
  });

  it('moves a layer with its sub-layers among its siblings', () => {
    const t = sample();
    expect(names(moveLayer(t, 'c', 'up'))).toEqual([
      'Markups',
      'Site walk',
      '  Client review',
      'Measurements',
    ]);
    expect(moveLayer(t, 'a', 'up')).toBe(t);
    expect(moveLayer(t, 'd', 'down')).toBe(t);
    expect(names(placeAmongSiblings(t, 'c', undefined, 0))).toEqual([
      'Site walk',
      '  Client review',
      'Markups',
      'Measurements',
    ]);
  });

  it('nests and un-nests, and never puts a layer under itself', () => {
    const t = sample();
    const u = indentLayer(t, 'b');
    expect(names(u)).toEqual(['Markups', '  Measurements', 'Site walk', '  Client review']);
    expect(indentLayer(t, 'a')).toBe(t);
    expect(names(outdentLayer(u, 'b'))).toEqual(names(t));
    expect(names(outdentLayer(t, 'd'))).toEqual([
      'Markups',
      'Measurements',
      'Site walk',
      'Client review',
    ]);
    expect(placeAmongSiblings(t, 'c', 'd', 0)).toBe(t);
    expect(placeAmongSiblings(t, 'c', 'c', 0)).toBe(t);
  });

  it('merges a layer into another: its sub-layers move, it goes', () => {
    const t = withNumbers(sample(), { c: { num: 30 } });
    const u = mergeLayer(t, 'c', 'a');
    expect(names(u)).toEqual(['Markups', '  Client review', 'Measurements']);
    expect(u.removed).toEqual([30]);
    expect(mergeLayer(t, 'c', 'd')).toBe(t);
    expect(mergeLayer(t, 'a', 'a')).toBe(t);
  });

  it('moves markups between layers and lists the changes', () => {
    const assign = { m1: 'a', m2: 'c', m3: 'd', m4: null };
    const next = reassign(assign, new Set(['c', 'd']), 'a');
    expect(next).toEqual({ m1: 'a', m2: 'a', m3: 'a', m4: null });
    expect(assignmentDelta(assign, next)).toEqual({ m2: 'a', m3: 'a' });
    expect(markupsOn(assign, new Set(['c']), ['m1', 'm2', 'm3', 'gone'])).toEqual(['m2']);
    expect(reassign(assign, new Set(['a']), null).m1).toBeNull();
  });

  it('locks, print usage, and a parent lock on its sub-layers', () => {
    let t = setLocked(sample(), 'c', true);
    expect(isLockedLayer(t, 'd')).toBe(true);
    expect(isLockedLayer(t, 'a')).toBe(false);
    t = setPrint(t, 'a', 'never');
    expect(t.layers[0]?.print).toBe('never');
    expect(setPrint(t, 'a', undefined).layers[0]).not.toHaveProperty('print');
  });

  it('finds the automatic layers by name at the top level only', () => {
    const t = addLayer(sample(), 'Measurements', { key: 'x', parent: 'c' }).tree;
    expect(topLayerNamed(t, 'measurements')?.key).toBe('b');
    expect(topLayerNamed(t, 'Redlines')).toBeUndefined();
  });
});

describe('markup layers in the file', () => {
  const file: Layer[] = [
    { name: 'Grid', on: true, id: 9 },
    { name: 'Markups', on: true, id: 40, heading: MARKUP_HEADING },
    { name: 'Site walk', on: false, id: 41, heading: MARKUP_HEADING },
    {
      name: 'Client review',
      on: true,
      id: 42,
      heading: MARKUP_HEADING,
      depth: 1,
      parent: 41,
      locked: true,
      print: 'never',
    },
  ];

  it('reads the tree under the Markups heading, leaving the drawing layers out', () => {
    const t = treeFromFile(file);
    expect(names(t)).toEqual(['Markups', 'Site walk', '  Client review']);
    expect(t.layers[1]).toMatchObject({ key: 'g41', num: 41, on: false });
    expect(t.layers[2]).toMatchObject({ parent: 'g41', locked: true, print: 'never' });
  });

  it('gives the switch model the same layers back', () => {
    const t = treeFromFile(file);
    expect(asLayers(t)).toEqual(file.slice(1));
    // A layer still without an object number has no switch yet.
    expect(asLayers(addLayer(t, 'New').tree)).toHaveLength(3);
  });

  it('puts a markup on the deepest markup layer its /OC names', () => {
    const t = treeFromFile(file);
    expect(layerForOc(t, [41, 42])).toBe('g42');
    expect(layerForOc(t, [40])).toBe('g40');
    expect(layerForOc(t, [9])).toBeNull();
  });
});
