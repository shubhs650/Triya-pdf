// Combine Files (M15-09, D-84, ADR-036 decision 5): a new document from pages
// of open documents, PDF files and images, built in the Work worker (rules 1
// and 2) by our own object layer. PDFium's page import cannot do what Combine
// needs: it leaves an annotation's /Parent pointing at the source's object
// numbers (form fields and pop-ups come apart), copies layer groups again for
// every import call, and has no API for the catalog. So each page is copied
// here, with everything it references, into one new file:
//
// - pages keep their content, resources and Triya data; inherited /Resources,
//   /MediaBox, /CropBox and /Rotate are written on the page;
// - annotations follow the options: links always stay, form fields (widgets
//   and their field tree) and comments (every other markup, measurements too)
//   can be dropped; a markup whose /NM another one already has gets a new one
//   (with its Triya data), so each markup stays one markup;
// - form fields: the top-level fields of every file are listed in one
//   /AcroForm; a name an earlier file already uses is renamed (model/combine);
// - layers: Triya markup layers (under the "Markups" heading) with the same
//   name join into one; each file's drawing layers are grouped under a heading
//   with the file's name, with their default states, locks and print usage;
// - bookmarks: one per file at its first page, the file's own bookmarks under
//   it (destinations to pages left out are dropped, named ones made explicit);
// - sheet names (M15-10) are kept as page labels and Triya data.
//
// A page used twice gets its own copy each time (its annotations can't be on
// two pages). The struct tree is not copied (its page keys are dropped).
// Encrypted sources are read with their password (full access only, M4-Q2);
// the result is not encrypted. Pure but for the readers handed in.
import {
  D,
  N,
  PdfName,
  PdfRef,
  PdfStream,
  PdfString,
  isDict,
  nameOf,
  serialize,
  type PdfDict,
  type PdfValue,
} from '../../model/pdf/objects';
import type { PdfReader } from '../../model/pdf/reader';
import { MARKUP_HEADING, placeOrder, type Placed } from '../../model/ocg';
import { fieldRenames, type CombineOptions, type FieldRename } from '../../model/combine';
import {
  hasSheets,
  numberTree,
  pdfDate,
  pieceInfoWith,
  rangesFor,
  storedValue,
  NO_SHEET,
  type SheetName,
} from '../../model/sheetNames';
import { RpcError } from '../../engine/errors';
import type { JobSlice } from './scheduler';

export interface CombinePart {
  reader: PdfReader;
  /** 0-based page indexes in the order they go in (a page may repeat). */
  pages: number[];
  /** The file's name without extension: its bookmark and its layers' heading. */
  title: string;
  /** Each page's sheet name (M15-10), read by the caller; empty when none. */
  sheets?: readonly SheetName[];
}

export interface CombineResult {
  bytes: Uint8Array;
  pageCount: number;
  /** Top-level form fields renamed (part: index in `parts`). */
  renamed: FieldRename[];
}

/** Outline walks stop here (a hostile file never loops or explodes). */
const MAX_DEPTH = 32;
const MAX_OUTLINE_ITEMS = 50_000;
const MAX_NAMES = 100_000;
/** US Letter: the media box of a page that has none anywhere. */
const LETTER = [0, 0, 612, 792];
const INHERITED = ['Resources', 'MediaBox', 'CropBox', 'Rotate'] as const;
/** Page keys not copied: the tree, the annotations (copied apart), beads, struct tree, thumbnail. */
const PAGE_SKIP = new Set(['Type', 'Parent', 'Annots', 'B', 'StructParents', 'Thumb']);

const latin1Bytes = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

// ------------------------------------------------------------------ the new file

/** The new document's objects by number, written as one revision. */
class OutDoc {
  private readonly values: (PdfValue | undefined)[] = [null];

  alloc(): number {
    this.values.push(undefined);
    return this.values.length - 1;
  }

  set(num: number, v: PdfValue): void {
    this.values[num] = v;
  }

  get(num: number): PdfValue | undefined {
    return this.values[num];
  }

  /** `v`, or the object it refers to. */
  deref(v: PdfValue | undefined): PdfValue | undefined {
    return v instanceof PdfRef ? this.get(v.num) : v;
  }

