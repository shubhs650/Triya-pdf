// Markup layers (M15-05, D-81, ADR-036 Amendment 1): the person's own layers
// for comments and measurements, kept as real PDF layers (optional content
// groups) under one "Markups" heading in /D /Order, apart from the drawing's
// layers. This is the tree the Layers pane edits and the Render worker writes
// at the next Ctrl+S: each pane command makes a new tree (one undo step), and
// which layer each markup is on (by /NM) is kept beside it.
//
// Pure: no PDF work, no storage, no EmbedPDF.
import { MARKUP_HEADING, type Layer } from './ocg';

export type PrintUsage = 'never' | 'only';

export interface MarkupLayer {
  /** Stable in this session: `g<num>` once the group has an object number, `new<n>` before. */
  key: string;
  /** The group's object number (a file's group, or one reserved by the Render worker). */
  num?: number;
  /** A sub-layer's membership dictionary (/OCMD /AllOn of its parents and itself, S35). */
  ocmd?: number;
  name: string;
  /** Shown in the file's default configuration (/D). */
  on: boolean;
  /** Listed in /D /Locked: its markups can't be selected or changed, its switch can't change. */
  locked: boolean;
  /** Never printed, or printed only (not shown on screen); absent: shown and printed. */
  print?: PrintUsage;
  /** The layer it is nested under (its key). */
  parent?: string;
}

export interface MarkupLayerTree {
  /** In panel order: a layer, then its sub-layers (depth first), then its next sibling. */
  layers: readonly MarkupLayer[];
  /** Object numbers of the file's groups that were deleted (left out of /OCGs and /Order). */
  removed: readonly number[];
}

/** Which layer each markup is on, by /NM; null: on no layer ("Not on a layer"). */
export type Assignments = Readonly<Record<string, string | null>>;

export const EMPTY_TREE: MarkupLayerTree = { layers: [], removed: [] };

/** The automatic layers (D-81): new comments go on "Markups", new measurements on "Measurements". */
export const AUTO_MARKUPS = 'Markups';
export const AUTO_MEASUREMENTS = 'Measurements';

/** Longest layer name kept (a longer one is cut). */
export const MAX_NAME = 120;

export const keyOfNum = (num: number): string => `g${String(num)}`;

/** A layer name as typed, made safe: one line, trimmed, at most MAX_NAME characters. */
export function cleanName(name: string): string {
  // eslint-disable-next-line no-control-regex -- control characters are what this removes
  const controls = /[\u0000-\u001f\u007f]+/g;
  return name.replace(controls, ' ').trim().slice(0, MAX_NAME).trim();
}

export function layerOf(
  tree: MarkupLayerTree,
  key: string | null | undefined,
): MarkupLayer | undefined {
  return key ? tree.layers.find((l) => l.key === key) : undefined;
}

export const childrenOf = (tree: MarkupLayerTree, key: string | undefined): MarkupLayer[] =>
  tree.layers.filter((l) => l.parent === key);

/** The layer's sub-layers at every depth (not the layer itself). */
export function descendantsOf(tree: MarkupLayerTree, key: string): MarkupLayer[] {
  const out: MarkupLayer[] = [];
  const walk = (k: string): void => {
    for (const c of childrenOf(tree, k)) {
      out.push(c);
      walk(c.key);
    }
  };
  walk(key);
  return out;
}

/** The layer and its parents, nearest first. */
export function ancestry(tree: MarkupLayerTree, key: string): MarkupLayer[] {
  const out: MarkupLayer[] = [];
  let l = layerOf(tree, key);
  while (l && out.length < 64) {
    out.push(l);
    l = layerOf(tree, l.parent);
  }
  return out;
}

export const depthOf = (tree: MarkupLayerTree, key: string): number =>
  Math.max(0, ancestry(tree, key).length - 1);

/** Layers grouped by parent (undefined: the top level), each list in panel order. */
function byParentOf(
  layers: readonly MarkupLayer[],
  keys: ReadonlySet<string> = new Set(layers.map((l) => l.key)),
): Map<string | undefined, MarkupLayer[]> {
  const out = new Map<string | undefined, MarkupLayer[]>();
  for (const l of layers) {
    // A parent that is not in the tree leaves its child at the top.
    const known = l.parent !== undefined && keys.has(l.parent);
    const p = known ? l.parent : undefined;
    const list = out.get(p) ?? [];
    list.push(known || l.parent === undefined ? l : withoutParent(l));
    out.set(p, list);
  }
  return out;
}

