// Layer copies (D-59 for the comparison; D-80 drawing layers, ADR-036
// Amendment 1, spike S35). PDFium has no optional-content API (ADR-012), so a
// document is drawn with other layers shown from a copy: the file's bytes plus
// one appended incremental update (the "layer patch") that rewrites the
// default configuration /OCProperties /D to the chosen states. The user's file
// is never touched; a copy lives only in the workers that draw it.
//
// The patch follows S35's rules:
//  - /D gets /BaseState /ON and every layer in /ON or /OFF;
//  - screen: /AS goes (an automatic state by usage would override the
//    switches), and /View goes from the /Usage of every switched group
//    (PDFium reads a group's /Usage before /D);
//  - print: /AS keeps only its print events, and every switched group gets
//    /Usage /Print /PrintState as shown, OFF for a layer the file never prints;
//  - encrypted files are read with the document's password, the rewritten
//    objects' strings encrypted again with each object's key, and the new
//    trailer keeps /Encrypt and /ID.
//
// The layer objects are read once (`readLayerSource`, async); each patch is
// then built from them without reading the file again (`buildLayerPatch`).
// `defaultConfig` is the /D writer Save as file's default uses (it keeps /AS
// and /Usage, which are the file's intent). Pure apart from reading.
import {
  N,
  PdfRef,
  isDict,
  nameOf,
  serialize,
  type PdfDict,
  type PdfValue,
} from '../../model/pdf/objects';
import { PdfReader, type Inflate } from '../../model/pdf/reader';
import type { StandardCrypt } from '../../model/pdf/security/standard';
import { concatBytes, encodeLatin1 } from '../render/save/bytes';
import {
  saveBaseOf,
  trailerIds,
  trailerRef,
  writeXrefSection,
  type SaveBase,
} from '../render/save/xref';

/** Layer switches of one document: a layer's object number → shown. */
export type LayerStates = Readonly<Record<number, boolean>>;

/** The same switches give the same key ('' when none); object numbers in order. */
export function layerKey(states: LayerStates | undefined): string {
  if (!states) return '';
  return Object.entries(states)
    .map(([k, v]) => [Number(k), v] as const)
    .filter(([k]) => Number.isInteger(k) && k > 0)
    .sort((a, b) => a[0] - b[0])
    .map(([k, v]) => `${String(k)}${v ? '+' : '-'}`)
    .join(' ');
}

/**
 * Switches relative to the file's defaults: a switch back to a layer's default
 * is dropped, so "all defaults" needs no copy at all.
 */
export function changedStates(
  defaults: readonly { id: number; on: boolean }[] | ReadonlyMap<number, boolean>,
  states: LayerStates,
): Record<number, boolean> {
  const out: Record<number, boolean> = {};
  const list: readonly { id: number; on: boolean }[] =
    defaults instanceof Map
      ? [...(defaults as ReadonlyMap<number, boolean>)].map(([id, on]) => ({ id, on }))
      : (defaults as readonly { id: number; on: boolean }[]);
  for (const l of list) {
    const v = states[l.id];
    if (v !== undefined && v !== l.on) out[l.id] = v;
  }
  return out;
}

export class LayerCopyError extends Error {
  readonly code: 'layers-encrypted' | 'layers-none' | 'layers-damaged';
  constructor(code: LayerCopyError['code'], message: string) {
    super(message);
    this.code = code;
  }
}

/** screen: the view copy; print: Print and Print-Ready; default: the file's own /D (keeps /AS, /Usage). */
export type PatchMode = 'screen' | 'print' | 'default';

/** Which object holds /D: /D itself (indirect), /OCProperties (indirect), or the catalog. */
export type HolderKind = 'd' | 'props' | 'catalog';

/** The layer objects of a document, read once; every later patch is built from them. */
export interface LayerSource {
  rootRef: PdfRef;
  /** The object holding /D, its generation to write it with, and its current value (decrypted). */
  holder: { ref: PdfRef; gen: number; kind: HolderKind; value: PdfDict };
  /** /OCProperties (decrypted). */
  props: PdfDict;
  /** /D (decrypted). */
  config: PdfDict;
  /** Every group, once, in /OCGs order. */
  ocgs: PdfRef[];
  /** Each group's default state (/D). */
  defaults: Map<number, boolean>;
  /** Groups that have a /Usage: their dictionary, usage and generation. */
  usage: Map<number, { dict: PdfDict; usage: PdfDict; gen: number; never: boolean }>;
  /** /D /AS entries that are print events (kept by a print copy). */
  printEvents: PdfValue[];
  crypt: StandardCrypt | null;
  base: SaveBase;
}

async function refsOf(r: PdfReader, v: PdfValue | undefined, depth = 0): Promise<PdfRef[]> {
  if (depth > 32) return [];
  const value = v instanceof PdfRef && depth === 0 ? await r.get(v) : v;
  if (!Array.isArray(value)) return [];
  const out: PdfRef[] = [];
  for (const x of value) {
    if (x instanceof PdfRef) out.push(x);
    else if (Array.isArray(x)) out.push(...(await refsOf(r, x, depth + 1)));
  }
  return out;
}