  write(root: number, id: Uint8Array): Uint8Array {
    const chunks: Uint8Array[] = [];
    let pos = 0;
    const push = (b: Uint8Array) => {
      chunks.push(b);
      pos += b.length;
    };
    push(latin1Bytes('%PDF-1.7\n%âãÏÓ\n'));
    const offsets: number[] = [0];
    for (let num = 1; num < this.values.length; num++) {
      offsets.push(pos);
      // Every number is written (null when nothing was put there): no free entries.
      const v = this.values[num] ?? null;
      if (v instanceof PdfStream) {
        const dict = new Map(v.dict);
        dict.set('Length', v.raw.length);
        push(latin1Bytes(`${String(num)} 0 obj\n${serialize(dict)}\nstream\n`));
        push(v.raw);
        push(latin1Bytes('\nendstream\nendobj\n'));
      } else push(latin1Bytes(`${String(num)} 0 obj\n${serialize(v)}\nendobj\n`));
    }
    const xref = pos;
    const rows = offsets.map((o, i) =>
      i === 0 ? '0000000000 65535 f \n' : `${String(o).padStart(10, '0')} 00000 n \n`,
    );
    const hex = [...id].map((b) => b.toString(16).padStart(2, '0')).join('');
    push(
      latin1Bytes(
        `xref\n0 ${String(offsets.length)}\n${rows.join('')}trailer\n` +
          `<< /Size ${String(offsets.length)} /Root ${String(root)} 0 R /ID [<${hex}> <${hex}>] >>\n` +
          `startxref\n${String(xref)}\n%%EOF\n`,
      ),
    );
    const out = new Uint8Array(pos);
    let at = 0;
    for (const c of chunks) {
      out.set(c, at);
      at += c.length;
    }
    return out;
  }
}

// ------------------------------------------------------------------ one source

interface PageRef {
  num: number;
  dict: PdfDict;
}

/** What is known about one source file before its pages are copied. */
class Source {
  readonly reader: PdfReader;
  pages: PageRef[] = [];
  /** Page objects and page-tree nodes: never copied as plain objects. */
  readonly blocked = new Set<number>();
  /** Every annotation object on any page. */
  readonly annotNums = new Set<number>();
  private named: Map<string, PdfValue> | null = null;
  catalog: PdfDict = new Map();

  constructor(reader: PdfReader) {
    this.reader = reader;
  }

  async load(): Promise<void> {
    const r = this.reader;
    const rootRef = r.trailer.get('Root');
    const catalog = await r.resolve(rootRef);
    if (!isDict(catalog)) throw new RpcError('combine-source', 'A source has no catalog');
    this.catalog = catalog;
    if (rootRef instanceof PdfRef) this.blocked.add(rootRef.num);
    this.pages = await r.pages();
    for (const p of this.pages) {
      this.blocked.add(p.num);
      const annots = await r.resolve(p.dict.get('Annots'));
      if (Array.isArray(annots))
        for (const a of annots) if (a instanceof PdfRef) this.annotNums.add(a.num);
      // The page-tree nodes above the page.
      let parent = p.dict.get('Parent');
      for (let d = 0; d < MAX_DEPTH && parent instanceof PdfRef; d++) {
        if (this.blocked.has(parent.num) && d > 0) break;
        this.blocked.add(parent.num);
        const node = await r.get(parent);
        parent = isDict(node) ? node.get('Parent') : undefined;
      }
    }
  }

  /** The page's inherited attributes, from the page up its tree. */
  async inherited(page: PdfDict): Promise<PdfDict> {
    const out: PdfDict = new Map();
    let node: PdfValue | undefined = page;
    for (let d = 0; d <= MAX_DEPTH && isDict(node); d++) {
      for (const key of INHERITED) {
        const v = node.get(key);
        if (!out.has(key) && v !== undefined && v !== null) out.set(key, v);
      }
      node = await this.reader.resolve(node.get('Parent'));
    }
    return out;
  }

  /** A named destination's value (a /Dests entry or the /Names /Dests tree). */
  async namedDest(name: string): Promise<PdfValue | undefined> {
    if (!this.named) {
      const named = new Map<string, PdfValue>();
      const r = this.reader;
      const dests = await r.resolve(this.catalog.get('Dests'));
      if (isDict(dests)) for (const [k, v] of dests) named.set(k, v);
      const names = await r.resolve(this.catalog.get('Names'));
      const tree = isDict(names) ? names.get('Dests') : undefined;
      const seen = new Set<number>();
      const walk = async (v: PdfValue | undefined, depth: number): Promise<void> => {
        if (depth > MAX_DEPTH || named.size > MAX_NAMES) return;
        if (v instanceof PdfRef) {
          if (seen.has(v.num)) return;
          seen.add(v.num);
        }
        const node = await r.resolve(v);
        if (!isDict(node)) return;
        const list = await r.resolve(node.get('Names'));
        if (Array.isArray(list))
          for (let i = 0; i + 1 < list.length; i += 2) {
            const key = list[i];
            if (key instanceof PdfString && !named.has(key.text()))
              named.set(key.text(), list[i + 1] ?? null);
          }
        const kids = await r.resolve(node.get('Kids'));
        if (Array.isArray(kids)) for (const k of kids) await walk(k, depth + 1);
      };
      await walk(tree, 0);
      this.named = named;
    }
    return this.named.get(name);
  }
}

