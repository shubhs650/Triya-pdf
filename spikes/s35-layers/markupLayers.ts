// Spike S35 (M15-01, D-81): markups put on layers of the user's, written as one
// incremental update over a saved file. What M15-05 will write, in the form
// S35 found every viewer honours:
//
//  1. Each markup layer is an optional content group (/Type /OCG), listed in
//     /OCProperties /OCGs; the markup layers sit under one heading in /D /Order
//     (an array that starts with a label string), after the drawing's layers.
//     Off layers go in /OFF, locked ones in /Locked, print usage in /Usage
//     with a print and a view event in /AS (never printed: /Print only, so
//     the screen still follows /D in PDFium, which reads /Usage first).
//  2. The markup points to its layer with /OC (ISO 32000-1 §12.5.2): Acrobat,
//     pdf.js and Poppler honour it, and other editors keep it.
//  3. Its appearance stream's content is wrapped in `/OC /<name> BDC … EMC`,
//     with the group in the form's /Properties: PDFium (the app's engine and
//     the Chrome/Edge viewer) ignores an annotation's /OC and hides only
//     marked content (S35 matrix: annotation /OC alone is drawn by PDFium; the
//     form's own /OC is honoured by nobody; the wrapped appearance by all).
//
// A sub-layer can mark its markups with its own group (as CAD sub-layers do)
// or with a membership dictionary (/OCMD, /P /AllOn [parent child]) so that
// hiding the parent also hides it in every viewer; the pack carries both.
/* eslint-disable @typescript-eslint/no-non-null-assertion -- corpus and pack entries known to exist (spike code) */
import { deflateSync } from 'node:zlib';
import {
  N,
  PdfRef,
  PdfStream,
  PdfString,
  isDict,
  nameOf,
  serialize,
  type PdfDict,
  type PdfValue,
} from '../../src/model/pdf/objects.ts';
import { PdfReader } from '../../src/model/pdf/reader.ts';
import { concatBytes, encodeLatin1 } from '../../src/workers/render/save/bytes.ts';
import {
  saveBaseOf,
  trailerIds,
  trailerRef,
  writeXrefSection,
} from '../../src/workers/render/save/xref.ts';

export interface MarkupLayer {
  key: string;
  name: string;
  on: boolean;
  print?: 'never' | 'only';
  locked?: boolean;
  /** Members: own group (as CAD sub-layers) or an /OCMD AllOn of the parent and itself. */
  membership?: 'own' | 'all-on';
  children?: MarkupLayer[];
}

export interface Placed {
  /** /NM of the markup. */
  nm: string;
  /** Layer key. */
  layer: string;
}

export interface LayerWriteResult {
  bytes: Uint8Array;
  /** Layer key → the group's object number (and the membership dictionary, if any). */
  groups: Record<string, { ocg: number; ocmd?: number; parent?: string }>;
  /** Markups put on a layer, and how many appearance streams were wrapped. */
  placed: number;
  wrapped: number;
  /** /NM of the markups asked for but not found. */
  missing: string[];
  updateBytes: number;
}

const flat = (ls: readonly MarkupLayer[], parent?: string): (MarkupLayer & { parent?: string })[] =>
  ls.flatMap((l) => [{ ...l, ...(parent ? { parent } : {}) }, ...flat(l.children ?? [], l.key)]);

const isRef = (v: PdfValue | undefined): v is PdfRef => v instanceof PdfRef;

/**
 * `bytes` plus one update: the markup layers, under `heading`, and each markup
 * of `placed` on its layer. `wrap: false` writes /OC only (for the matrix).
 */
