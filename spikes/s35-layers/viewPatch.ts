// Spike S35 (M15-01, D-80): the layer patch, grown from the comparison's
// `layerPatch` (src/workers/shared/layerCopy.ts) into what M15-03 needs:
//
//  - auto states: a screen copy drops /AS (an automatic view state would
//    override the switches, as today); a print copy keeps only its print
//    events, so a layer the file marks never-print stays out of print whatever
//    is shown; "Save as file's default" keeps /AS whole, so other viewers keep
//    printing it as the file says;
//  - /Usage: PDFium reads a group's /Usage before /D (a /View /ViewState
//    decides the screen, a /Print /PrintState the print, whatever /D says;
//    found by S36 and checked here). So a screen copy drops /View from the
//    usage of every group it switches, and a print copy writes each switched
//    group's /PrintState as shown (OFF for a layer the file never prints);
//    "Save as file's default" leaves /Usage alone (it is the file's intent);
//  - encrypted files: the reader decrypts with the document's password, and
//    the rewritten object's strings (/Name, /Order labels) are encrypted again
//    with that object's key; the new trailer keeps /Encrypt (without it a
//    reader would take the file as plain).
//
// The bytes it appends are one object (the one holding /D) and an xref
// section, as before. Never changes the user's file.
import {
  N,
  PdfRef,
  isDict,
  nameOf,
  serialize,
  type PdfDict,
  type PdfValue,
} from '../../src/model/pdf/objects.ts';
import { PdfReader, type Inflate } from '../../src/model/pdf/reader.ts';
import type { LayerStates } from '../../src/workers/shared/layerCopy.ts';
import { LayerCopyError } from '../../src/workers/shared/layerCopy.ts';
import { concatBytes, encodeLatin1 } from '../../src/workers/render/save/bytes.ts';
import {
  saveBaseOf,
  trailerIds,
  trailerRef,
  writeXrefSection,
} from '../../src/workers/render/save/xref.ts';

export type AutoStates = 'drop' | 'print' | 'keep';