/** The generation an object is written with: its own, or 0 when it came from an object stream. */
function genOf(r: PdfReader, num: number): number {
  const e = r.xref.get(num);
  return e?.type === 1 ? e.gen : 0;
}

/**
 * Reads the layer objects of `bytes` (an encrypted file with `password`, or
 * the file key `crypt` already derived).
 * Throws LayerCopyError when the file has no layers, can't be read, or is
 * encrypted with a handler we have no key for.
 */
export async function readLayerSource(
  bytes: Uint8Array,
  inflate: Inflate,
  password?: string,
  crypt?: StandardCrypt | null,
): Promise<LayerSource> {
  let r: PdfReader;
  try {
    r = await PdfReader.open(
      bytes,
      inflate,
      crypt ? { crypt } : password === undefined ? {} : { password },
    );
  } catch {
    throw new LayerCopyError('layers-damaged', 'The file could not be read');
  }
  if (r.encrypted && !r.crypt)
    throw new LayerCopyError('layers-encrypted', 'The file is encrypted and could not be read');
  const rootRef = r.trailer.get('Root');
  const root = rootRef instanceof PdfRef ? await r.get(rootRef) : undefined;
  if (!(rootRef instanceof PdfRef) || !isDict(root))
    throw new LayerCopyError('layers-damaged', 'The file has no catalog');
  const propsVal = root.get('OCProperties');
  const props = await r.resolve(propsVal);
  if (!isDict(props)) throw new LayerCopyError('layers-none', 'The file has no layers');
  const ocgs = [...new Map((await refsOf(r, props.get('OCGs'))).map((x) => [x.num, x])).values()];
  if (ocgs.length === 0) throw new LayerCopyError('layers-none', 'The file has no layers');

  const dVal = props.get('D');
  const d = await r.resolve(dVal);
  const config: PdfDict = new Map<string, PdfValue>(isDict(d) ? d : []);
  const baseOff = nameOf(config.get('BaseState')) === 'OFF';
  const on = new Set((await refsOf(r, config.get('ON'))).map((x) => x.num));
  const off = new Set((await refsOf(r, config.get('OFF'))).map((x) => x.num));
  const defaults = new Map<number, boolean>();
  for (const g of ocgs) defaults.set(g.num, baseOff ? on.has(g.num) : !off.has(g.num));

  const usage = new Map<number, { dict: PdfDict; usage: PdfDict; gen: number; never: boolean }>();
  for (const g of ocgs) {
    const dict = await r.get(g);
    if (!isDict(dict)) continue;
    const u = await r.resolve(dict.get('Usage'));
    if (!isDict(u)) continue;
    const print = await r.resolve(u.get('Print'));
    const never = isDict(print) && nameOf(print.get('PrintState')) === 'OFF';
    usage.set(g.num, { dict, usage: u, gen: genOf(r, g.num), never });
  }

  const printEvents: PdfValue[] = [];
  const as = await r.resolve(config.get('AS'));
  if (Array.isArray(as))
    for (const u of as) {
      const ud = await r.resolve(u);
      if (isDict(ud) && nameOf(ud.get('Event')) === 'Print') printEvents.push(u);
    }

  let holder: LayerSource['holder'];
  if (dVal instanceof PdfRef)
    holder = { ref: dVal, gen: genOf(r, dVal.num), kind: 'd', value: config };
  else if (propsVal instanceof PdfRef)
    holder = { ref: propsVal, gen: genOf(r, propsVal.num), kind: 'props', value: props };
  else holder = { ref: rootRef, gen: genOf(r, rootRef.num), kind: 'catalog', value: root };

  return {
    rootRef,
    holder,
    props,
    config,
    ocgs,
    defaults,
    usage,
    printEvents,
    crypt: r.crypt,
    base: saveBaseOf(bytes),
  };
}

/** Each group shown or not: the switch, else the file's default. */
const shownOf =
  (src: LayerSource, states: LayerStates) =>
  (num: number): boolean =>
    states[num] ?? src.defaults.get(num) ?? true;

/**
 * The /D writer (S35 decision 5): `config` with /BaseState /ON and every group
 * in /ON or /OFF as `shown` says. Every other key (/Order, /Locked, /AS,
 * /Name, …) is kept as it is.
 */
export function defaultConfig(
  config: PdfDict,
  ocgs: readonly PdfRef[],
  shown: (num: number) => boolean,
): PdfDict {
  const next: PdfDict = new Map(config);
  next.set('BaseState', N('ON'));
  next.set(
    'ON',
    ocgs.filter((g) => shown(g.num)),
  );
  next.set(
    'OFF',
    ocgs.filter((g) => !shown(g.num)),
  );
  return next;
}