/** The panel order from a parent → children map (a layer, its sub-layers, its next sibling). */
function walkTree(
  byParent: ReadonlyMap<string | undefined, readonly MarkupLayer[]>,
): MarkupLayer[] {
  const out: MarkupLayer[] = [];
  const seen = new Set<string>();
  const walk = (p: string | undefined): void => {
    for (const l of byParent.get(p) ?? []) {
      if (seen.has(l.key)) continue;
      seen.add(l.key);
      out.push(l);
      walk(l.key);
    }
  };
  walk(undefined);
  return out;
}

const ordered = (layers: readonly MarkupLayer[]): MarkupLayer[] => walkTree(byParentOf(layers));

/** `l` without one of its optional keys. */
function without(l: MarkupLayer, key: 'parent' | 'print' | 'ocmd'): MarkupLayer {
  return Object.fromEntries(Object.entries(l).filter(([k]) => k !== key)) as unknown as MarkupLayer;
}

const withoutParent = (l: MarkupLayer): MarkupLayer => without(l, 'parent');

/** A name no layer has yet: `base`, else "base 2", "base 3", … */
export function uniqueName(tree: MarkupLayerTree, base: string): string {
  const taken = new Set(tree.layers.map((l) => l.name.toLocaleLowerCase()));
  if (!taken.has(base.toLocaleLowerCase())) return base;
  for (let i = 2; ; i++) {
    const name = `${base} ${String(i)}`;
    if (!taken.has(name.toLocaleLowerCase())) return name;
  }
}

/** A new key for a layer with no object number yet. */
export function newKey(tree: MarkupLayerTree): string {
  const taken = new Set(tree.layers.map((l) => l.key));
  for (let i = 1; ; i++) {
    const k = `new${String(i)}`;
    if (!taken.has(k)) return k;
  }
}

/**
 * Adds a layer: at the end of the top level, or as the last sub-layer of
 * `parent`. A new layer is shown, unlocked and printed.
 */
export function addLayer(
  tree: MarkupLayerTree,
  name: string,
  opts: { parent?: string; key?: string } = {},
): { tree: MarkupLayerTree; key: string } {
  const key = opts.key ?? newKey(tree);
  const parent = opts.parent && layerOf(tree, opts.parent) ? opts.parent : undefined;
  const layer: MarkupLayer = {
    key,
    name: cleanName(name) || name,
    on: true,
    locked: false,
    ...(parent ? { parent } : {}),
  };
  return { tree: { ...tree, layers: ordered([...tree.layers, layer]) }, key };
}

function update(
  tree: MarkupLayerTree,
  key: string,
  fn: (l: MarkupLayer) => MarkupLayer,
): MarkupLayerTree {
  return { ...tree, layers: tree.layers.map((l) => (l.key === key ? fn(l) : l)) };
}

export function renameLayer(tree: MarkupLayerTree, key: string, name: string): MarkupLayerTree {
  const clean = cleanName(name);
  if (!clean) return tree;
  return update(tree, key, (l) => ({ ...l, name: clean }));
}

export function setLocked(tree: MarkupLayerTree, key: string, locked: boolean): MarkupLayerTree {
  return update(tree, key, (l) => ({ ...l, locked }));
}

export function setPrint(
  tree: MarkupLayerTree,
  key: string,
  print: PrintUsage | undefined,
): MarkupLayerTree {
  return update(tree, key, (l) => (print ? { ...l, print } : without(l, 'print')));
}

/** The file's default for a layer (Save as file's default writes it; new layers are on). */
export function setDefaultOn(tree: MarkupLayerTree, key: string, on: boolean): MarkupLayerTree {
  return update(tree, key, (l) => ({ ...l, on }));
}

/** Removes a layer and its sub-layers; the file's groups among them are listed as removed. */
export function removeLayer(tree: MarkupLayerTree, key: string): MarkupLayerTree {
  const gone = new Set([key, ...descendantsOf(tree, key).map((l) => l.key)]);
  const nums = tree.layers.flatMap((l) => (gone.has(l.key) && l.num !== undefined ? [l.num] : []));
  return {
    layers: tree.layers.filter((l) => !gone.has(l.key)),
    removed: [...new Set([...tree.removed, ...nums])],
  };
}

/** The keys a removal takes away (the layer and its sub-layers). */
export const removedKeys = (tree: MarkupLayerTree, key: string): string[] => [
  key,
  ...descendantsOf(tree, key).map((l) => l.key),
];

/** Moves a layer (with its sub-layers) one place up or down among its siblings. */
export function moveLayer(tree: MarkupLayerTree, key: string, dir: 'up' | 'down'): MarkupLayerTree {
  const l = layerOf(tree, key);
  if (!l) return tree;
  const sibs = childrenOf(tree, l.parent);
  const i = sibs.findIndex((s) => s.key === key);
  const j = dir === 'up' ? i - 1 : i + 1;
  if (i < 0 || j < 0 || j >= sibs.length) return tree;
  return placeAmongSiblings(tree, key, l.parent, j);
}

