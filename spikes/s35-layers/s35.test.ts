// Spike S35 (M15-01, D-80, D-81, ADR-036 Amendment 1): the findings kept as tests.
// PDFium (the app's engine) only, so they run anywhere; Poppler rows are added
// where pdftoppm is installed. pdf.js, Acrobat Reader and the second desktop
// editor are in RESULTS.md and the owner's check.
/* eslint-disable @typescript-eslint/no-non-null-assertion -- corpus layers known to exist (spike code) */
import { beforeAll, describe, expect, it } from 'vitest';
import {
  layerFile,
  layerFileBytes,
  layersManifest,
} from '../../e2e/fixtures/layer-corpus/index.ts';
import { PdfReader, inflateStream } from '../../src/model/pdf/reader.ts';
import { layerCopy } from '../../src/workers/shared/layerCopy.ts';
import { engine, type Engine } from '../s34-measure-markups/engine.ts';
import { checkAnnotTiles, checkMarkups, checkMatrix, checkProbes, checkSaves } from './check.ts';
import { buildPack, type PackFile } from './pack.ts';
import { defaultStates, viewCopyBytes } from './viewPatch.ts';

let e: Engine;
let pack: PackFile[];

beforeAll(async () => {
  e = await engine();
  pack = await buildPack(e);
}, 120_000);

const f01 = () => layerFile('01_cad_plan_8_layers.pdf');
const hiding = (keys: string[], file = f01()) =>
  Object.fromEntries(keys.map((k) => [file.layers.find((l) => l.key === k)!.id, false]));

describe('S35 layer corpus', () => {
  it('has the CAD-style plan: 8 top layers, nested, never-print and locked', () => {
    const f = f01();
    const top = f.layers.filter((l) => !l.parent);
    expect(top.length).toBeGreaterThanOrEqual(8);
    expect(f.layers.some((l) => l.parent)).toBe(true);
    expect(f.layers.some((l) => l.print === 'never')).toBe(true);
    expect(f.layers.some((l) => l.locked)).toBe(true);
  });

  it('lists every file, the two made at test time included', () => {
    const m = layersManifest();
    expect(m.files.map((f) => f.file)).toEqual(
      expect.arrayContaining([
        '01_cad_plan_8_layers.pdf',
        '02_layers_off_by_default.pdf',
        '03_markups_on_layers.pdf',
        '04_offpage_markups_and_links.pdf',
        '05_encrypted_layers.pdf',
      ]),
    );
    expect(layerFile('04_offpage_markups_and_links.pdf').links.length).toBeGreaterThanOrEqual(15);
  });

  it('opens the encrypted file only with its password, and reads its layers', async () => {
    const bytes = layerFileBytes('05_encrypted_layers.pdf');
    const r = await PdfReader.open(bytes, inflateStream, { password: 'layers-open' });
    expect(r.encrypted).toBe(true);
    const d = await defaultStates(r);
    expect(d?.ocgs.length).toBe(layerFile('05_encrypted_layers.pdf').layers.length);
  });
});

