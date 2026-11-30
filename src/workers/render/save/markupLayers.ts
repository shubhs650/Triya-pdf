// Markup layers written by Ctrl+S (M15-05, D-81, ADR-036 Amendment 1, spike
// S35). PDFium has no optional-content API, so the layers are our own objects
// in the one Ctrl+S revision (rule 7), staged in the save tracker:
//
//  - each markup layer is a group (/Type /OCG) and each sub-layer also has a
//    membership dictionary (/OCMD /AllOn of its parents and itself), at object
//    numbers PDFium reserved for us (tracker.ts), so its own later objects
//    never take them;
//  - /OCProperties lists them in /OCGs and under one "Markups" heading at the
//    end of /D /Order, with their states in /ON and /OFF, locks in /Locked and
//    print usage in /Usage with print and view events in /AS (S35: never
//    printed is /Print only, so the screen still follows /D in PDFium);
//  - each markup points to its layer with /OC (a sticky patch, objects/patches.ts);
//  - and its appearance streams are wrapped in `/OC /TriyaL BDC … EMC` with the
//    group in the form's /Resources /Properties, because PDFium (our engine and
//    the Chrome and Edge viewer) ignores an annotation's /OC. The wrap is done
//    on PDFium's serialization at every save, so an appearance PDFium makes
//    again after an edit is wrapped again.
//
// Pure apart from reading the file once (`readOcSource`).
import { unzlibSync, zlibSync } from 'fflate';
import {
  N,
  PdfName,
  PdfRef,
  PdfStream,
  PdfString,
  isDict,
  nameOf,
  parseIndirect,
  serialize,
  type PdfDict,
  type PdfValue,
} from '../../../model/pdf/objects';
import { MARKUP_HEADING } from '../../../model/ocg';
import { PdfReader, type Inflate } from '../../../model/pdf/reader';
import type { StandardCrypt } from '../../../model/pdf/security/standard';
import { concatBytes, encodeLatin1, latin1 } from './bytes';
import { parseSpan, type Span } from './semantic';

/** The property name our wrap uses in an appearance form's /Resources /Properties. */
export const WRAP_NAME = 'TriyaL';
const WRAP_HEAD = `/OC /${WRAP_NAME} BDC\n`;
const WRAP_TAIL = '\nEMC\n';

export interface StagedGroup {
  key: string;
  num: number;
  /** A sub-layer's membership dictionary. */
  ocmd?: number;
  name: string;
  on: boolean;
  locked: boolean;
  print?: 'never' | 'only';
  /** Its parent's key. */
  parent?: string;
}

/** What the file has, read once when markup layers are first staged. */
export interface OcSource {
  rootRef: PdfRef;
  /** /OCProperties' holder: the indirect /OCProperties dictionary, or the catalog. */
  holder: { ref: PdfRef; gen: number; kind: 'props' | 'catalog'; value: PdfDict };
  /** /OCProperties (empty when the file has no layers). */
  props: PdfDict;
  /** /D, resolved (an indirect /D is written inline from then on). */
  config: PdfDict;
  /** Every group of the file, in /OCGs order. */
  ocgs: PdfRef[];
  /** Each group's state in /D. */
  defaults: Map<number, boolean>;
  /** Each group's dictionary and generation (a rewritten markup group keeps its other keys). */
  groups: Map<number, { dict: PdfDict; gen: number }>;
}

export interface MarkupStage {
  /** In panel order (parents before their sub-layers). */
  groups: StagedGroup[];
  /** The file's groups the person deleted. */
  removed: number[];
  source: OcSource;
  seq: number;
  clean: boolean;
  /** A committed save has written markup layers (the file on disk has them). */
  saved: boolean;
}

/** The generation an object is written with: its own, or 0 inside an object stream. */
function genOf(r: PdfReader, num: number): number {
  const e = r.xref.get(num);
  return e?.type === 1 ? e.gen : 0;
}

async function refList(r: PdfReader, v: PdfValue | undefined): Promise<PdfRef[]> {
  const value = await r.resolve(v);
  if (!Array.isArray(value)) return [];
  return value.filter((x): x is PdfRef => x instanceof PdfRef);
}

