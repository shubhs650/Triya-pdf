// Optional content groups ("layers") read from a PDF's bytes (M2-11; the
// Layers pane switches them since M15-03, D-80, ADR-036 Amendment 1). Read
// with the shared object reader (M3-03), which also reads encrypted files with
// the password they were opened with; a small byte scanner remains as the
// fallback for unencrypted files the reader refuses, and its helpers serve
// formFacts and printReady. Pure but for the injected inflate.

import { PdfRef, PdfString, isDict, nameOf as pdfNameOf, type PdfValue } from './pdf/objects';
import { PdfReader } from './pdf/reader';
import { stableAnnotId } from '../workers/shared/annotId';

export interface Layer {
  name: string;
  /** Visible in the document's default configuration (/D). */
  on: boolean;
  /** The optional content group's object number (what a layer switch names). */
  id: number;
  /** Nesting in /D /Order (absent at the top). */
  depth?: number;
  /** The layer it is nested under in /D /Order (its id). */
  parent?: number;
  /** The label of the /Order heading it sits under ("Markups" for markup layers, D-81). */
  heading?: string;
  /** Listed in /D /Locked: its switch can't be changed. */
  locked?: true;
  /** /Usage /Print: never printed, or printed but not shown on screen (/View /ViewState /OFF). */
  print?: 'never' | 'only';
}

export interface LayerList {
  /** Encrypted and not readable here (no key for its handler or password). */
  encrypted: boolean;
  layers: Layer[];
  /**
   * The markups on layers (M15-05, D-81): each one's /NM (or stable id) and
   * the groups its /OC names (a membership dictionary's groups in order).
   * Read only when the file has markup layers.
   */
  markups?: MarkupOc[];
  /**
   * Import layers (M15-11, D-82): each layer that holds imported pages, with
   * its sub-layers (the source's layers), from the catalog's Triya data.
   */
  imports?: { layer: number; subs: number[] }[];
}

export interface MarkupOc {
  page: number;
  nm: string;
  groups: number[];
}

/** The /Order heading over the markup layers (D-81, ADR-036 Amendment 1). */
export const MARKUP_HEADING = 'Markups';

export type Inflate = (bytes: Uint8Array) => Promise<Uint8Array>;

const latin1 = (u8: Uint8Array): string => {
  let out = '';
  for (let i = 0; i < u8.length; i += 0x4000)
    out += String.fromCharCode(...u8.subarray(i, i + 0x4000));
  return out;
};
const ascii = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0));

/** Every index of `needle` in `hay`. */
function indexesOf(hay: Uint8Array, needle: Uint8Array): number[] {
  const out: number[] = [];
  const first = needle[0];
  outer: for (let i = 0; i <= hay.length - needle.length; i++) {
    if (hay[i] !== first) continue;
    for (let k = 1; k < needle.length; k++) if (hay[i + k] !== needle[k]) continue outer;
    out.push(i);
  }
  return out;
}

const isDigit = (b: number | undefined): boolean => b !== undefined && b >= 48 && b <= 57;

/**
 * Where each plain (not compressed) object "n g obj" starts, by number (last
 * wins, as in an incrementally updated file). One pass over the bytes.
 */
function plainIndex(bytes: Uint8Array): Map<number, number> {
  const out = new Map<number, number>();
  const obj = ascii(' obj');
  for (const i of indexesOf(bytes, obj)) {
    // Walk back over "<generation> " and "<number> ".
    let g = i - 1;
    while (isDigit(bytes[g])) g--;
    if (g === i - 1 || bytes[g] !== 32) continue;
    let n = g - 1;
    while (isDigit(bytes[n])) n--;
    if (n === g - 1 || isDigit(bytes[n])) continue;
    out.set(Number(latin1(bytes.subarray(n + 1, g))), n + 1);
  }
  return out;
}

function plainAt(bytes: Uint8Array, at: number): string {
  const text = latin1(bytes.subarray(at, at + 65536));
  const end = text.indexOf('endobj');
  return end > 0 ? text.slice(0, end) : text;
}