export interface ViewPatchOpts {
  /** The password the document was opened with (encrypted files). */
  password?: string;
  /** What happens to /D /AS: drop (screen copy), keep print events (print copy), keep (file's default). */
  auto: AutoStates;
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

/** The current default states of a file's layers (object number → shown), and its groups. */
export async function defaultStates(
  r: PdfReader,
): Promise<{ ocgs: PdfRef[]; shown: Map<number, boolean> } | null> {
  const rootRef = r.trailer.get('Root');
  const root = rootRef instanceof PdfRef ? await r.get(rootRef) : undefined;
  if (!isDict(root)) return null;
  const props = await r.resolve(root.get('OCProperties'));
  if (!isDict(props)) return null;
  const ocgs = await refsOf(r, props.get('OCGs'));
  const d = await r.resolve(props.get('D'));
  const config = isDict(d) ? d : new Map<string, PdfValue>();
  const baseOff = nameOf(config.get('BaseState')) === 'OFF';
  const on = new Set((await refsOf(r, config.get('ON'))).map((x) => x.num));
  const off = new Set((await refsOf(r, config.get('OFF'))).map((x) => x.num));
  const shown = new Map<number, boolean>();
  for (const g of ocgs) shown.set(g.num, baseOff ? on.has(g.num) : !off.has(g.num));
  return { ocgs, shown };
}

/** The update that makes `states` the document's default layers; bytes to append to `bytes`. */
export async function viewPatch(
  bytes: Uint8Array,
  states: LayerStates,
  inflate: Inflate,
  opts: ViewPatchOpts,
): Promise<Uint8Array<ArrayBuffer>> {
  let r: PdfReader;
  try {
    r = await PdfReader.open(bytes, inflate, { password: opts.password ?? '' });
  } catch {
    throw new LayerCopyError('layers-damaged', 'The file could not be read');
  }
  if (r.encrypted && !r.crypt)
    throw new LayerCopyError('layers-encrypted', 'The file is encrypted with an unknown handler');
  const rootRef = r.trailer.get('Root');
  const root = rootRef instanceof PdfRef ? await r.get(rootRef) : undefined;
  if (!(rootRef instanceof PdfRef) || !isDict(root))
    throw new LayerCopyError('layers-damaged', 'The file has no catalog');
  const propsVal = root.get('OCProperties');
  const props = await r.resolve(propsVal);
  if (!isDict(props)) throw new LayerCopyError('layers-none', 'The file has no layers');
  const ocgs = await refsOf(r, props.get('OCGs'));
  if (ocgs.length === 0) throw new LayerCopyError('layers-none', 'The file has no layers');

  const dVal = props.get('D');
  const d = await r.resolve(dVal);
  const config: PdfDict = new Map<string, PdfValue>(isDict(d) ? d : []);
  const baseOff = nameOf(config.get('BaseState')) === 'OFF';
  const on = new Set((await refsOf(r, config.get('ON'))).map((x) => x.num));
  const off = new Set((await refsOf(r, config.get('OFF'))).map((x) => x.num));
  const shown = (num: number): boolean => states[num] ?? (baseOff ? on.has(num) : !off.has(num));
  const unique = [...new Map(ocgs.map((x) => [x.num, x])).values()];
  config.set('BaseState', N('ON'));
  config.set(
    'ON',
    unique.filter((x) => shown(x.num)),
  );
  config.set(
    'OFF',
    unique.filter((x) => !shown(x.num)),
  );
  if (opts.auto === 'drop') config.delete('AS');
  else if (opts.auto === 'print') {
    const as = await r.resolve(config.get('AS'));
    const kept: PdfValue[] = [];
    if (Array.isArray(as))
      for (const u of as) {
        const ud = await r.resolve(u);
        if (isDict(ud) && nameOf(ud.get('Event')) === 'Print') kept.push(u);
      }
    if (kept.length) config.set('AS', kept);
    else config.delete('AS');
  }

  // Groups whose usage would override the switch (PDFium reads /Usage first).
  const groupsOut: { ref: PdfRef; value: PdfDict }[] = [];
  if (opts.auto !== 'keep')
    for (const g of unique) {
      if (states[g.num] === undefined) continue;
      const dict = await r.get(g);
      if (!isDict(dict)) continue;
      const usage = await r.resolve(dict.get('Usage'));
      if (!isDict(usage)) continue;
      const nextUsage: PdfDict = new Map(usage);
      if (opts.auto === 'drop') {
        if (!nextUsage.has('View')) continue;
        nextUsage.delete('View');
      } else {
        const print = await r.resolve(usage.get('Print'));
        const never = isDict(print) && nameOf(print.get('PrintState')) === 'OFF';
        const on = shown(g.num) && !never;
        nextUsage.set('Print', new Map<string, PdfValue>([['PrintState', N(on ? 'ON' : 'OFF')]]));
        nextUsage.delete('View');
      }
      const next = new Map(dict);
      if (nextUsage.size) next.set('Usage', nextUsage);
      else next.delete('Usage');
      groupsOut.push({ ref: g, value: next });
    }

  let target: { ref: PdfRef; value: PdfDict };
  if (dVal instanceof PdfRef) target = { ref: dVal, value: config };
  else {
    const nextProps = new Map(props);
    nextProps.set('D', config);
    if (propsVal instanceof PdfRef) target = { ref: propsVal, value: nextProps };
    else {
      const nextRoot = new Map(root);
      nextRoot.set('OCProperties', nextProps);
      target = { ref: rootRef, value: nextRoot };
    }
  }

  const base = saveBaseOf(bytes);
  const eol = base.endsWithEol ? '' : '\n';
  const parts: Uint8Array[] = [encodeLatin1(eol)];
  const offsets = new Map<number, [number, number]>();
  let at = bytes.length + eol.length;
  let maxNum = 0;
  for (const o of [target, ...groupsOut]) {
    const { num } = o.ref;
    // An object read from an object stream is written as a plain object of generation 0.
    const entry = r.xref.get(num);
    const gen = entry?.type === 1 ? entry.gen : 0;
    // Strings were decrypted on reading; encrypt them again for this object's key.
    const value = r.crypt ? (r.crypt.mapStrings(o.value, num, gen, true) as PdfDict) : o.value;
    const obj = encodeLatin1(`${String(num)} ${String(gen)} obj\n${serialize(value)}\nendobj\n`);
    offsets.set(num, [at, gen]);
    parts.push(obj);
    at += obj.length;
    maxNum = Math.max(maxNum, num);
  }
  const xrefStart = at;
  const info = trailerRef(base.trailer, 'Info');
  const encrypt = trailerRef(base.trailer, 'Encrypt');
  const ids = trailerIds(base.trailer);
  const common =
    `/Root ${String(rootRef.num)} ${String(rootRef.gen)} R` +
    (info ? ` /Info ${info}` : '') +
    (encrypt ? ` /Encrypt ${encrypt}` : '') +
    (ids ? ` /ID [${ids[0]}${ids[1]}]` : '') +
    ` /Prev ${String(base.startxref)}`;
  const size = Math.max(base.size, maxNum + 1);
  const xref = writeXrefSection(base.kind, xrefStart, offsets, size, common);
  return concatBytes([...parts, xref.bytes]);
}

export async function viewCopyBytes(
  bytes: Uint8Array,
  states: LayerStates,
  inflate: Inflate,
  opts: ViewPatchOpts,
): Promise<Uint8Array<ArrayBuffer>> {
  return concatBytes([bytes, await viewPatch(bytes, states, inflate, opts)]);
}