// ------------------------------------------------------------------ copying objects

/**
 * Copies objects of one source into the new file. `shared`: numbers given
 * before (layers every copy of the part shares); `pageMap`: the source pages
 * this copy has, and their new numbers; `allowed`: the annotations it keeps.
 */
class Copier {
  readonly map: Map<number, number>;
  private readonly out: OutDoc;
  private readonly src: Source;
  private readonly shared: Map<number, number>;
  readonly pageMap: Map<number, number>;
  private readonly allowed: ReadonlySet<number>;

  constructor(
    out: OutDoc,
    src: Source,
    shared: Map<number, number>,
    pageMap: Map<number, number>,
    allowed: ReadonlySet<number>,
    own?: Map<number, number>,
  ) {
    this.out = out;
    this.src = src;
    this.shared = shared;
    this.pageMap = pageMap;
    this.allowed = allowed;
    this.map = own ?? new Map<number, number>();
  }

  mapped(num: number): number | undefined {
    return this.shared.get(num) ?? this.pageMap.get(num) ?? this.map.get(num);
  }

  async ref(r: PdfRef): Promise<PdfRef | undefined> {
    const known = this.mapped(r.num);
    if (known !== undefined) return new PdfRef(known);
    if (this.src.blocked.has(r.num)) return undefined;
    if (this.src.annotNums.has(r.num) && !this.allowed.has(r.num)) return undefined;
    const num = this.out.alloc();
    this.map.set(r.num, num);
    const v = await this.src.reader.get(r.num);
    if (v instanceof PdfStream) {
      const dict = await this.dict(v.dict, true);
      this.out.set(num, new PdfStream(dict, this.raw(r.num, v)));
    } else this.out.set(num, (await this.value(v)) ?? null);
    return new PdfRef(num);
  }

  /** A stream's data as stored, decrypted when the source is encrypted. */
  private raw(num: number, s: PdfStream): Uint8Array {
    const r = this.src.reader;
    const crypt = r.crypt;
    if (!crypt) return s.raw;
    const type = nameOf(s.dict.get('Type'));
    if (type === 'XRef' || (type === 'Metadata' && !crypt.info.encryptMetadata)) return s.raw;
    const e = r.xref.get(num);
    return crypt.decryptStream(num, e?.type === 1 ? e.gen : 0, s.raw);
  }

  async value(v: PdfValue | undefined): Promise<PdfValue | undefined> {
    if (v === undefined) return undefined;
    if (v instanceof PdfRef) return this.ref(v);
    if (Array.isArray(v)) {
      const out: PdfValue[] = [];
      for (const x of v) {
        const c = await this.value(x);
        if (c !== undefined) out.push(c);
      }
      return out;
    }
    if (isDict(v)) return this.dict(v);
    if (v instanceof PdfStream) return undefined;
    return v;
  }

  async dict(d: PdfDict, stream = false): Promise<PdfDict> {
    const out: PdfDict = new Map();
    const goTo = nameOf(d.get('S')) === 'GoTo';
    for (const [k, x] of d) {
      if (k === 'StructParent' || k === 'StructParents') continue;
      if (stream && k === 'Length') continue;
      if (k === 'Dest' || (k === 'D' && goTo)) {
        const dest = await this.dest(x);
        if (dest) out.set(k, dest);
        continue;
      }
      const c = await this.value(x);
      if (c !== undefined) out.set(k, c);
    }
    return out;
  }

  /**
   * A destination made explicit and pointed at the new page; undefined when
   * its page was left out (or it can't be read).
   */
  async dest(v: PdfValue | undefined, depth = 0): Promise<PdfValue[] | undefined> {
    if (depth > 4) return undefined;
    let d = await this.src.reader.resolve(v);
    if (d instanceof PdfName) d = await this.src.namedDest(d.name);
    else if (d instanceof PdfString) d = await this.src.namedDest(d.text());
    d = await this.src.reader.resolve(d);
    if (isDict(d)) return this.dest(d.get('D'), depth + 1);
    if (!Array.isArray(d) || d.length === 0) return undefined;
    const [page, ...rest] = d;
    let target: PdfValue;
    if (page instanceof PdfRef) {
      const to = this.pageMap.get(page.num);
      if (to === undefined) return undefined;
      target = new PdfRef(to);
    } else if (typeof page === 'number') {
      // A page index (only valid in a remote go-to): keep as it is.
      target = page;
    } else return undefined;
    const tail: PdfValue[] = [];
    for (const x of rest) {
      const r = await this.src.reader.resolve(x);
      if (r instanceof PdfName || typeof r === 'number' || r === null) tail.push(r);
    }
    return [target, ...tail];
  }
}

