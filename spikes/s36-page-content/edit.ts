// Spike S36 (M15-02): the Work worker's side of a page-content change. It
// reads the document's current state (the file as saved plus the Render
// worker's snapshot tail), numbers new objects from the first free number, and
// hands back whole objects (`Span`s) that the Render worker joins to the
// document with SaveTracker.applyObjects (the comment-transfer route, M4-20,
// ADR-018): PDFium reopens R + those objects under the same id, the next
// Ctrl+S writes them as one incremental revision, and Undo is the page
// operations' snapshot. In an encrypted target (Standard handler) strings and
// streams are encrypted with each object's key, as transfer.ts does.
import { deflateSync } from 'node:zlib';
import {
  N,
  Parser,
  PdfRef,
  PdfStream,
  isDict,
  serialize,
  serializeIndirect,
  type PdfDict,
  type PdfValue,
} from '../../src/model/pdf/objects.ts';
import type { PdfReader } from '../../src/model/pdf/reader.ts';
import { concatBytes, encodeLatin1, latin1 } from '../../src/workers/render/save/bytes.ts';
import type { Span } from '../../src/workers/render/save/semantic.ts';

export class Edit {
  readonly r: PdfReader;
  /** The first number allocated here; every object from it on is new. */
  readonly firstNew: number;
  private next: number;
  private readonly out = new Map<number, PdfValue>();

  constructor(r: PdfReader) {
    this.r = r;
    this.firstNew = Math.max(r.maxObjNum(), ...[...r.xref.keys()].map((k) => k + 1));
    this.next = this.firstNew;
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

  /** A new Flate stream from plain data. */
  stream(
    dict: Record<string, PdfValue> | PdfDict,
    data: Uint8Array | string,
    num = this.alloc(),
  ): PdfRef {
    const plain = typeof data === 'string' ? encodeLatin1(data) : data;
    const d: PdfDict = dict instanceof Map ? new Map(dict) : new Map(Object.entries(dict));
    d.set('Filter', N('FlateDecode'));
    d.delete('DecodeParms');
    return this.put(num, new PdfStream(d, new Uint8Array(deflateSync(plain, { level: 9 }))));
  }

  /** A whole serialized object (`N 0 obj … endobj`, a stream or not) made elsewhere, e.g. fontObjects. */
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
    const to = text.lastIndexOf('endstream');
    let end = to;
    if (text[end - 1] === '\n') end--;
    if (text[end - 1] === '\r') end--;
    return this.put(num, new PdfStream(dict, bytes.slice(from, end)));
  }

  /** What is written so far (this edit's view of an object). */
  async get(ref: PdfRef | number): Promise<PdfValue> {
    const num = typeof ref === 'number' ? ref : ref.num;
    return this.out.has(num) ? (this.out.get(num) ?? null) : this.r.get(num);
  }

  async resolve(v: PdfValue | undefined): Promise<PdfValue | undefined> {
    return v instanceof PdfRef ? this.get(v) : v;
  }

  get size(): number {
    return this.out.size;
  }

  private gen(num: number): number {
    const e = this.r.xref.get(num);
    return e?.type === 1 ? e.gen : 0;
  }

  /** The objects as whole `N G obj … endobj` spans (encrypted for the target where it is). */
  spans(): Span[] {
    const crypt = this.r.crypt;
    const out: Span[] = [];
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

/** The catalog's reference and its current dictionary. */
export async function catalog(e: Edit): Promise<{ ref: PdfRef; dict: PdfDict }> {
  const ref = e.r.trailer.get('Root');
  if (!(ref instanceof PdfRef)) throw new Error('no catalog');
  return { ref, dict: await dictCopy(e, ref) };
}