/** Reads /OCProperties and the groups (decrypted with `crypt` or the password). */
export async function readOcSource(
  bytes: Uint8Array,
  inflate: Inflate,
  password: string | undefined,
  crypt: StandardCrypt | null,
): Promise<OcSource> {
  const r = await PdfReader.open(
    bytes,
    inflate,
    crypt ? { crypt } : password === undefined ? {} : { password },
  );
  if (r.encrypted && !r.crypt) throw new Error('layers-encrypted');
  const rootRef = r.trailer.get('Root');
  const root = rootRef instanceof PdfRef ? await r.get(rootRef) : undefined;
  if (!(rootRef instanceof PdfRef) || !isDict(root)) throw new Error('layers-damaged');
  const propsVal = root.get('OCProperties');
  const props = await r.resolve(propsVal);
  const p: PdfDict = new Map(isDict(props) ? props : []);
  const d = await r.resolve(p.get('D'));
  const config: PdfDict = new Map(isDict(d) ? d : []);
  const ocgs = [...new Map((await refList(r, p.get('OCGs'))).map((x) => [x.num, x])).values()];
  const baseOff = nameOf(config.get('BaseState')) === 'OFF';
  const on = new Set((await refList(r, config.get('ON'))).map((x) => x.num));
  const off = new Set((await refList(r, config.get('OFF'))).map((x) => x.num));
  const defaults = new Map<number, boolean>();
  const groups = new Map<number, { dict: PdfDict; gen: number }>();
  for (const g of ocgs) {
    defaults.set(g.num, baseOff ? on.has(g.num) : !off.has(g.num));
    const dict = await r.get(g);
    if (isDict(dict)) groups.set(g.num, { dict, gen: genOf(r, g.num) });
  }
  const holder: OcSource['holder'] =
    propsVal instanceof PdfRef && isDict(props)
      ? { ref: propsVal, gen: genOf(r, propsVal.num), kind: 'props', value: props }
      : { ref: rootRef, gen: genOf(r, rootRef.num), kind: 'catalog', value: root };
  return { rootRef, holder, props: p, config, ocgs, defaults, groups };
}

const ref = (num: number): PdfRef => new PdfRef(num, 0);

/** An /Order entry is our heading: an array that starts with the "Markups" label. */
function isMarkupHeading(v: PdfValue): boolean {
  return Array.isArray(v) && v[0] instanceof PdfString && v[0].text() === MARKUP_HEADING;
}

/** /Order without the markup heading and without `drop`'s groups (at any depth). */
function orderWithout(v: PdfValue[], drop: ReadonlySet<number>, depth = 0): PdfValue[] {
  if (depth > 32) return v;
  const out: PdfValue[] = [];
  for (const x of v) {
    if (depth === 0 && isMarkupHeading(x)) continue;
    if (x instanceof PdfRef && drop.has(x.num)) continue;
    if (Array.isArray(x)) {
      const inner = orderWithout(x, drop, depth + 1);
      const labelOnly = inner.length === 1 && inner[0] instanceof PdfString;
      if (inner.length > 0 && !labelOnly) out.push(inner);
      continue;
    }
    out.push(x);
  }
  return out;
}

/** The heading array: [(Markups) g1 [ sub1 sub2 ] g2 …] (ISO 32000-1 §8.11.4.3). */
function markupOrder(groups: readonly StagedGroup[]): PdfValue[] {
  const kids = (parent: string | undefined): PdfValue[] =>
    groups
      .filter((g) => g.parent === parent)
      .flatMap((g) => {
        const sub = kids(g.key);
        return sub.length ? [ref(g.num), sub] : [ref(g.num)];
      });
  return [PdfString.of(MARKUP_HEADING), ...kids(undefined)];
}

/**
 * The /OCProperties for the file: its own layers kept, the markup layers of
 * `stage` added (and deleted ones dropped), every group's state from
 * `defaults` (Save as file's default, M15-03), else the stage's, else the
 * file's own.
 */
