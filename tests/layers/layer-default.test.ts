// M15-03 (D-80, ADR-036 Amendment 1 decisions 4 and 6): drawing layer switches
// from the Render worker's view copy, and Save as file's default written into
// /OCProperties /D by Ctrl+S (incremental, rule 7). PDFium on the layer corpus.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { inflateSync } from 'node:zlib';
import { PdfiumNative } from '@embedpdf/engines/pdfium';
import { PdfAnnotationSubtype, type PdfDocumentObject } from '@embedpdf/models';
import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import { beforeAll, describe, expect, it } from 'vitest';
import { LAYER_PASSWORDS, layerFile, layerFileBytes } from '../../e2e/fixtures/layer-corpus/index';
import { readLayers } from '../../src/model/ocg';
import { PdfReader } from '../../src/model/pdf/reader';
import { isDict, type PdfDict } from '../../src/model/pdf/objects';
import { acquirePage, rawCall } from '../../src/workers/render/pdfium';
import { SaveTracker } from '../../src/workers/render/save/tracker';
import { ViewCopies } from '../../src/workers/render/viewCopies';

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
const OPEN = LAYER_PASSWORDS[ENCRYPTED]?.user ?? '';

async function open(bytes: Uint8Array, password?: string): Promise<PdfDocumentObject> {
  const id = `ld-${String(++seq)}`;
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

const copies = () =>
  new ViewCopies(mod, native, {
    openedLength: (id: string) => tracker.openedLength(id),
    password: (id: string) => tracker.copyPassword(id),
  });

/** Legend swatches inked on page 0 of document `id` (the layer corpus probes). */
function shownKeys(file: string, id: string, pagePtr?: number): string[] {
  const f = layerFile(file);
  const ref = pagePtr === undefined ? acquirePage(native, id, 0) : null;
  const page = pagePtr ?? ref?.pagePtr ?? 0;
  const scale = 0.5;
  try {
    const w = Math.ceil(f.width * scale);
    const h = Math.ceil(f.height * scale);
    const bmp = rawCall(mod, 'FPDFBitmap_Create', w, h, 0);
    rawCall(mod, 'FPDFBitmap_FillRect', bmp, 0, 0, w, h, 0xffffffff);
    rawCall(mod, 'FPDF_RenderPageBitmap', bmp, page, 0, 0, w, h, 0, 0);
    const buf = rawCall(mod, 'FPDFBitmap_GetBuffer', bmp);
    const heap = (mod.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
    const px = heap.slice(buf, buf + w * h * 4);
    rawCall(mod, 'FPDFBitmap_Destroy', bmp);
    const inked = (x: number, y: number): boolean => {
      const o = (Math.round((f.height - y) * scale) * w + Math.round(x * scale)) * 4;
      return Math.min(px[o] ?? 255, px[o + 1] ?? 255, px[o + 2] ?? 255) < 215;
    };
    return f.probes.filter((p) => p.layer && inked(p.at[0], p.at[1])).map((p) => p.layer);
  } finally {
    ref?.release();
  }
}

const idOf = (file: string, key: string): number => {
  const l = layerFile(file).layers.find((x) => x.key === key);
  if (!l) throw new Error(`no layer ${key}`);
  return l.id;
};
const all = (file: string) => layerFile(file).layers.map((l) => l.key);
const without = (keys: string[], drop: string[]) => keys.filter((k) => !drop.includes(k));
/** Every layer's state with `hidden` off (what the app sends: the view's full states). */
const view = (file: string, hidden: string[]): Record<number, boolean> =>
  Object.fromEntries(layerFile(file).layers.map((l) => [l.id, l.on && !hidden.includes(l.key)]));

async function rootOf(bytes: Uint8Array, password?: string): Promise<PdfDict> {
  const r = await PdfReader.open(bytes, inflate, password ? { password } : {});
  const root = await r.resolve(r.trailer.get('Root'));
  if (!isDict(root)) throw new Error('no catalog');
  return root;
}

describe('the view copy (layers and Thin Lines in one copy)', () => {
  it('draws switched layers from a copy; the default view draws the document', async () => {
    const doc = await open(layerFileBytes(PLAN));
    const c = copies();
    expect(await c.page(doc.id, 0, { thin: false, layers: view(PLAN, []) })).toBeNull();
    const p = await c.page(doc.id, 0, { thin: false, layers: view(PLAN, ['walls', 'piping']) });
    if (!p) throw new Error('no copy');
    try {
      expect(shownKeys(PLAN, p.docId, p.pagePtr)).toEqual(without(all(PLAN), ['walls', 'piping']));
    } finally {
      p.release();
    }
    // The document itself still draws every layer.
    expect(shownKeys(PLAN, doc.id)).toEqual(all(PLAN));
    // The same view again: the same copy, no new patch.
    const again = await c.page(doc.id, 0, {
      thin: false,
      layers: view(PLAN, ['walls', 'piping']),
    });
    again?.release();
    expect(c.stats).toMatchObject({ opened: 1, patched: 1 });
    // Thin Lines with the same layers: one more copy (tiles), the other stays for thumbnails.
    const thin = await c.page(doc.id, 0, { thin: true, layers: view(PLAN, ['walls', 'piping']) });
    thin?.release();
    expect(c.openCount).toBe(2);
    await c.closeThin();
    expect(c.openCount).toBe(1);
    await c.closeAll();
    await native.closeDocument(doc).toPromise();
  });

  it('switches the layers of an encrypted file', async () => {
    const doc = await open(layerFileBytes(ENCRYPTED), OPEN);
    const c = copies();
    const p = await c.page(doc.id, 0, { thin: false, layers: view(ENCRYPTED, ['walls']) });
    if (!p) throw new Error('no copy');
    try {
      expect(shownKeys(ENCRYPTED, p.docId, p.pagePtr)).toEqual(without(all(ENCRYPTED), ['walls']));
    } finally {
      p.release();
    }
    await c.closeAll();
    await native.closeDocument(doc).toPromise();
  });
});

describe('Save as file’s default', () => {
  it('writes /D in the next Ctrl+S, keeping /AS and /Usage, and draws as shown', async () => {
    const bytes = layerFileBytes(PLAN);
    const doc = await open(bytes);
    const states = new Map(
      Object.entries(view(PLAN, ['walls', 'elec'])).map(([k, v]) => [Number(k), v]),
    );
    expect(await tracker.stageLayerDefault(doc.id, states)).toBe(true);
    expect(tracker.dirtyState(doc.id).staged).toBe(1);
    const save = tracker.saveIncremental(doc.id);
    expect(save.tail.length).toBeGreaterThan(0);
    const saved = new Uint8Array([...bytes, ...save.tail]);
    // Only the catalog (the corpus keeps /OCProperties there) is written.
    expect(save.kept).toEqual([1]);
    const list = await readLayers(saved, inflate);
    expect(
      list.layers
        .filter((l) => !l.on)
        .map((l) => l.id)
        .sort(),
    ).toEqual([idOf(PLAN, 'walls'), idOf(PLAN, 'elec')].sort());
    const d = rootOf(saved).then((r) =>
      (r.get('OCProperties') as PdfDict).get('D'),
    ) as Promise<PdfDict>;
    expect((await d).has('AS')).toBe(true);
    expect((await d).has('Order')).toBe(true);
    tracker.commit(doc.id, save.tail.length);
    const reopened = await open(saved);
    // Sub-layers of a hidden parent stay drawn (nesting is the app's view; the file says what /D says).
    expect(shownKeys(PLAN, reopened.id)).toEqual(without(all(PLAN), ['walls', 'elec']));
    await native.closeDocument(reopened).toPromise();

    // A later save that does not touch the catalog writes no catalog.
    const page = doc.pages[0];
    if (!page) throw new Error('no page');
    const note = {
      id: 'ld-note',
      type: PdfAnnotationSubtype.SQUARE,
      pageIndex: 0,
      rect: { origin: { x: 100, y: 100 }, size: { width: 40, height: 40 } },
      strokeColor: '#E44234',
      color: 'transparent',
      strokeWidth: 2,
      opacity: 1,
      flags: ['print'],
      author: 'M15-03',
      created: new Date(Date.UTC(2026, 10, 30)),
      modified: new Date(Date.UTC(2026, 10, 30)),
    };
    await native.createPageAnnotation(doc, page, note as never).toPromise();
    tracker.recordMutation('createPageAnnotation', [doc, page, note]);
    const next = tracker.saveIncremental(doc.id);
    expect(next.kept).not.toContain(1);
    tracker.commit(doc.id, next.tail.length);

    // Undo after the save: the file's earlier defaults are written back.
    expect(await tracker.stageLayerDefault(doc.id, null)).toBe(true);
    const back = tracker.saveIncremental(doc.id);
    const restored = new Uint8Array([...saved, ...next.tail, ...back.tail]);
    expect((await readLayers(restored, inflate)).layers.every((l) => l.on)).toBe(true);
    await native.closeDocument(doc).toPromise();
  });

  it('an undo before any save drops the staged default (nothing to write)', async () => {
    const doc = await open(layerFileBytes(PLAN));
    await tracker.stageLayerDefault(doc.id, new Map([[idOf(PLAN, 'walls'), false]]));
    expect(await tracker.stageLayerDefault(doc.id, null)).toBe(false);
    expect(tracker.saveIncremental(doc.id).tail.length).toBe(0);
    await native.closeDocument(doc).toPromise();
  });

  it('writes the default into an encrypted file with its key', async () => {
    const bytes = layerFileBytes(ENCRYPTED);
    const doc = await open(bytes, OPEN);
    const states = new Map(
      Object.entries(view(ENCRYPTED, ['walls'])).map(([k, v]) => [Number(k), v]),
    );
    await tracker.stageLayerDefault(doc.id, states);
    const saved = new Uint8Array([...bytes, ...tracker.saveIncremental(doc.id).tail]);
    const list = await readLayers(saved, inflate, { password: OPEN });
    expect(list.layers.filter((l) => !l.on).map((l) => l.id)).toEqual([idOf(ENCRYPTED, 'walls')]);
    // Its strings (the configuration's name, the /Order headings) still read.
    expect(list.layers.map((l) => l.name)).toEqual(layerFile(ENCRYPTED).layers.map((l) => l.name));
    const reopened = await open(saved, OPEN);
    expect(shownKeys(ENCRYPTED, reopened.id)).toEqual(without(all(ENCRYPTED), ['walls']));
    await native.closeDocument(reopened).toPromise();
    await native.closeDocument(doc).toPromise();
  });
});