export async function addMarkupLayers(
  bytes: Uint8Array,
  heading: string,
  layers: readonly MarkupLayer[],
  placed: readonly Placed[],
  opts: { wrap: boolean } = { wrap: true },
): Promise<LayerWriteResult> {
  const r = await PdfReader.open(bytes);
  if (r.encrypted) throw new Error('spike: encrypted files are not written here');
  const base = saveBaseOf(bytes);
  let next = base.size;
  const out = new Map<number, Uint8Array>();
  const put = (num: number, value: PdfValue): void => {
    out.set(num, encodeLatin1(`${String(num)} 0 obj\n${serialize(value)}\nendobj\n`));
  };
  const putStream = (num: number, dict: PdfDict, data: Uint8Array): void => {
    const z = new Uint8Array(deflateSync(data));
    const d = new Map(dict);
    d.delete('DecodeParms');
    d.set('Filter', N('FlateDecode'));
    d.set('Length', z.length);
    out.set(
      num,
      concatBytes([
        encodeLatin1(`${String(num)} 0 obj\n${serialize(d)}\nstream\n`),
        z,
        encodeLatin1('\nendstream\nendobj\n'),
      ]),
    );
  };

  // 1. Groups (and membership dictionaries).
  const all = flat(layers);
  const groups: LayerWriteResult['groups'] = {};
  for (const l of all) {
    const ocg = next++;
    const usage =
      // Never printed: /Print only, so the screen follows /D and stays switchable
      // (PDFium reads a /View usage before /D).
      l.print === 'never'
        ? new Map<string, PdfValue>([['Print', new Map([['PrintState', N('OFF')]])]])
        : l.print === 'only'
          ? new Map<string, PdfValue>([
              ['Print', new Map([['PrintState', N('ON')]])],
              ['View', new Map([['ViewState', N('OFF')]])],
            ])
          : null;
    put(
      ocg,
      new Map<string, PdfValue>([
        ['Type', N('OCG')],
        ['Name', PdfString.of(l.name)],
        ['Intent', N('View')],
        ...(usage ? [['Usage', usage] as [string, PdfValue]] : []),
      ]),
    );
    groups[l.key] = { ocg, ...(l.parent ? { parent: l.parent } : {}) };
  }
  for (const l of all)
    if (l.membership === 'all-on' && l.parent) {
      const ocmd = next++;
      put(
        ocmd,
        new Map<string, PdfValue>([
          ['Type', N('OCMD')],
          ['OCGs', [new PdfRef(groups[l.parent]!.ocg, 0), new PdfRef(groups[l.key]!.ocg, 0)]],
          ['P', N('AllOn')],
        ]),
      );
      groups[l.key]!.ocmd = ocmd;
    }
  const ref = (key: string): PdfRef => new PdfRef(groups[key]!.ocg, 0);
  const memberRef = (key: string): PdfRef => new PdfRef(groups[key]!.ocmd ?? groups[key]!.ocg, 0);

  // 2. The catalog's /OCProperties: the file's own layers kept, ours added.
  const rootRef = r.trailer.get('Root') as PdfRef;
  const root = new Map((await r.get(rootRef)) as PdfDict);
  const props = await r.resolve(root.get('OCProperties'));
  const oldProps: PdfDict = isDict(props) ? props : new Map<string, PdfValue>();
  const oldD = await r.resolve(oldProps.get('D'));
  const d: PdfDict = new Map(isDict(oldD) ? oldD : []);
  const arr = async (v: PdfValue | undefined): Promise<PdfValue[]> => {
    const x = await r.resolve(v);
    return Array.isArray(x) ? [...x] : [];
  };
  const ocgs = [...(await arr(oldProps.get('OCGs'))), ...all.map((l) => ref(l.key))];
  const order = (ls: readonly MarkupLayer[]): PdfValue[] =>
    ls.flatMap((l) => (l.children?.length ? [ref(l.key), order(l.children)] : [ref(l.key)]));
  d.set('Order', [...(await arr(d.get('Order'))), [PdfString.of(heading), ...order(layers)]]);
  if (nameOf(d.get('BaseState')) === 'OFF')
    d.set('ON', [...(await arr(d.get('ON'))), ...all.filter((l) => l.on).map((l) => ref(l.key))]);
  else
    d.set('OFF', [
      ...(await arr(d.get('OFF'))),
      ...all.filter((l) => !l.on).map((l) => ref(l.key)),
    ]);
  const locked = all.filter((l) => l.locked).map((l) => ref(l.key));
  if (locked.length) d.set('Locked', [...(await arr(d.get('Locked'))), ...locked]);
  const used = all.filter((l) => l.print).map((l) => ref(l.key));
  if (used.length) {
    const as = await arr(d.get('AS'));
    for (const event of ['Print', 'View'])
      as.push(
        new Map<string, PdfValue>([
          ['Event', N(event)],
          ['OCGs', used],
          ['Category', [N(event)]],
        ]),
      );
    d.set('AS', as);
  }
  const nextProps = new Map(oldProps);
  nextProps.set('OCGs', ocgs);
  nextProps.set('D', d);
  root.set('OCProperties', nextProps);
  put(rootRef.num, root);

  // 3. The markups.
  const want = new Map(placed.map((p) => [p.nm, p.layer]));
  const found = new Set<string>();
  let wrapped = 0;
  for (const page of await r.pages()) {
    const annots = await arr(page.dict.get('Annots'));
    for (const a of annots) {
      if (!isRef(a)) continue;
      const dict = await r.get(a);
      if (!isDict(dict)) continue;
      const nmv = dict.get('NM');
      const nm = nmv instanceof PdfString ? nmv.text() : undefined;
      const layer = nm !== undefined ? want.get(nm) : undefined;
      if (!layer || !nm) continue;
      found.add(nm);
      const annot = new Map(dict);
      annot.set('OC', memberRef(layer));
      put(a.num, annot);
      // Its pop-up follows it (Acrobat lists a pop-up apart from its markup).
      const popup = dict.get('Popup');
      if (isRef(popup)) {
        const p = await r.get(popup);
        if (isDict(p)) {
          const pd = new Map(p);
          pd.set('OC', memberRef(layer));
          put(popup.num, pd);
        }
      }
      if (!opts.wrap) continue;
      const ap = await r.resolve(dict.get('AP'));
      if (!isDict(ap)) continue;
      for (const key of ['N', 'R', 'D']) {
        const entry = ap.get(key);
        const streams: PdfRef[] = [];
        if (isRef(entry)) {
          const v = await r.get(entry);
          if (v instanceof PdfStream) streams.push(entry);
          else if (isDict(v)) for (const s of v.values()) if (isRef(s)) streams.push(s);
        } else if (isDict(entry)) for (const s of entry.values()) if (isRef(s)) streams.push(s);
        for (const s of streams) {
          if (out.has(s.num)) continue;
          const form = await r.get(s);
          if (!(form instanceof PdfStream)) continue;
          const data = await r.decode(form);
          const res = await r.resolve(form.dict.get('Resources'));
          const resources: PdfDict = new Map(isDict(res) ? res : []);
          const propsDict = await r.resolve(resources.get('Properties'));
          const nextP: PdfDict = new Map(isDict(propsDict) ? propsDict : []);
          nextP.set('TriyaL', memberRef(layer));
          resources.set('Properties', nextP);
          const fd = new Map(form.dict);
          fd.set('Resources', resources);
          putStream(
            s.num,
            fd,
            concatBytes([encodeLatin1('/OC /TriyaL BDC\n'), data, encodeLatin1('\nEMC\n')]),
          );
          wrapped++;
        }
      }
    }
  }

  // 4. The update.
  const eol = base.endsWithEol ? '' : '\n';
  const nums = [...out.keys()].sort((a, b) => a - b);
  const parts: Uint8Array[] = [encodeLatin1(eol)];
  const offsets = new Map<number, [number, number]>();
  let at = bytes.length + eol.length;
  for (const n of nums) {
    const b = out.get(n)!;
    offsets.set(n, [at, 0]);
    parts.push(b);
    at += b.length;
  }
  const info = trailerRef(base.trailer, 'Info');
  const ids = trailerIds(base.trailer);
  const common =
    `/Root ${String(rootRef.num)} ${String(rootRef.gen)} R` +
    (info ? ` /Info ${info}` : '') +
    (ids ? ` /ID [${ids[0]}${ids[1]}]` : '') +
    ` /Prev ${String(base.startxref)}`;
  const xref = writeXrefSection(base.kind, at, offsets, Math.max(next, base.size), common);
  const update = concatBytes([...parts, xref.bytes]);
  return {
    bytes: concatBytes([bytes, update]),
    groups,
    placed: found.size,
    wrapped,
    missing: [...want.keys()].filter((k) => !found.has(k)),
    updateBytes: update.length,
  };
}
