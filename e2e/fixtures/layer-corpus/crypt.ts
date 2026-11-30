// A deterministic Standard security handler for the layer corpus (M15-01):
// AES-128 (V 4, R 4, crypt filter AESV2), written with the app's own AES and
// MD5 (src/model/pdf/security) and the public algorithms of ISO 32000-1
// §7.6.3 (algorithms 2, 3 and 5). The initialisation vectors come from a seed,
// not from a random source, so the committed file rebuilds byte for byte
// (`npm run corpus:layers -- --check`). A test file only: never use fixed IVs
// for a real document.

import { cbcEncrypt } from '../../../src/model/pdf/security/aes.ts';
import { md5 } from '../../../src/model/pdf/security/md5.ts';
import { rc4 } from '../../../src/model/pdf/security/rc4.ts';
import {
  PdfRef,
  PdfStream,
  PdfString,
  isDict,
  serialize,
  type PdfDict,
  type PdfValue,
} from '../../../src/model/pdf/objects.ts';
import { PdfReader } from '../../../src/model/pdf/reader.ts';

/** The 32-byte padding string of algorithm 2. */
const PAD = Uint8Array.from([
  0x28, 0xbf, 0x4e, 0x5e, 0x4e, 0x75, 0x8a, 0x41, 0x64, 0x00, 0x4e, 0x56, 0xff, 0xfa, 0x01, 0x08,
  0x2e, 0x2e, 0x00, 0xb6, 0xd0, 0x68, 0x3e, 0x80, 0x2f, 0x0c, 0xa9, 0xfe, 0x64, 0x53, 0x69, 0x7a,
]);

const latin = (s: string): Uint8Array => Uint8Array.from(s, (c) => c.charCodeAt(0) & 0xff);

function padded(pw: string): Uint8Array {
  const out = new Uint8Array(32);
  const b = latin(pw).subarray(0, 32);
  out.set(b);
  out.set(PAD.subarray(0, 32 - b.length), b.length);
  return out;
}

const hexBytes = (hex: string): Uint8Array =>
  Uint8Array.from(hex.match(/../g) ?? [], (h) => parseInt(h, 16));

export interface Protection {
  user: string;
  owner: string;
  /** Permission bits (/P), as a signed 32-bit integer. */
  p: number;
  /** Seed of the initialisation vectors. */
  seed: string;
}

/** Algorithm 3: /O for R 3 and 4, 16-byte keys. */
function ownerEntry(user: string, owner: string): Uint8Array {
  let h = md5(padded(owner || user));
  for (let i = 0; i < 50; i++) h = md5(h);
  const key = h.subarray(0, 16);
  let x = rc4(key, padded(user));
  for (let i = 1; i <= 19; i++)
    x = rc4(
      key.map((b) => b ^ i),
      x,
    );
  return x;
}

/** Algorithm 2: the file key (R 4, metadata encrypted). */
function fileKey(user: string, o: Uint8Array, p: number, id0: Uint8Array): Uint8Array {
  const pb = new Uint8Array(4);
  new DataView(pb.buffer).setInt32(0, p, true);
  let h = md5(padded(user), o, pb, id0);
  for (let i = 0; i < 50; i++) h = md5(h.subarray(0, 16));
  return h.subarray(0, 16);
}

/** Algorithm 5: /U for R 3 and 4 (16 bytes of hash, 16 bytes of padding). */
function userEntry(key: Uint8Array, id0: Uint8Array): Uint8Array {
  let x = rc4(key, md5(PAD, id0));
  for (let i = 1; i <= 19; i++)
    x = rc4(
      key.map((b) => b ^ i),
      x,
    );
  const out = new Uint8Array(32);
  out.set(x);
  return out;
}

const hex = (b: Uint8Array): string => [...b].map((x) => x.toString(16).padStart(2, '0')).join('');

/**
 * `plain` (a classic-xref file from the corpus writer) encrypted with AES-128:
 * every string and stream of every object, by its number, except /Encrypt.
 */
