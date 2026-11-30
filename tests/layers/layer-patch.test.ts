// M15-03 (D-80, ADR-036 Amendment 1 decisions 5 and 6): the layer patch with
// S35's rules, drawn by PDFium (the app's engine) on the layer corpus. Each
// layer has a legend swatch (a probe point): inked when the layer is shown.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { inflateSync } from 'node:zlib';
import { PdfiumNative } from '@embedpdf/engines/pdfium';
import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import { beforeAll, describe, expect, it } from 'vitest';
import { LAYER_PASSWORDS, layerFile, layerFileBytes } from '../../e2e/fixtures/layer-corpus/index';
import { N, PdfRef, nameOf, type PdfDict, type PdfValue } from '../../src/model/pdf/objects';
import { PdfReader } from '../../src/model/pdf/reader';
import { acquirePage, rawCall } from '../../src/workers/render/pdfium';
import {
  buildLayerPatch,
  defaultConfig,
  holderKeys,
  holderWith,
  layerCopy,
  readLayerSource,
} from '../../src/workers/shared/layerCopy';

const inflate = (b: Uint8Array) => Promise.resolve(new Uint8Array(inflateSync(b)));
const require = createRequire(import.meta.url);
const FPDF_PRINTING = 0x800;
let mod: WrappedPdfiumModule;
let native: PdfiumNative;
let seq = 0;

beforeAll(async () => {
  mod = await init({ wasmBinary: readFileSync(require.resolve('@embedpdf/pdfium/pdfium.wasm')) });
  native = new PdfiumNative(mod, { fontFallback: null });
});

const PLAN = '01_cad_plan_8_layers.pdf';
const ENCRYPTED = '05_encrypted_layers.pdf';
const OPEN = LAYER_PASSWORDS[ENCRYPTED]?.user ?? '';