// ------------------------------------------------------------------ layers

interface MarkupGroup {
  num: number;
  name: string;
  parent?: number;
  on: boolean;
  locked: boolean;
}

interface PartLayers {
  /** The file's drawing layers, as new references, in /OCGs order. */
  drawing: PdfRef[];
  /** /D /Order for the drawing layers (new references), without the markup heading. */
  order: PdfValue[];
  off: PdfRef[];
  locked: PdfRef[];
  rbGroups: PdfValue[];
}

const textOf = (v: PdfValue | undefined): string => (v instanceof PdfString ? v.text() : '');

async function refsIn(r: PdfReader, v: PdfValue | undefined): Promise<PdfRef[]> {
  const arr = await r.resolve(v);
  return Array.isArray(arr) ? arr.filter((x): x is PdfRef => x instanceof PdfRef) : [];
}

/**
 * Reads the source's layers, joins its markup layers into `groups` (by name
 * under the same parent) and copies its drawing layers, all into `shared`.
 */
async function partLayers(
  src: Source,
  out: OutDoc,
  shared: Map<number, number>,
  groups: MarkupGroup[],
): Promise<PartLayers | null> {
  const r = src.reader;
  const props = await r.resolve(src.catalog.get('OCProperties'));
  if (!isDict(props)) return null;
  const ocgs = await refsIn(r, props.get('OCGs'));
  if (ocgs.length === 0) return null;
  const known = new Set(ocgs.map((x) => x.num));
  const d = await r.resolve(props.get('D'));
  const config = isDict(d) ? d : new Map<string, PdfValue>();
  const baseOff = nameOf(config.get('BaseState')) === 'OFF';
  const onList = new Set((await refsIn(r, config.get('ON'))).map((x) => x.num));
  const offList = new Set((await refsIn(r, config.get('OFF'))).map((x) => x.num));
  const lockedList = new Set((await refsIn(r, config.get('Locked'))).map((x) => x.num));
  const shown = (num: number) => (baseOff ? onList.has(num) : !offList.has(num));
  const placed: Placed[] = (await placeOrder(r, config.get('Order'))).filter((p) =>
    known.has(p.num),
  );
  const markup = new Map(placed.filter((p) => p.heading === MARKUP_HEADING).map((p) => [p.num, p]));
  const copier = new Copier(out, src, shared, new Map(), new Set(), shared);

  // Markup layers: joined by name under the same (joined) parent; parents come first.
  for (const p of markup.values()) {
    const ocg = await r.get(p.num);
    if (!isDict(ocg)) continue;
    const name = textOf(await r.resolve(ocg.get('Name')));
    const parent = p.parent !== undefined ? shared.get(p.parent) : undefined;
    const same = groups.find((g) => g.name === name && g.parent === parent);
    if (same) {
      shared.set(p.num, same.num);
      // Joined: shown when any file shows it.
      same.on ||= shown(p.num);
      continue;
    }
    const num = out.alloc();
    shared.set(p.num, num);
    out.set(num, await copier.dict(ocg));
    groups.push({
      num,
      name,
      ...(parent !== undefined ? { parent } : {}),
      on: shown(p.num),
      locked: lockedList.has(p.num),
    });
  }

  // Drawing layers: copied once for every copy of this part's pages.
  const drawing: PdfRef[] = [];
  for (const g of ocgs) {
    if (markup.has(g.num)) continue;
    const ref = await copier.ref(g);
    if (ref) drawing.push(ref);
  }
  const drawingNums = new Set(drawing.map((x) => x.num));
  const listed = new Set<number>();
  const mapOrder = async (v: PdfValue | undefined, depth: number): Promise<PdfValue[]> => {
    const arr = await r.resolve(v);
    if (!Array.isArray(arr) || depth > MAX_DEPTH) return [];
    const items: PdfValue[] = [];
    let start = 0;
    const first = await r.resolve(arr[0]);
    if (first instanceof PdfString) {
      // A heading: the markup layers' one is left out (they are joined apart).
      if (first.text() === MARKUP_HEADING) return [];
      items.push(new PdfString(first.bytes));
      start = 1;
    }
    for (const x of arr.slice(start)) {
      const t = await r.resolve(x);
      if (Array.isArray(t)) {
        const inner = await mapOrder(x, depth + 1);
        const titled = inner[0] instanceof PdfString;
        if (inner.length > (titled ? 1 : 0)) items.push(inner);
        continue;
      }
      if (!(x instanceof PdfRef)) continue;
      const to = shared.get(x.num);
      if (to === undefined || !drawingNums.has(to) || listed.has(to)) continue;
      listed.add(to);
      items.push(new PdfRef(to));
    }
    return items;
  };
  const order = await mapOrder(config.get('Order'), 0);
  // A titled top array is the file's own heading: its items join the file's group.
  const flat = order[0] instanceof PdfString ? [order] : order;
  for (const ref of drawing) if (!listed.has(ref.num)) flat.push(ref);

  const rbGroups: PdfValue[] = [];
  const rb = await r.resolve(config.get('RBGroups'));
  if (Array.isArray(rb))
    for (const g of rb) {
      const list = (await refsIn(r, g))
        .map((x) => shared.get(x.num))
        .filter((n): n is number => n !== undefined && drawingNums.has(n))
        .map((n) => new PdfRef(n));
      if (list.length > 1) rbGroups.push(list);
    }
  const byNew = (pred: (num: number) => boolean) =>
    ocgs
      .filter((g) => !markup.has(g.num) && pred(g.num))
      .map((g) => shared.get(g.num))
      .filter((n): n is number => n !== undefined)
      .map((n) => new PdfRef(n));
  return {
    drawing,
    order: flat,
    off: byNew((n) => !shown(n)),
    locked: byNew((n) => lockedList.has(n)),
    rbGroups,
  };
}