export function ocProperties(
  src: OcSource,
  stage: Pick<MarkupStage, 'groups' | 'removed'> | null,
  defaults: ReadonlyMap<number, boolean> | null,
): PdfDict | null {
  // A file without layers whose markup layers were all deleted again: none written.
  if (src.ocgs.length === 0 && (stage?.groups.length ?? 0) === 0) return null;
  const props: PdfDict = new Map(src.props);
  const config: PdfDict = new Map(src.config);
  const groups = stage?.groups ?? [];
  const ours = new Set(groups.map((g) => g.num));
  const drop = new Set([...(stage?.removed ?? []), ...ours]);
  const ocgs = [...src.ocgs.filter((g) => !drop.has(g.num)), ...groups.map((g) => ref(g.num))];
  if (stage) {
    const order = config.get('Order');
    const base = Array.isArray(order) ? orderWithout(order, drop) : [];
    config.set('Order', groups.length ? [...base, markupOrder(groups)] : base);
    const lockedBefore = config.get('Locked');
    const locked = [
      ...(Array.isArray(lockedBefore)
        ? lockedBefore.filter((x) => !(x instanceof PdfRef && drop.has(x.num)))
        : []),
      ...groups.filter((g) => g.locked).map((g) => ref(g.num)),
    ];
    if (locked.length) config.set('Locked', locked);
    else config.delete('Locked');
    const asBefore = config.get('AS');
    const as: PdfValue[] = [];
    if (Array.isArray(asBefore))
      for (const u of asBefore) {
        if (!isDict(u)) {
          as.push(u);
          continue;
        }
        const list = u.get('OCGs');
        if (!Array.isArray(list)) {
          as.push(u);
          continue;
        }
        const kept = list.filter((x) => !(x instanceof PdfRef && drop.has(x.num)));
        if (kept.length) as.push(new Map([...u, ['OCGs', kept]]));
      }
    const used = groups.filter((g) => g.print).map((g) => ref(g.num));
    if (used.length)
      for (const event of ['Print', 'View'])
        as.push(
          new Map<string, PdfValue>([
            ['Event', N(event)],
            ['OCGs', used],
            ['Category', [N(event)]],
          ]),
        );
    if (as.length) config.set('AS', as);
    else config.delete('AS');
  }
  const byNum = new Map(groups.map((g) => [g.num, g]));
  const shown = (num: number): boolean =>
    defaults?.get(num) ?? byNum.get(num)?.on ?? src.defaults.get(num) ?? true;
  config.set('BaseState', N('ON'));
  config.set(
    'ON',
    ocgs.filter((g) => shown(g.num)),
  );
  config.set(
    'OFF',
    ocgs.filter((g) => !shown(g.num)),
  );
  if (!config.has('Order')) config.set('Order', ocgs);
  props.set('OCGs', ocgs);
  props.set('D', config);
  return props;
}

/** The holder object's value with `props` as its /OCProperties (null: none). */
export function holderValue(src: OcSource, props: PdfDict | null): PdfDict {
  if (src.holder.kind === 'props') return props ?? new Map(src.holder.value);
  const next = new Map(src.holder.value);
  if (props) next.set('OCProperties', props);
  else next.delete('OCProperties');
  return next;
}

/**
 * The keys to set on PDFium's serialization of the holder: the catalog gets
 * /OCProperties; an indirect /OCProperties gets all of its keys (the rest is
 * removed).
 */
export function holderPatch(
  src: OcSource,
  props: PdfDict | null,
): { set: Map<string, PdfValue>; remove: Set<string> } {
  if (src.holder.kind === 'catalog')
    return props
      ? { set: new Map([['OCProperties', props]]), remove: new Set() }
      : { set: new Map(), remove: new Set(['OCProperties']) };
  if (!props) return { set: new Map(src.holder.value), remove: new Set() };
  const remove = new Set([...src.holder.value.keys()].filter((k) => !props.has(k)));
  return { set: new Map(props), remove };
}