describe('S35 markups on layers (annotation /OC + appearance in marked content)', () => {
  it('PDFium honours only the wrapped appearance; /OC on the markup alone is drawn', async () => {
    const m = await checkMatrix(e, null);
    const row = (how: string, layer: string) => m.find((x) => x.how === how && x.layer === layer)!;
    expect(row('/OC on the markup', 'off in /D').pdfiumScreen).toBe(true);
    expect(row('/OC on the markup', 'never print').pdfiumPrint).toBe(true);
    expect(row('/OC on its appearance form', 'off in /D').pdfiumScreen).toBe(true);
    for (const how of ['appearance content in BDC', '/OC on the markup + appearance in BDC']) {
      expect(row(how, 'off in /D').pdfiumScreen, how).toBe(false);
      expect(row(how, 'never print').pdfiumScreen, how).toBe(true);
      expect(row(how, 'never print').pdfiumPrint, how).toBe(false);
    }
  });

  it('shows, hides and prints every markup kind with its layer', async () => {
    const [q1, q2] = pack;
    const rows = [
      ...(await checkMarkups(e, null, q1!, [
        { name: 'default', hide: [], print: false },
        { name: 'Markups hidden', hide: ['markups'], print: false },
        { name: 'print', hide: [], print: true },
      ])),
      ...(await checkMarkups(e, null, q2!, [
        { name: 'default', hide: [], print: false },
        { name: 'print', hide: [], print: true },
      ])),
    ];
    // Poppler ignores /AS, so it shows a print-only layer on screen (a known viewer difference).
    const wrong = rows.filter(
      (r) =>
        r.expected !== null &&
        r.expected !== r.shown &&
        !(r.engine === 'Poppler' && r.layer === 'printonly'),
    );
    expect(wrong.map((r) => `${r.file} ${r.scenario} ${r.engine} ${r.nm}`)).toEqual([]);
    expect(new Set(q1!.markups.map((m) => m.kind)).size).toBeGreaterThanOrEqual(10);
  }, 120_000);

  it('keeps /OC, the wrapped appearances, the layers and their order after other saves', async () => {
    for (const s of await checkSaves(e, pack[0]!)) {
      expect(s.markupsOnLayers, s.route).toBe(s.of);
      expect(s.wrappedAppearances, s.route).toBe(s.of);
      expect(s.orderKept, s.route).toBe(true);
      expect(s.hiddenStillHidden, s.route).toBe(true);
    }
  }, 120_000);

  it("draws a hidden layer's markup in the app's annotation tiles (M15-05 filters by layer)", async () => {
    const tiles = await checkAnnotTiles(e, pack[0]!);
    expect(tiles.find((t) => t.layer === 'hidden')!.drawnPixels).toBeGreaterThan(100);
  });
});

describe('S35 drawing layer copies', () => {
  it('hides a never-print layer with /Usage /View on screen (as the app’s layer copy now does)', async () => {
    const bytes = layerFileBytes(f01().file);
    const states = hiding(['walls', 'vports']);
    const screen = (rows: Awaited<ReturnType<typeof checkProbes>>) =>
      rows.filter((r) => r.engine === 'PDFium' && r.scenario === 'screen');
    const now = await viewCopyBytes(bytes, states, inflateStream, { auto: 'drop' });
    expect(
      screen(await checkProbes(e, null, f01().file, now, ['walls', 'vports'])).every(
        (r) => r.expected === r.shown,
      ),
    ).toBe(true);
    // The app's layer copy (M15-03 built it on this route): the same on screen.
    const app = await layerCopy(bytes, states, inflateStream);
    const built = screen(await checkProbes(e, null, f01().file, app, ['walls', 'vports']));
    expect(built.find((r) => r.layer === 'vports')?.shown).toBe(false);
  });

  it('writes the default on a plain and an encrypted file, keeping never-print out of print', async () => {
    const [, , , q4, q5] = pack;
    for (const [q, file] of [
      [q4!, '01_cad_plan_8_layers.pdf'],
      [q5!, '05_encrypted_layers.pdf'],
    ] as const) {
      const rows = await checkProbes(
        e,
        null,
        file,
        q.bytes,
        ['walls', 'elec', 'light', 'power'],
        q.password ?? '',
      );
      expect(
        rows
          .filter((r) => r.expected !== r.shown)
          .map((r) => `${q.file} ${r.engine} ${r.scenario} ${r.layer}`),
      ).toEqual([]);
    }
  });

  it('makes a screen copy of an encrypted file (today’s layer copy refuses it)', async () => {
    const f = layerFile('05_encrypted_layers.pdf');
    const copy = await viewCopyBytes(
      layerFileBytes(f.file),
      hiding(['walls', 'hot'], f),
      inflateStream,
      {
        auto: 'drop',
        password: 'layers-open',
      },
    );
    const rows = await checkProbes(e, null, f.file, copy, ['walls', 'hot'], 'layers-open');
    expect(rows.filter((r) => r.scenario === 'screen' && r.expected !== r.shown)).toEqual([]);
  });
});