/** /D /Order for the joined markup layers: one "Markups" heading, sub-layers after their parent. */
function markupOrder(groups: readonly MarkupGroup[]): PdfValue[] {
  const level = (parent: number | undefined): PdfValue[] => {
    const items: PdfValue[] = [];
    for (const g of groups.filter((x) => x.parent === parent)) {
      items.push(new PdfRef(g.num));
      const kids = level(g.num);
      if (kids.length) items.push(kids);
    }
    return items;
  };
  return [PdfString.of(MARKUP_HEADING), ...level(undefined)];
}

/** A group with /Usage for print or view gets a usage event in /D /AS (as Ctrl+S writes them). */
function usageEvents(out: OutDoc, refs: readonly PdfRef[]): PdfValue[] {
  const used = refs.filter((ref) => {
    const g = out.get(ref.num);
    const usage = isDict(g) ? out.deref(g.get('Usage')) : undefined;
    return isDict(usage) && (usage.has('Print') || usage.has('View'));
  });
  if (used.length === 0) return [];
  return ['Print', 'View'].map((event) =>
    D({ Event: N(event), OCGs: [...used], Category: [N(event)] }),
  );
}

// ------------------------------------------------------------------ bookmarks

interface OutlineNode {
  title: PdfString;
  dest?: PdfValue[];
  action?: PdfValue;
  color?: PdfValue;
  style?: number;
  open: boolean;
  kids: OutlineNode[];
}

async function readOutline(src: Source, copier: Copier): Promise<OutlineNode[]> {
  const r = src.reader;
  const root = await r.resolve(src.catalog.get('Outlines'));
  if (!isDict(root)) return [];
  const seen = new Set<number>();
  let count = 0;
  const level = async (first: PdfValue | undefined, depth: number): Promise<OutlineNode[]> => {
    const out: OutlineNode[] = [];
    let at = first;
    while (at instanceof PdfRef && depth <= MAX_DEPTH && count < MAX_OUTLINE_ITEMS) {
      if (seen.has(at.num)) break;
      seen.add(at.num);
      count++;
      const item = await r.get(at);
      if (!isDict(item)) break;
      const kids = await level(item.get('First'), depth + 1);
      let dest: PdfValue[] | undefined;
      let action: PdfValue | undefined;
      if (item.has('Dest')) dest = await copier.dest(item.get('Dest'));
      else {
        const a = await r.resolve(item.get('A'));
        const kind = isDict(a) ? nameOf(a.get('S')) : undefined;
        if (isDict(a) && kind === 'GoTo') dest = await copier.dest(a.get('D'));
        else if (isDict(a) && kind !== 'JavaScript' && kind !== 'Launch')
          action = await copier.value(a);
      }
      if (dest || action || kids.length) {
        const c = await r.resolve(item.get('C'));
        const f = await r.resolve(item.get('F'));
        const n = await r.resolve(item.get('Count'));
        const title = await r.resolve(item.get('Title'));
        out.push({
          title: title instanceof PdfString ? new PdfString(title.bytes) : PdfString.of(''),
          ...(dest ? { dest } : {}),
          ...(action !== undefined ? { action } : {}),
          ...(Array.isArray(c) ? { color: c } : {}),
          ...(typeof f === 'number' ? { style: f } : {}),
          open: typeof n === 'number' && n > 0,
          kids,
        });
      }
      at = item.get('Next');
    }
    return out;
  };
  return level(root.get('First'), 0);
}