export async function encryptPdf(plain: Uint8Array, prot: Protection): Promise<Uint8Array> {
  const r = await PdfReader.open(plain);
  const ids = r.trailer.get('ID');
  const first = Array.isArray(ids) ? ids[0] : undefined;
  if (!(first instanceof PdfString)) throw new Error('the file needs an /ID');
  const id0 = first.bytes;
  const o = ownerEntry(prot.user, prot.owner);
  const key = fileKey(prot.user, o, prot.p, id0);
  const u = userEntry(key, id0);
  let counter = 0;
  const seed = latin(prot.seed);
  const objectKey = (num: number, gen: number): Uint8Array =>
    md5(
      key,
      Uint8Array.from([
        num & 255,
        (num >> 8) & 255,
        (num >> 16) & 255,
        gen & 255,
        (gen >> 8) & 255,
      ]),
      latin('sAlT'),
    );
  const aes = (num: number, gen: number, data: Uint8Array): Uint8Array => {
    const iv = md5(seed, latin(`${String(num)}:${String(++counter)}`));
    const c = cbcEncrypt(objectKey(num, gen), iv, data);
    const out = new Uint8Array(16 + c.length);
    out.set(iv);
    out.set(c, 16);
    return out;
  };
  const mapStrings = (v: PdfValue, num: number): PdfValue => {
    if (v instanceof PdfString) return new PdfString(aes(num, 0, v.bytes), true);
    if (Array.isArray(v)) return v.map((x) => mapStrings(x, num));
    if (isDict(v)) {
      const d: PdfDict = new Map();
      for (const [k, x] of v) d.set(k, mapStrings(x, num));
      return d;
    }
    return v;
  };

  const chunks: Uint8Array[] = [latin('%PDF-1.7\n%\xe2\xe3\xcf\xd3\n')];
  let length = chunks[0]?.length ?? 0;
  const offsets: number[] = [];
  const push = (b: Uint8Array): void => {
    chunks.push(b);
    length += b.length;
  };
  const max = r.maxObjNum();
  for (let num = 1; num <= max; num++) {
    const v = await r.get(num);
    offsets.push(length);
    if (v instanceof PdfStream) {
      const data = aes(num, 0, v.raw);
      const dict = mapStrings(v.dict, num) as PdfDict;
      dict.set('Length', data.length);
      push(latin(`${String(num)} 0 obj\n${serialize(dict)}\nstream\n`));
      push(data);
      push(latin('\nendstream\nendobj\n'));
    } else {
      push(latin(`${String(num)} 0 obj\n${serialize(mapStrings(v, num))}\nendobj\n`));
    }
  }
  const encNum = max + 1;
  offsets.push(length);
  push(
    latin(
      `${String(encNum)} 0 obj\n<< /Filter /Standard /V 4 /R 4 /Length 128 /CF << /StdCF << /CFM /AESV2 /AuthEvent /DocOpen /Length 16 >> >> /StmF /StdCF /StrF /StdCF /O <${hex(o)}> /U <${hex(u)}> /P ${String(prot.p)} /EncryptMetadata true >>\nendobj\n`,
    ),
  );
  let xref = `xref\n0 ${String(encNum + 1)}\n0000000000 65535 f \n`;
  for (const off of offsets) xref += `${String(off).padStart(10, '0')} 00000 n \n`;
  const root = r.trailer.get('Root');
  const info = r.trailer.get('Info');
  if (!(root instanceof PdfRef)) throw new Error('no /Root');
  const idHex = hex(id0);
  xref += `trailer\n<< /Size ${String(encNum + 1)} /Root ${String(root.num)} 0 R${
    info instanceof PdfRef ? ` /Info ${String(info.num)} 0 R` : ''
  } /Encrypt ${String(encNum)} 0 R /ID [<${idHex}> <${idHex}>] >>\nstartxref\n${String(length)}\n%%EOF\n`;
  push(latin(xref));
  const out = new Uint8Array(length);
  let at = 0;
  for (const c of chunks) {
    out.set(c, at);
    at += c.length;
  }
  return out;
}

export { hexBytes };