/** The groups and membership dictionaries of the stage, as objects to write. */
export function stageObjects(
  stage: Pick<MarkupStage, 'groups' | 'source'>,
): { num: number; gen: number; value: PdfDict }[] {
  const out: { num: number; gen: number; value: PdfDict }[] = [];
  const byKey = new Map(stage.groups.map((g) => [g.key, g]));
  for (const g of stage.groups) {
    const had = stage.source.groups.get(g.num);
    const dict: PdfDict = new Map(had?.dict ?? []);
    dict.set('Type', N('OCG'));
    dict.set('Name', PdfString.of(g.name));
    if (!dict.has('Intent')) dict.set('Intent', N('View'));
    const usage = dict.get('Usage');
    const u: PdfDict = new Map(isDict(usage) ? usage : []);
    u.delete('Print');
    u.delete('View');
    // S35: a never-print layer gets /Print only, so the screen follows /D in PDFium.
    if (g.print === 'never') u.set('Print', new Map([['PrintState', N('OFF')]]));
    else if (g.print === 'only') {
      u.set('Print', new Map([['PrintState', N('ON')]]));
      u.set('View', new Map([['ViewState', N('OFF')]]));
    }
    if (u.size) dict.set('Usage', u);
    else dict.delete('Usage');
    out.push({ num: g.num, gen: had?.gen ?? 0, value: dict });
    if (g.ocmd !== undefined && g.parent !== undefined) {
      const chain: PdfRef[] = [];
      let p: StagedGroup | undefined = g;
      while (p && chain.length < 64) {
        chain.unshift(ref(p.num));
        p = p.parent === undefined ? undefined : byKey.get(p.parent);
      }
      out.push({
        num: g.ocmd,
        gen: 0,
        value: new Map<string, PdfValue>([
          ['Type', N('OCMD')],
          ['OCGs', chain],
          ['P', N('AllOn')],
        ]),
      });
    }
  }
  return out;
}

/** `N G obj <dict> endobj`, its strings encrypted with the object's key in an encrypted file. */
export function writeObject(
  num: number,
  gen: number,
  value: PdfDict,
  crypt: StandardCrypt | null,
): Uint8Array {
  const v = crypt ? crypt.mapStrings(value, num, gen, true) : value;
  return encodeLatin1(`${String(num)} ${String(gen)} obj\n${serialize(v)}\nendobj\n`);
}

/** An annotation's /OC (object number) and appearance streams, from its serialized dictionary. */
export function annotOcAndAp(dict: string): { oc: number | null; ap: number[] } | null {
  if (!/\/Subtype\s*\/[A-Za-z]/.test(dict) || /\/Type\s*\/(?!Annot\b)[A-Za-z]/.test(dict))
    return null;
  const oc = /\/OC\s+(\d+)\s+\d+\s+R/.exec(dict);
  const apAt = dict.indexOf('/AP');
  let ap: number[] = [];
  if (apAt >= 0) {
    // The /AP value: a dictionary, possibly holding state dictionaries.
    const rest = dict.slice(apAt + 3);
    const open = rest.indexOf('<<');
    if (open >= 0 && rest.slice(0, open).trim() === '') {
      let depth = 0;
      let end = -1;
      for (let i = open; i < rest.length - 1; i++) {
        if (rest[i] === '<' && rest[i + 1] === '<') {
          depth++;
          i++;
        } else if (rest[i] === '>' && rest[i + 1] === '>') {
          depth--;
          i++;
          if (depth === 0) {
            end = i + 1;
            break;
          }
        }
      }
      if (end > 0)
        ap = [...rest.slice(open, end).matchAll(/(\d+)\s+\d+\s+R/g)].map((m) => Number(m[1]));
    } else {
      const r = /^\s*(\d+)\s+\d+\s+R/.exec(rest);
      if (r) ap = [Number(r[1])];
    }
  }
  return { oc: oc ? Number(oc[1]) : null, ap };
}

function startsWith(a: Uint8Array, s: string): boolean {
  if (a.length < s.length) return false;
  for (let i = 0; i < s.length; i++) if (a[i] !== s.charCodeAt(i)) return false;
  return true;
}