/** Items shown when each open item is expanded (the /Count of an open item). */
function visible(nodes: readonly OutlineNode[]): number {
  return nodes.reduce((n, k) => n + 1 + (k.open ? visible(k.kids) : 0), 0);
}

/** Writes `nodes` under `parent`; returns the first and last numbers. */
function writeOutline(out: OutDoc, nodes: readonly OutlineNode[], parent: number): number[] {
  const nums = nodes.map(() => out.alloc());
  nodes.forEach((node, i) => {
    const num = nums[i] ?? 0;
    const d: PdfDict = new Map<string, PdfValue>([
      ['Title', node.title],
      ['Parent', new PdfRef(parent)],
    ]);
    const prev = nums[i - 1];
    const next = nums[i + 1];
    if (prev !== undefined) d.set('Prev', new PdfRef(prev));
    if (next !== undefined) d.set('Next', new PdfRef(next));
    if (node.dest) d.set('Dest', node.dest);
    else if (node.action !== undefined) d.set('A', node.action);
    if (node.color !== undefined) d.set('C', node.color);
    if (node.style !== undefined) d.set('F', node.style);
    if (node.kids.length) {
      const kids = writeOutline(out, node.kids, num);
      d.set('First', new PdfRef(kids[0] ?? 0));
      d.set('Last', new PdfRef(kids.at(-1) ?? 0));
      d.set('Count', node.open ? visible(node.kids) : -node.kids.length);
    }
    out.set(num, d);
  });
  return nums;
}

// ------------------------------------------------------------------ form fields

/** The top-level field above a widget (the widget itself when it is one), in the new file. */
function rootField(out: OutDoc, widget: number): number | null {
  let num = widget;
  for (let d = 0; d < MAX_DEPTH; d++) {
    const node = out.get(num);
    if (!isDict(node)) return null;
    const parent = node.get('Parent');
    if (!(parent instanceof PdfRef) || !isDict(out.get(parent.num))) {
      return node.has('T') || node.has('FT') || num !== widget ? num : null;
    }
    num = parent.num;
  }
  return null;
}

/** Each resource category of `from` joins `into`'s (a name already there keeps its first entry). */
function mergeResources(out: OutDoc, into: PdfDict, from: PdfValue | undefined): void {
  const src = out.deref(from);
  if (!isDict(src)) return;
  for (const [cat, v] of src) {
    const entries = out.deref(v);
    if (!isDict(entries)) continue;
    const have = out.deref(into.get(cat));
    const merged: PdfDict = isDict(have) ? new Map(have) : new Map<string, PdfValue>();
    for (const [name, x] of entries) if (!merged.has(name)) merged.set(name, x);
    into.set(cat, merged);
  }
}

// ------------------------------------------------------------------ Triya data with a new /NM

/** Renames keys `renames` names (old /NM → new) in the page's Triya data (measurements, authors). */
function renameNmKeys(out: OutDoc, page: PdfDict, renames: ReadonlyMap<string, string>): void {
  const piece = out.deref(page.get('PieceInfo'));
  const app = isDict(piece) ? out.deref(piece.get('TriyaPDF')) : undefined;
  const priv = isDict(app) ? out.deref(app.get('Private')) : undefined;
  if (!isDict(priv)) return;
  for (const v of priv.values()) {
    const d = out.deref(v);
    if (!isDict(d)) continue;
    for (const [from, to] of renames) {
      const entry = d.get(from);
      if (entry !== undefined && !d.has(to)) d.set(to, entry);
    }
  }
}

// ------------------------------------------------------------------ the job

/** Kept whatever the options: links. */
const ALWAYS_KEPT = new Set(['Link']);

function keepsAnnot(a: PdfDict, opts: CombineOptions): boolean {
  const subtype = nameOf(a.get('Subtype'));
  if (subtype && ALWAYS_KEPT.has(subtype)) return true;
  if (subtype === 'Widget') return opts.fields;
  return opts.comments;
}

