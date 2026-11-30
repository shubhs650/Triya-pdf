// Drawing layer switches as a view (M15-03, D-80, ADR-036 Amendment 1): what
// the reader has switched, what that shows once nesting is applied, how it
// differs from the file's default, and the record kept on this device next to
// the file's last view (D-53). Pure: no PDF work, no storage.
import { MARKUP_HEADING, type Layer } from './ocg';

/** A layer's switch as the reader set it (object number → shown). */
export type Switches = Readonly<Record<number, boolean>>;

/** Markup layers (under the "Markups" heading, D-81) belong to the Markup layers section. */
export const isMarkupLayer = (l: Layer): boolean => l.heading === MARKUP_HEADING;

/** The switch a layer shows: the reader's, else the file's default; a locked layer keeps its default. */
export function ownState(l: Layer, switches: Switches | null | undefined): boolean {
  if (l.locked) return l.on;
  return switches?.[l.id] ?? l.on;
}

/**
 * What each layer draws in the view: its own switch, and hidden whenever a
 * layer it is nested under is hidden (S35: a sub-layer's own group does not
 * hide with its parent in any viewer, so the copy writes every state).
 * Parents come before their children in `layers` (the /Order walk).
 */
export function effectiveStates(
  layers: readonly Layer[],
  switches: Switches | null | undefined,
): Record<number, boolean> {
  const out: Record<number, boolean> = {};
  for (const l of layers) {
    const parentShown = l.parent === undefined ? true : (out[l.parent] ?? true);
    out[l.id] = parentShown && ownState(l, switches);
  }
  return out;
}

/** Layers whose switch differs from the file's default (the ones the reader changed). */
export function changedLayers(
  layers: readonly Layer[],
  switches: Switches | null | undefined,
): Layer[] {
  return layers.filter((l) => ownState(l, switches) !== l.on);
}

/** True when the view shows the layers as the file's default does. */
export function isFileDefault(
  layers: readonly Layer[],
  switches: Switches | null | undefined,
): boolean {
  return changedLayers(layers, switches).length === 0;
}

/** Layers the view hides (nesting applied): the print dialog's "3 layers hidden". */
export function hiddenCount(
  layers: readonly Layer[],
  switches: Switches | null | undefined,
): number {
  const shown = effectiveStates(layers, switches);
  return layers.filter((l) => !shown[l.id]).length;
}

/** The switches with one layer set (a locked layer is left alone). */
export function withSwitch(
  layers: readonly Layer[],
  switches: Switches | null | undefined,
  id: number,
  on: boolean,
): Record<number, boolean> {
  const out: Record<number, boolean> = { ...(switches ?? {}) };
  const l = layers.find((x) => x.id === id);
  if (!l || l.locked) return out;
  if (on === l.on) return Object.fromEntries(Object.entries(out).filter(([k]) => Number(k) !== id));
  out[id] = on;
  return out;
}

/** The switches against a new file default (after Save as file's default or its undo). */
export function rebase(layers: readonly Layer[], states: Switches): Record<number, boolean> {
  const out: Record<number, boolean> = {};
  for (const l of layers) {
    const v = states[l.id];
    if (v !== undefined && v !== l.on && !l.locked) out[l.id] = v;
  }
  return out;
}

/**
 * One stored switch: the layer's object number and a short code of its name
 * (both must still match to apply). The name itself is never stored: the
 * record holds no document content.
 */
export interface StoredSwitch {
  id: number;
  tag: string;
  on: boolean;
}

/** A short code of a layer name (FNV-1a, 32 bits, hex): enough to tell renamed layers apart. */
export function nameTag(name: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < name.length; i++) {
    h ^= name.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

/** What is kept on this device for a file: only the switches that differ from its default. */
export function toStored(
  layers: readonly Layer[],
  switches: Switches | null | undefined,
): StoredSwitch[] {
  return changedLayers(layers, switches).map((l) => ({
    id: l.id,
    tag: nameTag(l.name),
    on: !l.on,
  }));
}

/**
 * A stored record applied to the file as it is now: a switch counts only when
 * the same object still has the same name and is not locked (a rewritten file
 * may have numbered its layers anew). Null when nothing applies.
 */
export function fromStored(
  layers: readonly Layer[],
  stored: readonly StoredSwitch[],
): Record<number, boolean> | null {
  const out: Record<number, boolean> = {};
  for (const s of stored) {
    const l = layers.find((x) => x.id === s.id);
    if (!l || l.locked || nameTag(l.name) !== s.tag || l.on === s.on) continue;
    out[l.id] = s.on;
  }
  return Object.keys(out).length ? out : null;
}

/** A stored record as read back (it may be damaged or from an older version): the valid entries. */
export function parseStored(raw: unknown): StoredSwitch[] {
  if (!Array.isArray(raw)) return [];
  const out: StoredSwitch[] = [];
  for (const x of raw as unknown[]) {
    if (typeof x !== 'object' || x === null) continue;
    const { id, tag, on } = x as Record<string, unknown>;
    if (typeof id !== 'number' || !Number.isInteger(id) || id <= 0) continue;
    if (typeof tag !== 'string' || !/^[0-9a-f]{8}$/.test(tag) || typeof on !== 'boolean') continue;
    out.push({ id, tag, on });
  }
  return out;
}

/** Same stored switches (order aside). */
export function sameStored(
  a: readonly StoredSwitch[] | undefined,
  b: readonly StoredSwitch[] | undefined,
): boolean {
  const key = (x: readonly StoredSwitch[] | undefined): string =>
    JSON.stringify([...(x ?? [])].sort((p, q) => p.id - q.id).map((s) => [s.id, s.tag, s.on]));
  return key(a) === key(b);
}