/** The balanced `<< … >>` starting at or after `from` in `text`. */
export function dictAt(text: string, from: number): string | null {
  const start = text.indexOf('<<', from);
  if (start < 0) return null;
  let depth = 0;
  for (let i = start; i < text.length - 1; i++) {
    const c = text[i];
    if (c === '(') {
      // Skip a literal string (balanced parentheses, backslash escapes).
      let p = 1;
      for (i++; i < text.length && p > 0; i++) {
        if (text[i] === '\\') i++;
        else if (text[i] === '(') p++;
        else if (text[i] === ')') p--;
      }
      i--;
    } else if (c === '<' && text[i + 1] === '<') {
      depth++;
      i++;
    } else if (c === '>' && text[i + 1] === '>') {
      depth--;
      i++;
      if (depth === 0) return text.slice(start, i + 1);
    }
  }
  return null;
}

/** Object numbers in the array after `key` in `dict` (e.g. /OCGs [3 0 R 4 0 R]). */
export function refsIn(dict: string, key: string): number[] {
  const m = new RegExp(`/${key}\\s*\\[([^\\]]*)\\]`).exec(dict);
  if (!m?.[1]) return [];
  return [...m[1].matchAll(/(\d+)\s+\d+\s+R/g)].map((r) => Number(r[1]));
}

/** A PDF text string from its literal `( … )` or hex `< … >` form. */
export function decodeString(raw: string): string {
  let bytes: number[];
  if (raw.startsWith('<')) {
    const hex = raw.slice(1, -1).replace(/\s+/g, '');
    bytes = [];
    for (let i = 0; i < hex.length; i += 2)
      bytes.push(parseInt(hex.slice(i, i + 2).padEnd(2, '0'), 16));
  } else {
    bytes = [];
    const s = raw.slice(1, -1);
    for (let i = 0; i < s.length; i++) {
      const c = s[i] ?? '';
      if (c !== '\\') {
        bytes.push(c.charCodeAt(0));
        continue;
      }
      const n = s[++i] ?? '';
      const esc: Record<string, number> = {
        n: 10,
        r: 13,
        t: 9,
        b: 8,
        f: 12,
        '(': 40,
        ')': 41,
        '\\': 92,
      };
      if (n in esc) bytes.push(esc[n] ?? 0);
      else if (/[0-7]/.test(n)) {
        let oct = n;
        while (oct.length < 3 && /[0-7]/.test(s[i + 1] ?? '')) oct += s[++i] ?? '';
        bytes.push(parseInt(oct, 8) & 0xff);
      } else if (n === '\r' || n === '\n') {
        if (n === '\r' && s[i + 1] === '\n') i++;
      } else bytes.push(n.charCodeAt(0));
    }
  }
  const u8 = Uint8Array.from(bytes);
  if (u8[0] === 0xfe && u8[1] === 0xff) return new TextDecoder('utf-16be').decode(u8.subarray(2));
  return String.fromCharCode(...u8);
}

function nameOf(objText: string): string {
  const m = /\/Name\s*(\((?:\\.|[^\\)])*\)|<[0-9A-Fa-f\s]*>)/.exec(objText);
  return m?.[1] ? decodeString(m[1]) : '';
}

/** Objects inside the file's object streams, by number. */
async function streamObjects(bytes: Uint8Array, inflate: Inflate): Promise<Map<number, string>> {
  const out = new Map<number, string>();
  for (const at of indexesOf(bytes, ascii('/ObjStm'))) {
    const base = Math.max(0, at - 512);
    const head = latin1(bytes.subarray(base, at + 512));
    // The "n 0 obj" before this /ObjStm key (not an "obj" in the stream after it).
    const rel = head.lastIndexOf(' obj', at - base);
    const dict = dictAt(head, Math.max(0, rel));
    if (!dict?.includes('/FlateDecode')) continue;
    const n = Number(/\/N\s+(\d+)/.exec(dict)?.[1] ?? 0);
    const first = Number(/\/First\s+(\d+)/.exec(dict)?.[1] ?? 0);
    const length = Number(/\/Length\s+(\d+)(?!\s+\d+\s+R)/.exec(dict)?.[1] ?? NaN);
    const s = head.indexOf('stream', head.indexOf(dict) + dict.length);
    if (s < 0) continue;
    let start = base + s + 6;
    if (bytes[start] === 13) start++;
    if (bytes[start] === 10) start++;
    const end = Number.isFinite(length)
      ? start + length
      : indexesOf(bytes.subarray(start, start + 16 * 1024 * 1024), ascii('endstream'))[0];
    if (end === undefined) continue;
    let data: Uint8Array;
    try {
      data = await inflate(bytes.subarray(start, Number.isFinite(length) ? end : start + end));
    } catch {
      continue;
    }
    const text = latin1(data);
    const pairs = text.slice(0, first).trim().split(/\s+/).map(Number);
    for (let i = 0; i < n; i++) {
      const num = pairs[i * 2];
      const off = pairs[i * 2 + 1];
      const next = pairs[i * 2 + 3];
      if (num === undefined || off === undefined) continue;
      out.set(num, text.slice(first + off, next === undefined ? undefined : first + next));
    }
  }
  return out;
}