/**
 * Puts a layer (with its sub-layers) under `parent` (undefined: the top
 * level) at sibling position `index`. A layer can't go under itself or one of
 * its own sub-layers.
 */
export function placeAmongSiblings(
  tree: MarkupLayerTree,
  key: string,
  parent: string | undefined,
  index: number,
): MarkupLayerTree {
  const l = layerOf(tree, key);
  if (!l) return tree;
  if (parent !== undefined) {
    if (parent === key || descendantsOf(tree, key).some((d) => d.key === parent)) return tree;
    if (!layerOf(tree, parent)) return tree;
  }
  const moved: MarkupLayer = parent ? { ...l, parent } : withoutParent(l);
  const byParent = byParentOf(
    tree.layers.filter((x) => x.key !== key),
    new Set(tree.layers.map((x) => x.key)),
  );
  const sibs = [...(byParent.get(parent) ?? [])];
  sibs.splice(Math.max(0, Math.min(index, sibs.length)), 0, moved);
  byParent.set(parent, sibs);
  return { ...tree, layers: walkTree(byParent) };
}

/** Makes a layer the last sub-layer of the sibling above it. */
export function indentLayer(tree: MarkupLayerTree, key: string): MarkupLayerTree {
  const l = layerOf(tree, key);
  if (!l) return tree;
  const sibs = childrenOf(tree, l.parent);
  const i = sibs.findIndex((s) => s.key === key);
  const above = sibs[i - 1];
  if (!above) return tree;
  return placeAmongSiblings(tree, key, above.key, childrenOf(tree, above.key).length);
}

/** Makes a sub-layer the next sibling of its parent. */
export function outdentLayer(tree: MarkupLayerTree, key: string): MarkupLayerTree {
  const l = layerOf(tree, key);
  const parent = layerOf(tree, l?.parent);
  if (!l || !parent) return tree;
  const sibs = childrenOf(tree, parent.parent);
  const i = sibs.findIndex((s) => s.key === parent.key);
  return placeAmongSiblings(tree, key, parent.parent, i + 1);
}

/**
 * Merges `from` into `into`: its sub-layers move under `into` (after
 * `into`'s own), and `from` goes. Its markups move with the assignments
 * (`reassign`). `into` can't be `from` or one of its sub-layers.
 */
export function mergeLayer(tree: MarkupLayerTree, from: string, into: string): MarkupLayerTree {
  if (from === into || !layerOf(tree, from) || !layerOf(tree, into)) return tree;
  if (descendantsOf(tree, from).some((d) => d.key === into)) return tree;
  let next = tree;
  for (const c of childrenOf(tree, from))
    next = placeAmongSiblings(next, c.key, into, childrenOf(next, into).length);
  const f = layerOf(next, from);
  return {
    layers: next.layers.filter((l) => l.key !== from),
    removed: f?.num !== undefined ? [...new Set([...next.removed, f.num])] : [...next.removed],
  };
}

/** The assignments with every markup on one of `from` moved to `to` (null: no layer). */
export function reassign(
  assign: Assignments,
  from: ReadonlySet<string>,
  to: string | null,
): Record<string, string | null> {
  const out: Record<string, string | null> = { ...assign };
  for (const [nm, k] of Object.entries(assign)) if (k !== null && from.has(k)) out[nm] = to;
  return out;
}

/** Markups on a layer (by /NM), of those listed in `nms` (the document's markups). */
export function markupsOn(
  assign: Assignments,
  keys: ReadonlySet<string>,
  nms: Iterable<string>,
): string[] {
  const out: string[] = [];
  for (const nm of nms) {
    const k = assign[nm];
    if (k != null && keys.has(k)) out.push(nm);
  }
  return out;
}

/** The changes from `a` to `b`: each /NM whose layer differs, with its new layer. */
export function assignmentDelta(a: Assignments, b: Assignments): Record<string, string | null> {
  const out: Record<string, string | null> = {};
  for (const nm of new Set([...Object.keys(a), ...Object.keys(b)])) {
    const x = a[nm] ?? null;
    const y = b[nm] ?? null;
    if (x !== y) out[nm] = y;
  }
  return out;
}

/** A top-level layer with this name (the automatic layers are found by name). */
/** A layer as another file describes it (a JSON v3 import, M15-15): its name and its state. */
export interface LayerSpec {
  name: string;
  on: boolean;
  locked: boolean;
  print?: PrintUsage;
}

