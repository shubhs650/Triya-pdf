// M15-05 (D-81, ADR-036 Amendment 1, spike S35): markup layers written by
// Ctrl+S as one incremental revision (rule 7) — groups at object numbers
// PDFium reserved, /OCProperties with the "Markups" heading, /OC on each
// markup and its appearance wrapped in /OC BDC … EMC, so PDFium hides it.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { inflateSync } from 'node:zlib';
import { PdfiumNative } from '@embedpdf/engines/pdfium';
import { PdfAnnotationSubtype, type PdfDocumentObject } from '@embedpdf/models';
import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import { beforeAll, describe, expect, it } from 'vitest';
import { LAYER_PASSWORDS, layerFileBytes } from '../../e2e/fixtures/layer-corpus/index';
import { MARKUP_HEADING, readLayers } from '../../src/model/ocg';
import { PdfReader } from '../../src/model/pdf/reader';
import {
  PdfRef,
  PdfStream,
  isDict,
  nameOf,
  type PdfDict,
  type PdfValue,
} from '../../src/model/pdf/objects';
import { acquirePage, rawCall } from '../../src/workers/render/pdfium';
import { SaveTracker, type MarkupLayerRequest } from '../../src/workers/render/save/tracker';
import { layerCopy } from '../../src/workers/shared/layerCopy';

const inflate = (b: Uint8Array) => Promise.resolve(new Uint8Array(inflateSync(b)));
const require = createRequire(import.meta.url);
let mod: WrappedPdfiumModule;
let native: PdfiumNative;
let tracker: SaveTracker;
let seq = 0;

beforeAll(async () => {
  mod = await init({ wasmBinary: readFileSync(require.resolve('@embedpdf/pdfium/pdfium.wasm')) });
  native = new PdfiumNative(mod, { fontFallback: null });
  tracker = new SaveTracker(mod, native);
});

const PLAN = '01_cad_plan_8_layers.pdf';
const ENCRYPTED = '05_encrypted_layers.pdf';

async function open(bytes: Uint8Array, password?: string): Promise<PdfDocumentObject> {
  const id = `ml-${String(++seq)}`;
  const doc = await native
    .openDocumentBuffer(
      { id, content: bytes.slice().buffer },
      { normalizeRotation: true, ...(password ? { password } : {}) },
    )
    .toPromise();
  tracker.opened(id, bytes, password);
  await tracker.securityReady(id);
  return doc;
}

/** A filled square markup at (x, y), 60 pt wide. */
async function square(doc: PdfDocumentObject, id: string, x: number, y: number, color: string) {
  const page = doc.pages[0];
  if (!page) throw new Error('no page');
  const a = {
    id,
    type: PdfAnnotationSubtype.SQUARE,
    pageIndex: 0,
    rect: { origin: { x, y }, size: { width: 60, height: 60 } },
    strokeColor: color,
    color,
    strokeWidth: 2,
    opacity: 1,
    flags: ['print'],
    author: 'M15-05',
    created: new Date(Date.UTC(2026, 10, 30)),
    modified: new Date(Date.UTC(2026, 10, 30)),
  };
  await native.createPageAnnotation(doc, page, a as never).toPromise();
  tracker.recordMutation('createPageAnnotation', [doc, page, a]);
  return a;
}