export type ObjectReader = (num: number) => string | null;

/** Every object's text by number: plain objects, then object streams' contents. */
export async function objectReader(bytes: Uint8Array, inflate: Inflate): Promise<ObjectReader> {
  const plain = plainIndex(bytes);
  const packed = await streamObjects(bytes, inflate);
  return (num) => {
    const at = plain.get(num);
    return at === undefined ? (packed.get(num) ?? null) : plainAt(bytes, at);
  };
}

/** A /Encrypt key in the file (its strings and streams are then unreadable here). */
export const isEncrypted = (bytes: Uint8Array): boolean =>
  indexesOf(bytes, ascii('/Encrypt')).some(
    (i) => !/[A-Za-z]/.test(String.fromCharCode(bytes[i + 8] ?? 32)),
  );

/** Object numbers of the references in `v`, depth-first (nested /Order arrays). */
async function refNums(r: PdfReader, v: PdfValue | undefined, depth = 0): Promise<number[]> {
  if (depth > 32) return [];
  if (v instanceof PdfRef) {
    const target = await r.get(v);
    return Array.isArray(target) ? refNums(r, target, depth + 1) : [v.num];
  }
  if (!Array.isArray(v)) return [];
  const out: number[] = [];
  for (const x of v) out.push(...(await refNums(r, x, depth + 1)));
  return out;
}

export interface Placed {
  num: number;
  depth: number;
  parent?: number;
  heading?: string;
}

/**
 * /D /Order walked as a panel tree (ISO 32000-1 §8.11.4.3): a group, then an
 * array right after it holding its children; an array that starts with a text
 * string is a labelled heading (not a layer) over the items after the label.
 */
export async function placeOrder(r: PdfReader, order: PdfValue | undefined): Promise<Placed[]> {
  const out: Placed[] = [];
  const seen = new Set<number>();
  const walk = async (
    v: PdfValue | undefined,
    depth: number,
    parent: number | undefined,
    heading: string | undefined,
    guard: number,
  ): Promise<void> => {
    if (guard > 32) return;
    const arr = v instanceof PdfRef ? await r.get(v) : v;
    if (!Array.isArray(arr)) return;
    let start = 0;
    let label = heading;
    const first = arr[0] instanceof PdfRef ? await r.get(arr[0]) : arr[0];
    if (first instanceof PdfString) {
      // A heading labels the items after it; it is not a layer and adds no depth.
      label = first.text();
      start = 1;
    }
    let last: number | undefined;
    for (let i = start; i < arr.length; i++) {
      const x = arr[i];
      const target = x instanceof PdfRef ? await r.get(x) : x;
      if (Array.isArray(target)) {
        const titled =
          (target[0] instanceof PdfRef ? await r.get(target[0]) : target[0]) instanceof PdfString;
        // A plain array right after a group holds its children; a titled one is a heading.
        if (titled) await walk(x, depth, parent, label, guard + 1);
        else if (last !== undefined) await walk(x, depth + 1, last, label, guard + 1);
        else await walk(x, depth, parent, label, guard + 1);
        continue;
      }
      if (!(x instanceof PdfRef) || seen.has(x.num)) continue;
      seen.add(x.num);
      last = x.num;
      out.push({
        num: x.num,
        depth,
        ...(parent !== undefined ? { parent } : {}),
        ...(label !== undefined ? { heading: label } : {}),
      });
    }
  };
  await walk(order, 0, undefined, undefined, 0);
  return out;
}