/** The holder object's value with `config` as its /D. */
export function holderWith(src: Pick<LayerSource, 'holder' | 'props'>, config: PdfDict): PdfDict {
  const { kind, value } = src.holder;
  if (kind === 'd') return config;
  if (kind === 'props') {
    const next = new Map(value);
    next.set('D', config);
    return next;
  }
  const props = new Map(src.props);
  props.set('D', config);
  const next = new Map(value);
  next.set('OCProperties', props);
  return next;
}

/** The keys of the holder that change for `config` (what a staged patch sets on it). */
export function holderKeys(
  src: Pick<LayerSource, 'holder' | 'props'>,
  config: PdfDict,
): Map<string, PdfValue> {
  const { kind } = src.holder;
  if (kind === 'd')
    return new Map<string, PdfValue>(
      ['BaseState', 'ON', 'OFF'].map((k) => [k, config.get(k) ?? []] as [string, PdfValue]),
    );
  if (kind === 'props') return new Map<string, PdfValue>([['D', config]]);
  const props = new Map(src.props);
  props.set('D', config);
  return new Map<string, PdfValue>([['OCProperties', props]]);
}

/**
 * The bytes to append to the file `src` was read from (its whole length) so
 * that `states` become its layers, for `mode`. Synchronous: built from the
 * objects read once.
 */
export function buildLayerPatch(
  src: LayerSource,
  states: LayerStates,
  mode: PatchMode,
): Uint8Array<ArrayBuffer> {
  const shown = shownOf(src, states);
  const config = defaultConfig(src.config, src.ocgs, shown);
  if (mode === 'screen') config.delete('AS');
  else if (mode === 'print') {
    if (src.printEvents.length) config.set('AS', src.printEvents);
    else config.delete('AS');
  }

  // Groups whose usage would override the switch (PDFium reads /Usage before /D).
  const objects: { num: number; gen: number; value: PdfDict }[] = [
    { num: src.holder.ref.num, gen: src.holder.gen, value: holderWith(src, config) },
  ];
  if (mode !== 'default')
    for (const [num, u] of src.usage) {
      if (states[num] === undefined) continue;
      const nextUsage: PdfDict = new Map(u.usage);
      if (mode === 'screen') {
        if (!nextUsage.has('View')) continue;
        nextUsage.delete('View');
      } else {
        const printed = shown(num) && !u.never;
        nextUsage.set(
          'Print',
          new Map<string, PdfValue>([['PrintState', N(printed ? 'ON' : 'OFF')]]),
        );
        nextUsage.delete('View');
      }
      const next = new Map(u.dict);
      if (nextUsage.size) next.set('Usage', nextUsage);
      else next.delete('Usage');
      objects.push({ num, gen: u.gen, value: next });
    }

  const base = src.base;
  const parts: Uint8Array[] = [];
  let at = base.length;
  if (!base.endsWithEol) {
    parts.push(encodeLatin1('\n'));
    at += 1;
  }
  const offsets = new Map<number, [number, number]>();
  let maxNum = 0;
  for (const o of objects) {
    // Strings were decrypted on reading; encrypted again with this object's key.
    const value = src.crypt
      ? (src.crypt.mapStrings(o.value, o.num, o.gen, true) as PdfDict)
      : o.value;
    const obj = encodeLatin1(
      `${String(o.num)} ${String(o.gen)} obj\n${serialize(value)}\nendobj\n`,
    );
    offsets.set(o.num, [at, o.gen]);
    parts.push(obj);
    at += obj.length;
    maxNum = Math.max(maxNum, o.num);
  }
  const info = trailerRef(base.trailer, 'Info');
  const encrypt = trailerRef(base.trailer, 'Encrypt');
  const ids = trailerIds(base.trailer);
  const common =
    `/Root ${String(src.rootRef.num)} ${String(src.rootRef.gen)} R` +
    (info ? ` /Info ${info}` : '') +
    (encrypt ? ` /Encrypt ${encrypt}` : '') +
    (ids ? ` /ID [${ids[0]}${ids[1]}]` : '') +
    ` /Prev ${String(base.startxref)}`;
  const size = Math.max(base.size, maxNum + 1);
  const xref = writeXrefSection(base.kind, at, offsets, size, common);
  return concatBytes([...parts, xref.bytes]);
}

/** The update that makes `states` the document's layers for `mode`; bytes to append to `bytes`. */
export async function layerPatch(
  bytes: Uint8Array,
  states: LayerStates,
  inflate: Inflate,
  opts: { mode?: PatchMode; password?: string } = {},
): Promise<Uint8Array<ArrayBuffer>> {
  const src = await readLayerSource(bytes, inflate, opts.password);
  return buildLayerPatch(src, states, opts.mode ?? 'screen');
}

/** The file with `states` as its layers: `bytes` plus the update (a new buffer). */
export async function layerCopy(
  bytes: Uint8Array,
  states: LayerStates,
  inflate: Inflate,
  opts: { mode?: PatchMode; password?: string } = {},
): Promise<Uint8Array<ArrayBuffer>> {
  return concatBytes([bytes, await layerPatch(bytes, states, inflate, opts)]);
}