/**
 * The layer at `path` (names from the top level down), found by name at each
 * level (case aside) or made with the state the path gives it (M15-15,
 * ADR-036 Amendment 3). A layer found keeps its own state. Null for an empty path.
 */
export function placeByPath(
  tree: MarkupLayerTree,
  path: readonly LayerSpec[],
): { tree: MarkupLayerTree; key: string } | null {
  let parent: string | undefined;
  let out = tree;
  for (const spec of path) {
    const name = cleanName(spec.name);
    if (!name) return null;
    const n = name.toLocaleLowerCase();
    const found = out.layers.find((l) => l.parent === parent && l.name.toLocaleLowerCase() === n);
    if (found) {
      parent = found.key;
      continue;
    }
    const r = addLayer(out, name, parent ? { parent } : {});
    let t = r.tree;
    if (!spec.on) t = setDefaultOn(t, r.key, false);
    if (spec.locked) t = setLocked(t, r.key, true);
    if (spec.print) t = setPrint(t, r.key, spec.print);
    out = t;
    parent = r.key;
  }
  return parent === undefined ? null : { tree: out, key: parent };
}

export function topLayerNamed(tree: MarkupLayerTree, name: string): MarkupLayer | undefined {
  const n = name.toLocaleLowerCase();
  return tree.layers.find((l) => l.parent === undefined && l.name.toLocaleLowerCase() === n);
}

/** A layer is locked when it or a layer it is nested under is locked. */
export const isLockedLayer = (tree: MarkupLayerTree, key: string): boolean =>
  ancestry(tree, key).some((l) => l.locked);

/** The /OC a markup on this layer points to: its membership dictionary, else its group. */
export const ocRefOf = (l: MarkupLayer): number | undefined => l.ocmd ?? l.num;

/**
 * The markup layers as the switch model sees them (model/layerView.ts):
 * object number, file default, nesting, lock and print usage; layers without
 * an object number yet are left out.
 */
export function asLayers(tree: MarkupLayerTree): Layer[] {
  const out: Layer[] = [];
  for (const l of tree.layers) {
    if (l.num === undefined) continue;
    const parent = layerOf(tree, l.parent);
    const depth = depthOf(tree, l.key);
    out.push({
      name: l.name,
      on: l.on,
      id: l.num,
      heading: MARKUP_HEADING,
      ...(depth > 0 ? { depth } : {}),
      ...(parent?.num !== undefined ? { parent: parent.num } : {}),
      ...(isLockedLayer(tree, l.key) ? { locked: true as const } : {}),
      ...(l.print ? { print: l.print } : {}),
    });
  }
  return out;
}

/** The markup layers of a file, as read (layers under the "Markups" heading, ocg.ts). */
export function treeFromFile(layers: readonly Layer[]): MarkupLayerTree {
  const markup = layers.filter((l) => l.heading === MARKUP_HEADING);
  const ids = new Set(markup.map((l) => l.id));
  return {
    layers: ordered(
      markup.map((l) => ({
        key: keyOfNum(l.id),
        num: l.id,
        name: l.name,
        on: l.on,
        locked: l.locked === true,
        ...(l.print ? { print: l.print } : {}),
        ...(l.parent !== undefined && ids.has(l.parent) ? { parent: keyOfNum(l.parent) } : {}),
      })),
    ),
    removed: [],
  };
}

/**
 * A markup's layer from what its /OC names (a group, or the groups of a
 * membership dictionary): the deepest markup layer among them. Null when none
 * is a markup layer.
 */
export function layerForOc(tree: MarkupLayerTree, groups: readonly number[]): string | null {
  let best: MarkupLayer | undefined;
  let bestDepth = -1;
  for (const g of groups) {
    const l = tree.layers.find((x) => x.num === g);
    if (!l) continue;
    const d = depthOf(tree, l.key);
    if (d > bestDepth) {
      best = l;
      bestDepth = d;
    }
  }
  return best?.key ?? null;
}

/** The tree with object numbers filled in (from the Render worker's reservation). */
export function withNumbers(
  tree: MarkupLayerTree,
  nums: Readonly<Record<string, { num: number; ocmd?: number }>>,
): MarkupLayerTree {
  return {
    ...tree,
    layers: tree.layers.map((l) => {
      const n = nums[l.key];
      if (!n) return l;
      const rest = without(l, 'ocmd');
      return { ...rest, num: n.num, ...(n.ocmd !== undefined ? { ocmd: n.ocmd } : {}) };
    }),
  };
}

/** Same tree (what a pane command compares to decide whether anything changed). */
export function sameTree(a: MarkupLayerTree, b: MarkupLayerTree): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}