export async function combine(
  parts: readonly CombinePart[],
  opts: CombineOptions,
  slice: JobSlice,
  progress: (p: { done: number; total: number }) => void,
  env: { now?: Date; id?: Uint8Array; newNm?: () => string } = {},
): Promise<CombineResult> {
  const total = parts.reduce((n, p) => n + p.pages.length, 0);
  if (total === 0) throw new RpcError('pages-empty', 'No pages given');
  const now = env.now ?? new Date();
  const id = env.id ?? crypto.getRandomValues(new Uint8Array(16));
  const newNm = env.newNm ?? (() => crypto.randomUUID());
  const out = new OutDoc();
  const catalogNum = out.alloc();
  const pagesNum = out.alloc();
  const kids: PdfRef[] = [];
  const groups: MarkupGroup[] = [];
  const layers: PartLayers[] = [];
  const titles: string[] = [];
  const sheets: SheetName[] = [];
  const nms = new Set<string>();
  /** Each copy's top-level fields (new numbers) and the part it belongs to. */
  const fieldCopies: { part: number; roots: number[] }[] = [];
  const outline: OutlineNode[] = [];
  const acroForm: PdfDict = new Map();
  const dr: PdfDict = new Map();
  let done = 0;

  for (let pi = 0; pi < parts.length; pi++) {
    const part = parts[pi];
    if (!part) continue;
    await slice.checkpoint();
    const src = new Source(part.reader);
    await src.load();
    for (const p of part.pages)
      if (!Number.isInteger(p) || p < 0 || p >= src.pages.length)
        throw new RpcError('pages-range', 'A page is out of range');
    const shared = new Map<number, number>();
    const lay = await partLayers(src, out, shared, groups);
    if (lay) {
      layers.push(lay);
      titles.push(part.title);
    }

    // Copies: the first use of each page, then the second, … (a repeated page gets its own).
    const rounds: { index: number; at: number }[][] = [];
    const uses = new Map<number, number>();
    part.pages.forEach((index, at) => {
      const k = uses.get(index) ?? 0;
      uses.set(index, k + 1);
      (rounds[k] ??= []).push({ index, at });
    });
    const outPages = new Array<number>(part.pages.length);
    for (let i = 0; i < part.pages.length; i++) outPages[i] = out.alloc();
    let firstCopier: Copier | null = null;

    for (const round of rounds) {
      const pageMap = new Map<number, number>();
      const allowed = new Set<number>();
      const keep = new Map<number, PdfValue[]>();
      for (const { index, at } of round) {
        const page = src.pages[index];
        if (!page) continue;
        pageMap.set(page.num, outPages[at] ?? 0);
        const annots = await part.reader.resolve(page.dict.get('Annots'));
        const kept: PdfValue[] = [];
        if (Array.isArray(annots))
          for (const a of annots) {
            const dict = await part.reader.resolve(a);
            if (!isDict(dict) || !keepsAnnot(dict, opts)) continue;
            if (a instanceof PdfRef) allowed.add(a.num);
            kept.push(a);
          }
        keep.set(at, kept);
      }
      const copier = new Copier(out, src, shared, pageMap, allowed);
      firstCopier ??= copier;
      const roots: number[] = [];
      for (const { index, at } of round) {
        const page = src.pages[index];
        const num = outPages[at];
        if (!page || num === undefined) continue;
        const dict: PdfDict = new Map<string, PdfValue>([['Type', N('Page')]]);
        const inherited = await src.inherited(page.dict);
        for (const [k, v] of [...page.dict, ...inherited]) {
          if (PAGE_SKIP.has(k) || dict.has(k)) continue;
          const c = await copier.value(v);
          if (c !== undefined) dict.set(k, c);
        }
        if (!dict.has('MediaBox')) dict.set('MediaBox', [...LETTER]);
        dict.set('Parent', new PdfRef(pagesNum));
        const annots: PdfValue[] = [];
        const renames = new Map<string, string>();
        for (const a of keep.get(at) ?? []) {
          const c = await copier.value(a);
          if (c === undefined) continue;
          annots.push(c);
          const ad = out.deref(c);
          if (!isDict(ad)) continue;
          const nm = ad.get('NM');
          if (nm instanceof PdfString && nm.text() !== '') {
            const text = nm.text();
            if (nms.has(text)) {
              const fresh = newNm();
              ad.set('NM', PdfString.of(fresh));
              renames.set(text, fresh);
              nms.add(fresh);
            } else nms.add(text);
          }
          if (nameOf(ad.get('Subtype')) === 'Widget' && c instanceof PdfRef) {
            const root = rootField(out, c.num);
            if (root !== null && !roots.includes(root)) roots.push(root);
          }
        }
        if (annots.length) dict.set('Annots', annots);
        if (renames.size) renameNmKeys(out, dict, renames);
        out.set(num, dict);
        sheets[done] = part.sheets?.[index] ?? NO_SHEET;
        kids[done] = new PdfRef(num);
        done++;
        if (done % 10 === 0) {
          progress({ done, total });
          await slice.checkpoint();
        }
      }
      if (roots.length) fieldCopies.push({ part: pi, roots });
    }

    // The file's form resources, its bookmarks.
    const copier = firstCopier;
    if (!copier) continue;
    if (opts.fields) {
      const form = await part.reader.resolve(src.catalog.get('AcroForm'));
      if (isDict(form) && fieldCopies.some((f) => f.part === pi)) {
        mergeResources(out, dr, await copier.value(form.get('DR')));
        const da = await part.reader.resolve(form.get('DA'));
        if (da instanceof PdfString && !acroForm.has('DA')) acroForm.set('DA', da);
        if ((await part.reader.resolve(form.get('NeedAppearances'))) === true)
          acroForm.set('NeedAppearances', true);
        const sig = await part.reader.resolve(form.get('SigFlags'));
        if (typeof sig === 'number')
          acroForm.set('SigFlags', ((acroForm.get('SigFlags') as number | undefined) ?? 0) | sig);
      }
    }
    if (opts.bookmarks) {
      const first = outPages[0];
      outline.push({
        title: PdfString.of(part.title),
        ...(first !== undefined ? { dest: [new PdfRef(first), N('Fit')] } : {}),
        open: false,
        kids: await readOutline(src, copier),
      });
    }
  }
  progress({ done, total });
  await slice.checkpoint();

  // Pages.
  out.set(pagesNum, D({ Type: N('Pages'), Kids: kids, Count: kids.length }));
  const catalog: PdfDict = D({ Type: N('Catalog'), Pages: new PdfRef(pagesNum) });

  // Form fields, renamed where an earlier copy uses the name.
  const renamed: FieldRename[] = [];
  if (opts.fields && fieldCopies.length) {
    const names = fieldCopies.map((f) =>
      f.roots.map((n) => {
        const d = out.get(n);
        return isDict(d) ? textOf(d.get('T')) : '';
      }),
    );
    for (const r of fieldRenames(names)) {
      const copy = fieldCopies[r.part];
      if (!copy) continue;
      for (const n of copy.roots) {
        const d = out.get(n);
        if (isDict(d) && textOf(d.get('T')) === r.from) d.set('T', PdfString.of(r.to));
      }
      renamed.push({ part: copy.part, from: r.from, to: r.to });
    }
    const fields = fieldCopies.flatMap((f) => f.roots).map((n) => new PdfRef(n));
    acroForm.set('Fields', fields);
    if (dr.size) acroForm.set('DR', dr);
    const formNum = out.alloc();
    out.set(formNum, acroForm);
    catalog.set('AcroForm', new PdfRef(formNum));
  }

  // Layers: each file's drawing layers under its name, then the joined markup layers.
  const allOcgs = [...layers.flatMap((l) => l.drawing), ...groups.map((g) => new PdfRef(g.num))];
  if (allOcgs.length) {
    const order: PdfValue[] = [];
    layers.forEach((l, i) => {
      if (l.order.length) order.push([PdfString.of(titles[i] ?? ''), ...l.order]);
    });
    if (groups.length) order.push(markupOrder(groups));
    const config: PdfDict = D({ BaseState: N('ON'), Order: order });
    const off = [
      ...layers.flatMap((l) => l.off),
      ...groups.filter((g) => !g.on).map((g) => new PdfRef(g.num)),
    ];
    if (off.length) config.set('OFF', off);
    const locked = [
      ...layers.flatMap((l) => l.locked),
      ...groups.filter((g) => g.locked).map((g) => new PdfRef(g.num)),
    ];
    if (locked.length) config.set('Locked', locked);
    const rb = layers.flatMap((l) => l.rbGroups);
    if (rb.length) config.set('RBGroups', rb);
    const as = usageEvents(out, allOcgs);
    if (as.length) config.set('AS', as);
    catalog.set('OCProperties', D({ OCGs: allOcgs, D: config }));
  }

  // Bookmarks.
  if (outline.length) {
    const rootNum = out.alloc();
    const items = writeOutline(out, outline, rootNum);
    out.set(
      rootNum,
      D({
        Type: N('Outlines'),
        First: new PdfRef(items[0] ?? 0),
        Last: new PdfRef(items.at(-1) ?? 0),
        Count: visible(outline),
      }),
    );
    catalog.set('Outlines', new PdfRef(rootNum));
  }

  // Sheet names (M15-10): page labels for the numbers, Triya data for the titles.
  if (hasSheets(sheets)) {
    if (sheets.some((s) => s.number !== ''))
      catalog.set('PageLabels', numberTree(rangesFor(sheets.map((s) => s.number))));
    const piece = pieceInfoWith(undefined, storedValue(sheets), pdfDate(now));
    if (piece) catalog.set('PieceInfo', piece);
  }

  out.set(catalogNum, catalog);
  return { bytes: out.write(catalogNum, id), pageCount: total, renamed };
}