/** Which layers' legend swatches are inked, on screen or in print. */
async function shownKeys(
  file: string,
  bytes: Uint8Array,
  print: boolean,
  password = '',
): Promise<string[]> {
  const f = layerFile(file);
  const id = `lp${String(++seq)}`;
  const doc = await native
    .openDocumentBuffer({ id, content: bytes.slice().buffer }, { password })
    .toPromise();
  const ref = acquirePage(native, id, 0);
  const scale = 0.5;
  try {
    const w = Math.ceil(f.width * scale);
    const h = Math.ceil(f.height * scale);
    const bmp = rawCall(mod, 'FPDFBitmap_Create', w, h, 0);
    rawCall(mod, 'FPDFBitmap_FillRect', bmp, 0, 0, w, h, 0xffffffff);
    rawCall(
      mod,
      'FPDF_RenderPageBitmap',
      bmp,
      ref.pagePtr,
      0,
      0,
      w,
      h,
      0,
      print ? FPDF_PRINTING : 0,
    );
    const buf = rawCall(mod, 'FPDFBitmap_GetBuffer', bmp);
    const heap = (mod.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
    const px = heap.slice(buf, buf + w * h * 4);
    rawCall(mod, 'FPDFBitmap_Destroy', bmp);
    const inked = (x: number, y: number): boolean => {
      for (let dy = -1; dy <= 1; dy++)
        for (let dx = -1; dx <= 1; dx++) {
          const cx = Math.round(x * scale) + dx;
          const cy = Math.round((f.height - y) * scale) + dy;
          const o = (cy * w + cx) * 4;
          const [b, g, r] = [px[o] ?? 255, px[o + 1] ?? 255, px[o + 2] ?? 255];
          if (Math.max(255 - r, 255 - g, 255 - b) >= 40) return true;
        }
      return false;
    };
    return f.probes.filter((p) => p.layer && inked(p.at[0], p.at[1])).map((p) => p.layer);
  } finally {
    ref.release();
    await native.closeDocument(doc).toPromise();
  }
}

const idOf = (file: string, key: string): number => {
  const l = layerFile(file).layers.find((x) => x.key === key);
  if (!l) throw new Error(`no layer ${key}`);
  return l.id;
};
const hiding = (file: string, keys: string[]): Record<number, boolean> =>
  Object.fromEntries(keys.map((k) => [idOf(file, k), false]));
const allKeys = (file: string): string[] => layerFile(file).layers.map((l) => l.key);
const without = (keys: string[], drop: string[]): string[] => keys.filter((k) => !drop.includes(k));

describe('the /D writer', () => {
  it('lists every group in /ON or /OFF with /BaseState /ON and keeps the other keys', () => {
    const a = new PdfRef(5, 0);
    const b = new PdfRef(6, 0);
    const config: PdfDict = new Map<string, PdfValue>([
      ['BaseState', N('OFF')],
      ['ON', [a]],
      ['Order', [a, b]],
      ['Locked', [b]],
    ]);
    const next = defaultConfig(config, [a, b], (n) => n === 6);
    expect(nameOf(next.get('BaseState'))).toBe('ON');
    expect(next.get('ON')).toEqual([b]);
    expect(next.get('OFF')).toEqual([a]);
    expect(next.get('Order')).toEqual([a, b]);
    expect(next.get('Locked')).toEqual([b]);
    // The input is not changed.
    expect(nameOf(config.get('BaseState'))).toBe('OFF');
  });

  it('puts the new /D into whichever object holds it', async () => {
    const src = await readLayerSource(layerFileBytes(PLAN), inflate);
    // The corpus writes /OCProperties and /D straight into the catalog.
    expect(src.holder.kind).toBe('catalog');
    const config = defaultConfig(src.config, src.ocgs, () => true);
    const value = holderWith(src, config);
    expect((value.get('OCProperties') as PdfDict).get('D')).toBe(config);
    expect([...holderKeys(src, config).keys()]).toEqual(['OCProperties']);
  });
});

describe('the layer patch on the CAD plan', () => {
  it('screen: hides switched layers, a never-print one with /Usage /View included', async () => {
    const bytes = layerFileBytes(PLAN);
    const src = await readLayerSource(bytes, inflate);
    const copy = new Uint8Array([
      ...bytes,
      ...buildLayerPatch(src, hiding(PLAN, ['walls', 'vports']), 'screen'),
    ]);
    expect(await shownKeys(PLAN, copy, false)).toEqual(without(allKeys(PLAN), ['walls', 'vports']));
    // The file's own drawing is untouched.
    expect(await shownKeys(PLAN, bytes, false)).toEqual(allKeys(PLAN));
  });

  it('print: hidden layers and never-print layers stay out of print', async () => {
    const bytes = layerFileBytes(PLAN);
    const copy = await layerCopy(bytes, hiding(PLAN, ['walls', 'hot']), inflate, {
      mode: 'print',
    });
    expect(await shownKeys(PLAN, copy, true)).toEqual(
      without(allKeys(PLAN), ['walls', 'hot', 'vports']),
    );
    // Switching the never-print layer on does not print it.
    const on = await layerCopy(bytes, { [idOf(PLAN, 'vports')]: true }, inflate, {
      mode: 'print',
    });
    expect(await shownKeys(PLAN, on, true)).not.toContain('vports');
  });

  it('default: writes /D only, keeping /AS and /Usage', async () => {
    const bytes = layerFileBytes(PLAN);
    const copy = await layerCopy(bytes, hiding(PLAN, ['walls', 'elec']), inflate, {
      mode: 'default',
    });
    const r = await PdfReader.open(copy, inflate);
    const root = await r.resolve(r.trailer.get('Root'));
    const props = (root as PdfDict).get('OCProperties') as PdfDict;
    const d = props.get('D') as PdfDict;
    expect(d.get('AS')).toBeDefined();
    expect((d.get('OFF') as PdfRef[]).map((x) => x.num).sort()).toEqual(
      [idOf(PLAN, 'walls'), idOf(PLAN, 'elec')].sort(),
    );
    const vports = await r.get(idOf(PLAN, 'vports'));
    expect((vports as PdfDict).has('Usage')).toBe(true);
    // Never-print stays out of print; on screen, hidden ones are hidden.
    expect(await shownKeys(PLAN, copy, true)).not.toContain('vports');
    expect(await shownKeys(PLAN, copy, false)).not.toContain('walls');
  });

  it('screen and print on the encrypted file, with its password', async () => {
    const bytes = layerFileBytes(ENCRYPTED);
    const states = hiding(ENCRYPTED, ['walls', 'hot']);
    const screen = await layerCopy(bytes, states, inflate, { password: OPEN });
    expect(await shownKeys(ENCRYPTED, screen, false, OPEN)).toEqual(
      without(allKeys(ENCRYPTED), ['walls', 'hot']),
    );
    const print = await layerCopy(bytes, states, inflate, { password: OPEN, mode: 'print' });
    expect(await shownKeys(ENCRYPTED, print, true, OPEN)).toEqual(
      without(allKeys(ENCRYPTED), ['walls', 'hot', 'vports']),
    );
  });

  it('builds a later patch from the objects read once', async () => {
    const bytes = layerFileBytes(PLAN);
    const src = await readLayerSource(bytes, inflate);
    const t0 = performance.now();
    for (let i = 0; i < 20; i++)
      buildLayerPatch(src, { [idOf(PLAN, 'grid')]: i % 2 === 0 }, 'screen');
    expect(performance.now() - t0).toBeLessThan(200);
  });
});
