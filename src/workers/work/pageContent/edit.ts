// A page-content change in the Work worker (M15-12, ADR-036 Amendment 2
// decision 1; the S36 route): it reads the document's current state (the file
// as saved, its saved tail and the live section), numbers new objects from the
// first free number and hands back whole objects that the Render worker joins
// with `pagesApply` (one undo step, one incremental Ctrl+S, rule 7). In an
// encrypted document strings and streams are encrypted with each object's key,
// as comment transfer does. Shared with Import as layer (M15-11).
import { zlibSync } from 'fflate';
import {
  N,
  Parser,
  PdfRef,
  PdfStream,
  PdfString,
  isDict,
  serialize,
  serializeIndirect,
  type PdfDict,
  type PdfValue,
} from '../../../model/pdf/objects';
import type { PdfReader } from '../../../model/pdf/reader';
import { concatBytes, encodeLatin1, latin1 } from '../../render/save/bytes';
import type { ExtraObject } from '../../render/save/narrowTail';

export class Edit {
  readonly r: PdfReader;
  /** The first number allocated here; every object from it on is new. */
  readonly firstNew: number;
  private next: number;
  private readonly out = new Map<number, PdfValue>();

  constructor(r: PdfReader) {
    this.r = r;
    let first = r.maxObjNum();
    for (const k of r.xref.keys()) first = Math.max(first, k + 1);
    this.firstNew = first;
    this.next = first;
  }

  alloc(): number {
    return this.next++;
  }

  /** A new object, or a new version of an existing one. */
  put(num: number, v: PdfValue): PdfRef {
    this.out.set(num, v);
    return new PdfRef(num);
  }

  add(v: PdfValue): PdfRef {
    return this.put(this.alloc(), v);
  }

  /** A Flate stream from plain data, new or in place of `num`. */
  stream(dict: PdfDict, data: Uint8Array | string, num = this.alloc()): PdfRef {
    const plain = typeof data === 'string' ? encodeLatin1(data) : data;
    const d: PdfDict = new Map(dict);
    d.set('Filter', N('FlateDecode'));
    d.delete('DecodeParms');
    return this.put(num, new PdfStream(d, zlibSync(plain, { level: 6 })));
  }

  /** A stream whose data is already encoded (its /Filter in `dict`). */
  rawStream(dict: PdfDict, raw: Uint8Array, num = this.alloc()): PdfRef {
    return this.put(num, new PdfStream(new Map(dict), raw));
  }

  /** A whole serialized object (`N 0 obj … endobj`, a stream or not) made elsewhere (fontObjects). */
  putSerialized(bytes: Uint8Array): PdfRef {
    const text = latin1(bytes);
    const head = /^\s*(\d+)\s+(\d+)\s+obj\b/u.exec(text);
    if (!head) throw new Error('not an object');
    const num = Number(head[1]);
    const at = head[0].length;
    const s = text.indexOf('stream', at);
    const isStream =
      s >= 0 && /^stream\r?\n/u.test(text.slice(s)) && text.slice(at, s).trim().endsWith('>>');
    if (!isStream) return this.put(num, new Parser(bytes, at).parse());
    const dict = new Parser(bytes, at).parse();
    if (!isDict(dict)) throw new Error('stream without a dictionary');
    const from = s + (text[s + 6] === '\r' ? 8 : 7);
    let end = text.lastIndexOf('endstream');
    if (text[end - 1] === '\n') end--;
    if (text[end - 1] === '\r') end--;
    return this.put(num, new PdfStream(dict, bytes.slice(from, end)));
  }

  /** This edit's view of an object. */
  async get(ref: PdfRef | number): Promise<PdfValue> {
    const num = typeof ref === 'number' ? ref : ref.num;
    return this.out.has(num) ? (this.out.get(num) ?? null) : this.r.get(num);
  }

  async resolve(v: PdfValue | undefined): Promise<PdfValue | undefined> {
    return v instanceof PdfRef ? this.get(v) : v;
  }

  /** A stream's decoded data (one written here, or the file's). */
  async data(ref: PdfRef): Promise<Uint8Array | null> {
    const s = await this.get(ref);
    if (!(s instanceof PdfStream)) return null;
    return this.r.decode(s).catch(() => null);
  }

  get size(): number {
    return this.out.size;
  }

  private gen(num: number): number {
    const e = this.r.xref.get(num);
    return e?.type === 1 ? e.gen : 0;
  }

  /** The objects as whole `N G obj … endobj` spans, encrypted for the document where it is. */
  objects(): ExtraObject[] {
    const crypt = this.r.crypt;
    const out: ExtraObject[] = [];
    for (const [num, v] of [...this.out].sort((a, b) => a[0] - b[0])) {
      const gen = num < this.firstNew ? this.gen(num) : 0;
      let bytes: Uint8Array;
      if (v instanceof PdfStream) {
        const dict = (crypt ? crypt.mapStrings(v.dict, num, gen, true) : v.dict) as PdfDict;
        const data = crypt ? crypt.encryptStream(num, gen, v.raw) : v.raw;
        const d = new Map(dict);
        d.set('Length', data.length);
        bytes = concatBytes([
          encodeLatin1(`${String(num)} ${String(gen)} obj\n${serialize(d)}\nstream\n`),
          data,
          encodeLatin1('\nendstream\nendobj'),
        ]);
      } else bytes = serializeIndirect(num, gen, crypt ? crypt.mapStrings(v, num, gen, true) : v);
      out.push({ num, gen, bytes });
    }
    return out;
  }
}

/** A dictionary value resolved through the edit, copied so it can be changed. */
export async function dictCopy(e: Edit, v: PdfValue | undefined): Promise<PdfDict> {
  const d = await e.resolve(v);
  return new Map(isDict(d) ? d : []);
}

/** The catalog's reference and its current dictionary (a copy). */
export async function catalog(e: Edit): Promise<{ ref: PdfRef; dict: PdfDict }> {
  const ref = e.r.trailer.get('Root');
  if (!(ref instanceof PdfRef)) throw new Error('no catalog');
  return { ref, dict: await dictCopy(e, ref) };
}

/** Triya data under a dictionary's /PieceInfo /TriyaPDF /Private, everything else kept. */
export async function withPrivate(
  e: Edit,
  owner: PdfDict,
  change: (priv: PdfDict) => void,
  now: string,
): Promise<void> {
  const pi = await dictCopy(e, owner.get('PieceInfo'));
  const tp = await dictCopy(e, pi.get('TriyaPDF'));
  const priv = await dictCopy(e, tp.get('Private'));
  change(priv);
  if (priv.size) tp.set('Private', priv);
  else tp.delete('Private');
  tp.set('LastModified', PdfString.of(now));
  pi.set('TriyaPDF', tp);
  owner.set('PieceInfo', pi);
}

/** The Triya data under a dictionary's /PieceInfo /TriyaPDF /Private, resolved. */
export async function privateOf(e: Edit, owner: PdfDict): Promise<PdfDict | null> {
  const pi = await e.resolve(owner.get('PieceInfo'));
  const tp = isDict(pi) ? await e.resolve(pi.get('TriyaPDF')) : undefined;
  const priv = isDict(tp) ? await e.resolve(tp.get('Private')) : undefined;
  return isDict(priv) ? priv : null;
}