/** Whether the page (annotations drawn, as PDFium prints and Chrome shows) is inked at (x, y) from the top left. */
function inked(docId: string, points: readonly [number, number][]): boolean[] {
  const ref = acquirePage(native, docId, 0);
  try {
    const w = Math.ceil(rawCall(mod, 'FPDF_GetPageWidthF', ref.pagePtr) / 2);
    const h = Math.ceil(rawCall(mod, 'FPDF_GetPageHeightF', ref.pagePtr) / 2);
    const bmp = rawCall(mod, 'FPDFBitmap_Create', w, h, 0);
    rawCall(mod, 'FPDFBitmap_FillRect', bmp, 0, 0, w, h, 0xffffffff);
    rawCall(mod, 'FPDF_RenderPageBitmap', bmp, ref.pagePtr, 0, 0, w, h, 0, 0x01);
    const buf = rawCall(mod, 'FPDFBitmap_GetBuffer', bmp);
    const heap = (mod.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
    const px = heap.slice(buf, buf + w * h * 4);
    rawCall(mod, 'FPDFBitmap_Destroy', bmp);
    return points.map(([x, y]) => {
      const o = (Math.round(y / 2) * w + Math.round(x / 2)) * 4;
      // BGRA: a red fill has a low blue and green.
      return (px[o] ?? 255) < 120 && (px[o + 1] ?? 255) < 120;
    });
  } finally {
    ref.release();
  }
}

async function annotByNm(r: PdfReader, nm: string): Promise<PdfDict> {
  for (const page of await r.pages()) {
    const annots = await r.resolve(page.dict.get('Annots'));
    if (!Array.isArray(annots)) continue;
    for (const a of annots) {
      const d = await r.resolve(a);
      if (!isDict(d)) continue;
      const v = d.get('NM');
      if (v && typeof v === 'object' && 'text' in v && (v as { text(): string }).text() === nm)
        return d;
    }
  }
  throw new Error(`no markup ${nm}`);
}

/** The normal appearance stream's decoded content and its /Properties /TriyaL. */
async function appearance(r: PdfReader, a: PdfDict): Promise<{ text: string; oc?: number }> {
  const ap = await r.resolve(a.get('AP'));
  if (!isDict(ap)) throw new Error('no /AP');
  const n = await r.resolve(ap.get('N'));
  if (!(n instanceof PdfStream)) throw new Error('no /N stream');
  const data = await r.decode(n);
  const res = await r.resolve(n.dict.get('Resources'));
  const props = isDict(res) ? await r.resolve(res.get('Properties')) : undefined;
  const oc = isDict(props) ? props.get('TriyaL') : undefined;
  return {
    text: new TextDecoder('latin1').decode(data),
    ...(oc instanceof PdfRef ? { oc: oc.num } : {}),
  };
}

const LAYERS: MarkupLayerRequest[] = [
  { key: 'a', name: 'Markups', on: true, locked: false },
  { key: 'b', name: 'Site walk', on: false, locked: true, print: 'never' },
  { key: 'c', name: 'Client review', on: true, locked: false, parent: 'b' },
];

describe('markup layers saved with Ctrl+S', () => {
  it('writes groups, the Markups heading, /OC and wrapped appearances in one revision', async () => {
    const bytes = layerFileBytes(PLAN);
    const doc = await open(bytes);
    await square(doc, 'm1', 300, 300, '#E00000');
    await square(doc, 'm2', 500, 300, '#E00000');
    const first = tracker.saveIncremental(doc.id);
    tracker.commit(doc.id, first.tail.length);
    const base = new Uint8Array([...bytes, ...first.tail]);

    const nums = await tracker.stageMarkupLayers(
      doc.id,
      LAYERS,
      [],
      [
        { page: 0, nm: 'm1', layer: 'a' },
        { page: 0, nm: 'm2', layer: 'c' },
      ],
    );
    expect(Object.keys(nums)).toEqual(['a', 'b', 'c']);
    expect(nums.c?.ocmd).toBeGreaterThan(0);
    expect(nums.a?.ocmd).toBeUndefined();
    // The numbers are PDFium's: a markup made now gets a later one.
    const all = Object.values(nums).flatMap((n) => [n.num, n.ocmd ?? 0]);
    expect(new Set(all.filter(Boolean)).size).toBe(4);

    const save = tracker.saveIncremental(doc.id);
    tracker.commit(doc.id, save.tail.length);
    const saved = new Uint8Array([...base, ...save.tail]);

    const list = await readLayers(saved, inflate);
    const markup = list.layers.filter((l) => l.heading === MARKUP_HEADING);
    expect(markup.map((l) => [l.name, l.on, l.depth ?? 0, l.locked ?? false, l.print])).toEqual([
      ['Markups', true, 0, false, undefined],
      ['Site walk', false, 0, true, 'never'],
      ['Client review', true, 1, false, undefined],
    ]);
    // The drawing's own twelve layers stay as they were.
    expect(list.layers.filter((l) => l.heading !== MARKUP_HEADING)).toHaveLength(12);

    const r = await PdfReader.open(saved, inflate);
    const m1 = await annotByNm(r, 'm1');
    expect((m1.get('OC') as PdfRef).num).toBe(nums.a?.num);
    const m2 = await annotByNm(r, 'm2');
    const ocmd = await r.resolve(m2.get('OC'));
    if (!isDict(ocmd)) throw new Error('no /OCMD');
    expect(nameOf(ocmd.get('Type'))).toBe('OCMD');
    expect((ocmd.get('OCGs') as PdfValue[]).map((x) => (x as PdfRef).num)).toEqual([
      nums.b?.num,
      nums.c?.num,
    ]);
    const ap1 = await appearance(r, m1);
    expect(ap1.text.startsWith('/OC /TriyaL BDC')).toBe(true);
    expect(ap1.text.trimEnd().endsWith('EMC')).toBe(true);
    expect(ap1.oc).toBe(nums.a?.num);
    expect((await appearance(r, m2)).oc).toBe(nums.c?.ocmd);

    // PDFium (our print, the Chrome and Edge viewer) hides the markup on the hidden layer.
    const reopened = await open(saved);
    expect(
      inked(reopened.id, [
        [330, 330],
        [530, 330],
      ]),
    ).toEqual([true, false]);
    // And shows it once a copy switches the layer on.
    const copy = await layerCopy(saved, { [nums.b?.num ?? 0]: true }, inflate);
    const shown = await open(copy);
    expect(
      inked(shown.id, [
        [330, 330],
        [530, 330],
      ]),
    ).toEqual([true, true]);
    for (const d of [reopened, shown]) await native.closeDocument(d).toPromise();

    // Nothing changed since: nothing to write.
    expect(tracker.saveIncremental(doc.id).tail.length).toBe(0);
    await native.closeDocument(doc).toPromise();
  });

  it('wraps an appearance PDFium makes again, and unwraps a markup taken off its layer', async () => {
    const bytes = layerFileBytes(PLAN);
    const doc = await open(bytes);
    const m = await square(doc, 'm1', 300, 300, '#E00000');
    const nums = await tracker.stageMarkupLayers(
      doc.id,
      LAYERS.slice(0, 1),
      [],
      [{ page: 0, nm: 'm1', layer: 'a' }],
    );
    const s1 = tracker.saveIncremental(doc.id);
    tracker.commit(doc.id, s1.tail.length);
    let file = new Uint8Array([...bytes, ...s1.tail]);

    // An edit makes the appearance again: the next save wraps the new one.
    const page = doc.pages[0];
    if (!page) throw new Error('no page');
    const moved = { ...m, rect: { origin: { x: 320, y: 300 }, size: { width: 60, height: 60 } } };
    await native.updatePageAnnotation(doc, page, moved as never).toPromise();
    tracker.recordMutation('updatePageAnnotation', [doc, page, moved]);
    const s2 = tracker.saveIncremental(doc.id);
    tracker.commit(doc.id, s2.tail.length);
    file = new Uint8Array([...file, ...s2.tail]);
    let r = await PdfReader.open(file, inflate);
    let ap = await appearance(r, await annotByNm(r, 'm1'));
    expect(ap.text.startsWith('/OC /TriyaL BDC')).toBe(true);
    expect(ap.oc).toBe(nums.a?.num);

    // Off its layer: no /OC, no wrap.
    await tracker.stageMarkupLayers(
      doc.id,
      LAYERS.slice(0, 1),
      [],
      [{ page: 0, nm: 'm1', layer: null }],
    );
    const s3 = tracker.saveIncremental(doc.id);
    file = new Uint8Array([...file, ...s3.tail]);
    r = await PdfReader.open(file, inflate);
    const a = await annotByNm(r, 'm1');
    expect(a.has('OC')).toBe(false);
    ap = await appearance(r, a);
    expect(ap.text.includes('BDC')).toBe(false);
    expect(ap.oc).toBeUndefined();
    await native.closeDocument(doc).toPromise();
  });

  it('deleting every markup layer of a file without layers writes no /OCProperties', async () => {
    const bytes = layerFileBytes(PLAN);
    const doc = await open(bytes);
    await square(doc, 'm1', 300, 300, '#E00000');
    await tracker.stageMarkupLayers(
      doc.id,
      LAYERS.slice(0, 1),
      [],
      [{ page: 0, nm: 'm1', layer: 'a' }],
    );
    // The file has drawing layers: deleting "Markups" leaves them exactly as they were.
    await tracker.stageMarkupLayers(doc.id, [], [], [{ page: 0, nm: 'm1', layer: null }]);
    const save = tracker.saveIncremental(doc.id);
    const saved = new Uint8Array([...bytes, ...save.tail]);
    const list = await readLayers(saved, inflate);
    expect(list.layers.map((l) => l.name)).toEqual(
      (await readLayers(bytes, inflate)).layers.map((l) => l.name),
    );
    await native.closeDocument(doc).toPromise();
  });

  it('keeps them through a save after a page operation and through Save Optimized', async () => {
    const bytes = layerFileBytes(PLAN);
    const doc = await open(bytes);
    await square(doc, 'm1', 300, 300, '#E00000');
    const nums = await tracker.stageMarkupLayers(
      doc.id,
      [{ key: 'a', name: 'Redlines', on: false, locked: false }],
      [],
      [{ page: 0, nm: 'm1', layer: 'a' }],
    );
    // The semantic save (ADR-016 d2) compares objects instead of trusting the dirty set.
    tracker.pageOperation(doc.id, (p) => p);
    const sem = await tracker.save(doc.id);
    const saved = new Uint8Array([...bytes, ...sem.tail]);
    let r = await PdfReader.open(saved, inflate);
    expect((await annotByNm(r, 'm1')).get('OC')).toBeInstanceOf(PdfRef);
    expect((await readLayers(saved, inflate)).layers.at(-1)).toMatchObject({ name: 'Redlines' });
    const again = await open(saved);
    expect(inked(again.id, [[330, 330]])).toEqual([false]);
    await native.closeDocument(again).toPromise();

    // A full rewrite through PDFium writes memory as it is: our layers follow in its section.
    const rewritten = tracker.saveRewrite(doc.id);
    r = await PdfReader.open(rewritten, inflate);
    expect(((await annotByNm(r, 'm1')).get('OC') as PdfRef).num).toBe(nums.a?.num);
    expect((await appearance(r, await annotByNm(r, 'm1'))).oc).toBe(nums.a?.num);
    expect((await readLayers(rewritten, inflate)).layers.at(-1)).toMatchObject({
      name: 'Redlines',
      on: false,
    });
    await native.closeDocument(doc).toPromise();
  });

  it('writes markup layers into an encrypted file with its key', async () => {
    const bytes = layerFileBytes(ENCRYPTED);
    const password = LAYER_PASSWORDS[ENCRYPTED]?.user ?? '';
    const doc = await open(bytes, password);
    await square(doc, 'm1', 300, 300, '#E00000');
    const nums = await tracker.stageMarkupLayers(
      doc.id,
      [{ key: 'a', name: 'Redlines', on: false, locked: false }],
      [],
      [{ page: 0, nm: 'm1', layer: 'a' }],
    );
    const save = tracker.saveIncremental(doc.id);
    const saved = new Uint8Array([...bytes, ...save.tail]);
    const list = await readLayers(saved, inflate, { password });
    expect(list.layers.find((l) => l.id === nums.a?.num)).toMatchObject({
      name: 'Redlines',
      on: false,
      heading: MARKUP_HEADING,
    });
    const reopened = await open(saved, password);
    expect(inked(reopened.id, [[330, 330]])).toEqual([false]);
    await native.closeDocument(reopened).toPromise();
    await native.closeDocument(doc).toPromise();
  });
});
