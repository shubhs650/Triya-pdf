// M15-03 (D-80, ADR-036 Amendment 1): drawing layer switches as a view — the
// state model, and the layer list it works on, read from the layer corpus.
import { inflateSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { LAYER_PASSWORDS, layerFile, layerFileBytes } from '../../e2e/fixtures/layer-corpus/index';
import {
  changedLayers,
  effectiveStates,
  fromStored,
  hiddenCount,
  isFileDefault,
  isMarkupLayer,
  nameTag,
  ownState,
  parseStored,
  rebase,
  sameStored,
  toStored,
  withSwitch,
} from '../../src/model/layerView';
import { readLayers, type Layer } from '../../src/model/ocg';

const inflate = (b: Uint8Array) => Promise.resolve(new Uint8Array(inflateSync(b)));

const L = (id: number, on: boolean, extra: Partial<Layer> = {}): Layer => ({
  name: `L${String(id)}`,
  on,
  id,
  ...extra,
});

// Piping (11) with Hot (12) and Cold (13) under it, Walls (10), a locked Title (20).
const plan: Layer[] = [
  L(10, true),
  L(11, true),
  L(12, true, { depth: 1, parent: 11 }),
  L(13, false, { depth: 1, parent: 11 }),
  L(20, true, { locked: true }),
];

const at = (i: number): Layer => {
  const l = plan[i];
  if (!l) throw new Error(`no layer ${String(i)}`);
  return l;
};

describe('layer switches (state model)', () => {
  it('a switch shows the reader’s state, else the default; locked layers keep theirs', () => {
    expect(ownState(at(0), null)).toBe(true);
    expect(ownState(at(0), { 10: false })).toBe(false);
    expect(ownState(at(4), { 20: false })).toBe(true);
  });

  it('hiding a parent hides its sub-layers; its own switch is kept', () => {
    expect(effectiveStates(plan, { 11: false })).toEqual({
      10: true,
      11: false,
      12: false,
      13: false,
      20: true,
    });
    expect(effectiveStates(plan, { 13: true })).toEqual({
      10: true,
      11: true,
      12: true,
      13: true,
      20: true,
    });
  });

  it('knows what differs from the file’s default and counts hidden layers', () => {
    expect(isFileDefault(plan, null)).toBe(true);
    expect(isFileDefault(plan, { 10: true })).toBe(true);
    expect(changedLayers(plan, { 10: false, 13: true }).map((l) => l.id)).toEqual([10, 13]);
    // Cold is off by default: one hidden; hiding Piping hides Hot and Cold with it.
    expect(hiddenCount(plan, null)).toBe(1);
    expect(hiddenCount(plan, { 11: false })).toBe(3);
  });

  it('sets one switch, dropping it when back at the default; a locked one is ignored', () => {
    expect(withSwitch(plan, null, 10, false)).toEqual({ 10: false });
    expect(withSwitch(plan, { 10: false }, 10, true)).toEqual({});
    expect(withSwitch(plan, null, 20, false)).toEqual({});
    expect(withSwitch(plan, null, 99, false)).toEqual({});
  });

  it('rebases the view on a new default (after Save as file’s default)', () => {
    const now: Layer[] = plan.map((l) => (l.id === 10 ? { ...l, on: false } : l));
    expect(rebase(now, { 10: false, 13: true })).toEqual({ 13: true });
  });

  it('keeps only changed switches, with names, and restores them while they still match', () => {
    const stored = toStored(plan, { 10: false, 13: true });
    expect(stored).toEqual([
      { id: 10, tag: nameTag('L10'), on: false },
      { id: 13, tag: nameTag('L13'), on: true },
    ]);
    // No layer name is kept, only a short code of it.
    expect(JSON.stringify(stored)).not.toContain('L10');
    expect(fromStored(plan, stored)).toEqual({ 10: false, 13: true });
    // Renumbered or renamed layers, locked ones and switches equal to the default don't apply.
    const renamed = plan.map((l) => (l.id === 13 ? { ...l, name: 'Other' } : l));
    expect(fromStored(renamed, stored)).toEqual({ 10: false });
    expect(fromStored(plan, [{ id: 20, tag: nameTag('L20'), on: false }])).toBeNull();
    expect(fromStored(plan, [{ id: 10, tag: nameTag('L10'), on: true }])).toBeNull();
    expect(sameStored(stored, [...stored].reverse())).toBe(true);
    expect(sameStored(stored, [])).toBe(false);
  });

  it('reads back only valid stored entries', () => {
    expect(parseStored(null)).toEqual([]);
    expect(
      parseStored([
        { id: 10, tag: '0a1b2c3d', on: false },
        { id: -1, tag: '0a1b2c3d', on: true },
        { id: 3, tag: 'Walls', on: true },
        'junk',
      ]),
    ).toEqual([{ id: 10, tag: '0a1b2c3d', on: false }]);
  });
});

describe('readLayers on the layer corpus', () => {
  it('reads nesting, the locked and never-print layers of the CAD plan', async () => {
    const list = await readLayers(layerFileBytes('01_cad_plan_8_layers.pdf'), inflate);
    const want = layerFile('01_cad_plan_8_layers.pdf').layers;
    expect(list.encrypted).toBe(false);
    expect(list.layers.map((l) => l.id)).toEqual(want.map((l) => l.id));
    const byName = new Map(list.layers.map((l) => [l.name, l]));
    expect(byName.get('Hot water')).toMatchObject({ depth: 1, parent: 11 });
    expect(byName.get('Piping')?.depth).toBeUndefined();
    expect(byName.get('Title block (locked)')?.locked).toBe(true);
    expect(byName.get('Viewport frames (no print)')?.print).toBe('never');
    expect(list.layers.some(isMarkupLayer)).toBe(false);
  });

  it('reads /BaseState /OFF defaults', async () => {
    const list = await readLayers(layerFileBytes('02_layers_off_by_default.pdf'), inflate);
    const want = layerFile('02_layers_off_by_default.pdf').layers;
    expect(list.layers.map((l) => [l.id, l.on])).toEqual(want.map((l) => [l.id, l.on]));
  });

  it('puts the layers under the "Markups" heading in the markup section', async () => {
    const list = await readLayers(layerFileBytes('03_markups_on_layers.pdf'), inflate);
    const markup = list.layers.filter(isMarkupLayer);
    expect(markup.length).toBeGreaterThan(0);
    const want = layerFile('03_markups_on_layers.pdf').layers.filter(
      (l) => (l as { heading?: string }).heading === 'Markups',
    );
    expect(markup.map((l) => l.id)).toEqual(want.map((l) => l.id));
    // The drawing's own layers stay outside the heading.
    expect(list.layers.find((l) => l.name === 'Walls')?.heading).toBeUndefined();
  });

  it('reads an encrypted file with its password, and says so without it', async () => {
    const bytes = layerFileBytes('05_encrypted_layers.pdf');
    expect(await readLayers(bytes, inflate)).toEqual({ encrypted: true, layers: [] });
    const list = await readLayers(bytes, inflate, {
      password: LAYER_PASSWORDS['05_encrypted_layers.pdf']?.user ?? '',
    });
    expect(list.encrypted).toBe(false);
    expect(list.layers.map((l) => l.name)).toContain('Walls');
  });
});