/** A group's print usage: never printed, or printed and not shown (S35). */
async function printUsage(r: PdfReader, ocg: PdfValue): Promise<'never' | 'only' | undefined> {
  if (!isDict(ocg)) return undefined;
  const usage = await r.resolve(ocg.get('Usage'));
  if (!isDict(usage)) return undefined;
  const print = await r.resolve(usage.get('Print'));
  const view = await r.resolve(usage.get('View'));
  const printOff = isDict(print) && pdfNameOf(print.get('PrintState')) === 'OFF';
  const viewOff = isDict(view) && pdfNameOf(view.get('ViewState')) === 'OFF';
  if (printOff) return 'never';
  if (viewOff) return 'only';
  return undefined;
}

/** With the shared object reader (M3-03): the xref decides which object is current. */
async function layersFromReader(
  bytes: Uint8Array,
  inflate: Inflate,
  password: string | undefined,
): Promise<LayerList> {
  const r = await PdfReader.open(bytes, inflate, password === undefined ? {} : { password });
  if (r.encrypted && !r.crypt) return { encrypted: true, layers: [] };
  const root = await r.resolve(r.trailer.get('Root'));
  if (!isDict(root)) throw new Error('no catalog');
  const props = await r.resolve(root.get('OCProperties'));
  if (!isDict(props)) return { encrypted: false, layers: [] };
  const all = await refNums(r, props.get('OCGs'));
  const d = await r.resolve(props.get('D'));
  const config = isDict(d) ? d : new Map<string, PdfValue>();
  const baseOff = pdfNameOf(config.get('BaseState')) === 'OFF';
  const on = new Set(await refNums(r, config.get('ON')));
  const off = new Set(await refNums(r, config.get('OFF')));
  const locked = new Set(await refNums(r, config.get('Locked')));
  const known = new Set(all);
  const placed = (await placeOrder(r, config.get('Order'))).filter((p) => known.has(p.num));
  const listed = new Set(placed.map((p) => p.num));
  for (const num of all) if (!listed.has(num)) placed.push({ num, depth: 0 });
  // A parent that is not a layer of the file (an /Order slip) leaves its children at the top.
  const layers: Layer[] = [];
  const unique = [...new Map(placed.map((p) => [p.num, p])).values()];
  for (const p of unique) {
    const ocg = await r.get(p.num);
    const name = isDict(ocg) ? await r.resolve(ocg.get('Name')) : undefined;
    const print = await printUsage(r, ocg);
    layers.push({
      name: name instanceof PdfString ? name.text() : '',
      on: baseOff ? on.has(p.num) : !off.has(p.num),
      id: p.num,
      ...(p.depth > 0 ? { depth: p.depth } : {}),
      ...(p.parent !== undefined && listed.has(p.parent) ? { parent: p.parent } : {}),
      ...(p.heading !== undefined ? { heading: p.heading } : {}),
      ...(locked.has(p.num) ? { locked: true as const } : {}),
      ...(print ? { print } : {}),
    });
  }
  return { encrypted: false, layers };
}

/** The groups an /OC names: a group, or a membership dictionary's /OCGs. */
async function ocGroups(r: PdfReader, oc: PdfValue | undefined): Promise<number[]> {
  if (!(oc instanceof PdfRef)) return [];
  const v = await r.get(oc);
  if (!isDict(v)) return [];
  if (pdfNameOf(v.get('Type')) !== 'OCMD') return [oc.num];
  const list = v.get('OCGs');
  if (list instanceof PdfRef) return [list.num];
  return Array.isArray(list) ? list.filter((x) => x instanceof PdfRef).map((x) => x.num) : [];
}

/**
 * Markups whose /OC names one of `groups` (M15-05): read from every page's
 * /Annots, each by its /NM, else the stable id both workers give it.
 */