/** Stream data inside our wrap, unwrapped (null when it is not wrapped). */
export function unwrapped(data: Uint8Array): Uint8Array | null {
  if (!startsWith(data, WRAP_HEAD)) return null;
  // PDFium may write the data back with other line ends: our tail is checked loosely.
  const text = latin1(data.subarray(Math.max(0, data.length - 16)));
  const m = /\s*EMC\s*$/.exec(text);
  if (!m) return null;
  const cut = data.length - (text.length - m.index);
  return data.subarray(WRAP_HEAD.length, Math.max(WRAP_HEAD.length, cut));
}

/** Flate or no filter only (anything else is left alone). */
function decodedData(s: PdfStream): Uint8Array | null {
  const f = s.dict.get('Filter');
  if (f === undefined) return s.raw;
  const name = Array.isArray(f) && f.length === 1 ? f[0] : f;
  if (name instanceof PdfName && name.name === 'FlateDecode' && !s.dict.has('DecodeParms')) {
    try {
      return unzlibSync(s.raw);
    } catch {
      return null;
    }
  }
  return null;
}

/** Resolves an indirect /Resources (from PDFium's serialization of it), decrypted. */
export type ResourceLookup = (num: number) => PdfDict | null;

/**
 * An appearance stream object written again for a markup on a layer (`oc`,
 * the group or membership dictionary it points to) or on none (null: our
 * wrap taken off). Null when nothing needs to change, or when the stream
 * can't be rewritten here (a filter other than Flate, an indirect /Resources
 * we can't read).
 */
export function wrapAppearance(
  span: Span,
  oc: number | null,
  crypt: StandardCrypt | null,
  lookup: ResourceLookup,
): Uint8Array | null {
  let value: PdfValue;
  try {
    value = parseSpan(span, crypt);
  } catch {
    return null;
  }
  if (!(value instanceof PdfStream)) return null;
  const data = decodedData(value);
  if (data === null) return null;
  const inner = unwrapped(data);
  const dict: PdfDict = new Map(value.dict);
  const resVal = dict.get('Resources');
  let res: PdfDict | null = isDict(resVal) ? new Map(resVal) : null;
  if (resVal instanceof PdfRef) {
    const r = lookup(resVal.num);
    res = r ? new Map(r) : null;
  } else if (resVal === undefined) res = new Map();
  if (res === null) return null;
  const propsVal = res.get('Properties');
  const props: PdfDict = new Map(isDict(propsVal) ? propsVal : []);
  const had = props.get(WRAP_NAME);
  let next: Uint8Array;
  if (oc === null) {
    if (inner === null && had === undefined) return null;
    next = inner ?? data;
    props.delete(WRAP_NAME);
  } else {
    if (inner !== null && had instanceof PdfRef && had.num === oc) return null;
    next = concatBytes([encodeLatin1(WRAP_HEAD), inner ?? data, encodeLatin1(WRAP_TAIL)]);
    props.set(WRAP_NAME, ref(oc));
  }
  if (props.size) res.set('Properties', props);
  else res.delete('Properties');
  dict.set('Resources', res);
  const z = zlibSync(next);
  dict.delete('DecodeParms');
  dict.set('Filter', N('FlateDecode'));
  const raw = crypt ? crypt.encryptStream(span.num, span.gen, z) : z;
  dict.set('Length', raw.length);
  const d = crypt ? (crypt.mapStrings(dict, span.num, span.gen, true) as PdfDict) : dict;
  return concatBytes([
    encodeLatin1(`${String(span.num)} ${String(span.gen)} obj\n${serialize(d)}\nstream\n`),
    raw,
    encodeLatin1('\nendstream\nendobj\n'),
  ]);
}

/** A plain dictionary object from its span (an indirect /Resources), decrypted. */
export function dictFromSpan(span: Span, crypt: StandardCrypt | null): PdfDict | null {
  try {
    const { value } = parseIndirect(span.bytes);
    if (!isDict(value)) return null;
    return crypt ? (crypt.mapStrings(value, span.num, span.gen, false) as PdfDict) : value;
  } catch {
    return null;
  }
}

/** The object numbers and gens of every group of the stage (to keep them reserved). */
export const stageNumbers = (groups: readonly StagedGroup[]): number[] =>
  groups.flatMap((g) => (g.ocmd !== undefined ? [g.num, g.ocmd] : [g.num]));