export async function readMarkupLayers(
  bytes: Uint8Array,
  inflate: Inflate,
  groups: ReadonlySet<number>,
  opts: { password?: string } = {},
): Promise<MarkupOc[]> {
  const r = await PdfReader.open(bytes, inflate, opts.password === undefined ? {} : opts);
  if (r.encrypted && !r.crypt) return [];
  const out: MarkupOc[] = [];
  const pages = await r.pages();
  for (let p = 0; p < pages.length; p++) {
    const page = pages[p];
    if (!page) continue;
    const annots = await r.resolve(page.dict.get('Annots'));
    if (!Array.isArray(annots)) continue;
    for (let i = 0; i < annots.length; i++) {
      const item = annots[i];
      const a = await r.resolve(item);
      if (!isDict(a) || !a.has('OC')) continue;
      const list = (await ocGroups(r, a.get('OC'))).filter((g) => groups.has(g));
      if (list.length === 0) continue;
      const nmv = await r.resolve(a.get('NM'));
      const nm =
        nmv instanceof PdfString && nmv.text() !== ''
          ? nmv.text()
          : stableAnnotId(item instanceof PdfRef ? item.num : 0, p, i);
      out.push({ page: p, nm, groups: list });
    }
  }
  return out;
}

/**
 * The document's layers in display order (/D /Order, else /OCGs), with their
 * nesting, headings, locks and print usage. Read with the shared object reader
 * (an encrypted file with `password`, the one it was opened with); files it
 * refuses (a damaged xref, say) fall back to the byte scanner below, which
 * lists names and states only and reads no encrypted file.
 */
export async function readLayers(
  bytes: Uint8Array,
  inflate: Inflate,
  opts: { password?: string } = {},
): Promise<LayerList> {
  try {
    return await layersFromReader(bytes, inflate, opts.password);
  } catch {
    if (isEncrypted(bytes)) return { encrypted: true, layers: [] };
    return scanLayers(bytes, inflate);
  }
}

async function scanLayers(bytes: Uint8Array, inflate: Inflate): Promise<LayerList> {
  const packed = await streamObjects(bytes, inflate);
  const plain = plainIndex(bytes);
  const object = (num: number): string | null => {
    const at = plain.get(num);
    return at === undefined ? (packed.get(num) ?? null) : plainAt(bytes, at);
  };

  // /OCProperties: in a plain catalog, or in a packed one.
  let props: string | null = null;
  const sources = [
    ...indexesOf(bytes, ascii('/OCProperties')).map((i) => latin1(bytes.subarray(i, i + 65536))),
    ...[...packed.values()]
      .filter((t) => t.includes('/OCProperties'))
      .map((t) => t.slice(t.indexOf('/OCProperties'))),
  ];
  for (const text of sources) {
    const ref = /^\/OCProperties\s*(\d+)\s+\d+\s+R/.exec(text);
    const dict = ref?.[1] ? dictAt(object(Number(ref[1])) ?? '', 0) : dictAt(text, 0);
    if (dict?.includes('/OCGs')) props = dict;
  }
  if (!props) return { encrypted: false, layers: [] };

  const all = refsIn(props, 'OCGs');
  const dIndex = props.indexOf('/D');
  const d = dIndex >= 0 ? (dictAt(props, dIndex) ?? '') : '';
  const baseOff = /\/BaseState\s*\/OFF/.test(d);
  const off = new Set(refsIn(d, 'OFF'));
  const on = new Set(refsIn(d, 'ON'));
  // /Order may nest arrays; its refs in reading order, then any OCG it leaves out.
  const orderText = /\/Order\s*\[/.exec(d) ? d.slice(d.indexOf('/Order')) : '';
  let depth = 0;
  let end = orderText.length;
  for (let i = orderText.indexOf('['); i < orderText.length; i++) {
    if (orderText[i] === '[') depth++;
    else if (orderText[i] === ']' && --depth === 0) {
      end = i;
      break;
    }
  }
  const ordered = [...orderText.slice(0, end).matchAll(/(\d+)\s+\d+\s+R/g)].map((m) =>
    Number(m[1]),
  );
  const seq = [...new Set([...ordered.filter((n) => all.includes(n)), ...all])];
  return {
    encrypted: false,
    layers: seq.map((num) => ({
      name: nameOf(object(num) ?? ''),
      on: baseOff ? on.has(num) : !off.has(num),
      id: num,
    })),
  };
}
