// Import as layer (M15-11, D-82, ADR-036 Amendment 2 decision 3): the pure
// rules (test-first), then the Work worker's route on the page corpus, applied
// and saved as the app does (SaveTracker, one incremental Ctrl+S): a source
// with four layers placed behind a drawing that has layers of its own, its
// layers as sub-layers; the letterhead one to one in front with opacity and a
// tint; Move or resize; Delete. Every saved file passes qpdf --check.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { PdfiumNative } from '@embedpdf/engines/pdfium';
import type { PdfDocumentObject } from '@embedpdf/models';
import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import { beforeAll, describe, expect, it } from 'vitest';
import { pageBytes } from '../../e2e/fixtures/page-corpus/index';
import {
  layerNameFrom,
  movedPlacement,
  pairTargets,
  previewBox,
  startPlacement,
} from '../../src/model/importLayer';
import { readLayers } from '../../src/model/ocg';
import { PdfRef, PdfString, isDict } from '../../src/model/pdf/objects';
import { PdfReader, inflateStream } from '../../src/model/pdf/reader';
import { concatBytes } from '../../src/workers/render/save/bytes';
import { SaveTracker } from '../../src/workers/render/save/tracker';
import {
  deleteImportLayer,
  importAsLayer,
  mapOrder,
  moveImports,
  nestUnder,
  readImportLayers,
  readImports,
  type ImportJob,
} from '../../src/workers/work/importLayer';
import { readTriya } from '../../src/workers/work/pageContent/content';
import { Edit } from '../../src/workers/work/pageContent/edit';

describe('which source page goes where', () => {
  it('repeats one source page on every target page', () => {
    expect(pairTargets(1, [0, 2, 5], 'repeat')).toEqual([
      { page: 0, source: 0 },
      { page: 2, source: 0 },
      { page: 5, source: 0 },
    ]);
  });

  it('places source pages one to one as far as both lists go', () => {
    expect(pairTargets(2, [3, 4, 5], 'oneToOne')).toEqual([
      { page: 3, source: 0 },
      { page: 4, source: 1 },
    ]);
  });

  it('starts centred on the page, and names the layer after the file', () => {
    expect(startPlacement({ w: 1190, h: 842 }, 0.5, -90)).toEqual({
      cx: 595,
      cy: 421,
      scale: 0.5,
      rotation: 270,
    });
    expect(layerNameFrom('Letterhead A4.PDF')).toBe('Letterhead A4');
  });

  it('moves every page of a layer as the preview was moved, scaled and turned', () => {
    const from = { cx: 100, cy: 100, scale: 1, rotation: 0 };
    const to = { cx: 130, cy: 90, scale: 0.5, rotation: 90 };
    expect(movedPlacement({ cx: 400, cy: 300, scale: 0.8, rotation: 270 }, from, to)).toEqual({
      cx: 430,
      cy: 290,
      scale: 0.4,
      rotation: 0,
    });
  });

  it('draws the preview box centred on the placement at the view zoom', () => {
    expect(
      previewBox({ w: 200, h: 100 }, { cx: 300, cy: 200, scale: 0.5, rotation: 90 }, 2),
    ).toEqual({ left: 500, top: 350, width: 200, height: 100, rotate: 90 });
  });
});

describe('the source layers in /Order', () => {
  const r = (n: number) => new PdfRef(n);
  it('keeps the source nesting, mapped to the copies, under the import layer', () => {
    const src = [r(1), [r(2), r(3)], PdfString.of('x'), r(4)];
    const mapped = mapOrder(
      src,
      new Map([
        [1, 11],
        [2, 12],
        [4, 14],
      ]),
      [1, 2, 3, 4],
    );
    expect(mapped).toEqual([r(11), [r(12)], PdfString.of('x'), r(14)]);
    // A new layer goes at the end with its children; an earlier one gets more children.
    expect(nestUnder([r(5)], 20, [r(11)])).toEqual([r(5), r(20), [r(11)]]);
    expect(nestUnder([r(20), [r(11)], r(5)], 20, [r(30)])).toEqual([r(20), [r(11), r(30)], r(5)]);
  });
});

const require = createRequire(import.meta.url);
const hasQpdf = spawnSync('qpdf', ['--version']).status === 0;
const slice = { checkpoint: () => Promise.resolve(), signal: new AbortController().signal };
const NOW = 'D:20261130120000Z';
let mod: WrappedPdfiumModule;
let native: PdfiumNative;
let tracker: SaveTracker;
let seq = 0;

beforeAll(async () => {
  mod = await init({ wasmBinary: readFileSync(require.resolve('@embedpdf/pdfium/pdfium.wasm')) });
  native = new PdfiumNative(mod, { fontFallback: null });
  tracker = new SaveTracker(mod, native);
});

/** A document as the app holds it: opened, changed through the Work worker's route, saved. */
class Doc {
  doc!: PdfDocumentObject;
  saved: Uint8Array;
  constructor(bytes: Uint8Array) {
    this.saved = bytes;
  }
  async open(): Promise<this> {
    const id = `imp-${String(++seq)}`;
    this.doc = await native
      .openDocumentBuffer({ id, content: this.saved.slice().buffer })
      .toPromise();
    tracker.opened(id, this.saved);
    await tracker.securityReady(id);
    return this;
  }
  async reader(): Promise<PdfReader> {
    const snap = await tracker.snapshot(this.doc.id);
    return PdfReader.open(concatBytes([this.saved, snap.tail]), inflateStream);
  }
  async change<T>(build: (e: Edit) => Promise<T>): Promise<T> {
    const e = new Edit(await this.reader());
    const out = await build(e);
    this.doc = await tracker.applyObjects(this.doc.id, e.objects(), e.firstNew, 'modify');
    return out;
  }
  async save(): Promise<{ bytes: Uint8Array; tail: Uint8Array }> {
    const s = await tracker.save(this.doc.id);
    tracker.commit(this.doc.id, s.tail.length);
    const bytes = concatBytes([this.saved, s.tail]);
    const tail = s.tail;
    this.saved = bytes;
    return { bytes, tail };
  }
}

async function source(file: string) {
  const bytes = pageBytes(file);
  const doc = await native
    .openDocumentBuffer({ id: `src-${String(++seq)}`, content: bytes.slice().buffer })
    .toPromise();
  return { engineId: doc.id, reader: await PdfReader.open(bytes, inflateStream) };
}

const env = () => ({ mod, native, inflate: inflateStream, slice, progress: () => undefined });

function qpdfOk(bytes: Uint8Array): boolean {
  if (!hasQpdf) return true;
  const dir = mkdtempSync(join(tmpdir(), 'imp-'));
  const f = join(dir, 'x.pdf');
  writeFileSync(f, bytes);
  return spawnSync('qpdf', ['--check', f]).status === 0;
}

const job = (over: Partial<ImportJob>): ImportJob => ({
  sourcePages: [0],
  targets: [{ page: 0, source: 0 }],
  place: { cx: 595.3, cy: 420.9, scale: 1, rotation: 0 },
  z: 'behind',
  opacity: 1,
  tint: null,
  layer: { name: 'Structure' },
  id: 'imp-1',
  now: NOW,
  ...over,
});

describe('Import as layer on the page corpus', () => {
  it('places a source with four layers behind a drawing with layers, its layers as sub-layers', async () => {
    const target = await new Doc(pageBytes('06_target_with_2_layers.pdf')).open();
    const before = await (await target.reader()).pages();
    const own = before[0]?.dict.get('Contents');
    const src = await source('02_overlay_source_4_layers.pdf');
    const r = await target.change((e) => importAsLayer(env(), e, src, job({})));
    expect(r.pages).toEqual([0]);
    const { bytes } = await target.save();
    expect(qpdfOk(bytes)).toBe(true);

    const list = await readLayers(bytes, inflateStream);
    const names = list.layers.map((l) => [l.name, l.depth ?? 0, l.on]);
    // The target's own two layers stay first; the import's layer, its sub-layers nested as in the source.
    expect(names.slice(0, 2)).toEqual([
      ['A-WALLS', 0, true],
      ['M-PIPING', 0, true],
    ]);
    expect(names[2]).toEqual(['Structure', 0, true]);
    const subs = list.layers.filter((l) => l.parent === list.layers[2]?.id || (l.depth ?? 0) > 1);
    expect(subs.map((l) => l.name).sort()).toEqual(['Columns', 'Grid', 'Notes', 'Setting-out']);
    expect(list.layers.find((l) => l.name === 'Notes')?.on).toBe(false);
    expect(list.layers.find((l) => l.name === 'Setting-out')?.depth).toBe(2);

    // The page's own content stream is untouched, wrapped between ours.
    const reader = await PdfReader.open(bytes, inflateStream);
    const page = (await reader.pages())[0]?.dict;
    const contents = page?.get('Contents');
    expect(Array.isArray(contents) && contents.length).toBe(3);
    expect(Array.isArray(contents) ? contents[1] : null).toEqual(own);
    const e = new Edit(reader);
    if (!page) throw new Error('no page');
    const t = await readTriya(e, page);
    expect(t.imports).toHaveLength(1);
    expect(await readImportLayers(e)).toEqual([
      { layer: list.layers[2]?.id, subs: expect.any(Array) as unknown },
    ]);
  });

  it('places the letterhead one to one in front, moves it later and deletes the layer', async () => {
    const target = await new Doc(pageBytes('01_sheet_set_A3_6_sheets.pdf')).open();
    const src = await source('03_letterhead_A4.pdf');
    const r = await target.change((e) =>
      importAsLayer(
        env(),
        e,
        src,
        job({
          targets: [
            { page: 1, source: 0 },
            { page: 2, source: 0 },
          ],
          z: 'front',
          opacity: 0.4,
          tint: [0, 90, 200],
          layer: { name: 'Letterhead' },
          place: { cx: 300, cy: 420, scale: 0.5, rotation: 90 },
        }),
      ),
    );
    expect(r.pages).toEqual([1, 2]);
    let { bytes } = await target.save();
    expect(qpdfOk(bytes)).toBe(true);
    {
      // Opacity through one shared state; the layer by its name.
      const rd = await PdfReader.open(bytes, inflateStream);
      const res = await rd.resolve((await rd.pages())[1]?.dict.get('Resources'));
      const gs = isDict(res) ? await rd.resolve(res.get('ExtGState')) : undefined;
      const st = isDict(gs)
        ? await rd.resolve([...gs].find(([k]) => k.startsWith('TrG'))?.[1])
        : undefined;
      expect(isDict(st) ? st.get('ca') : null).toBeCloseTo(0.4, 5);
      expect((await readLayers(bytes, inflateStream)).layers.map((l) => l.name)).toEqual([
        'Letterhead',
      ]);
    }

    // Move or resize: only the matrix changes (the pages' Triya streams and data).
    const from = { cx: 300, cy: 420, scale: 0.5, rotation: 90 };
    const to = { cx: 340, cy: 400, scale: 0.25, rotation: 90 };
    const moved = await target.change((e) => moveImports(e, r.layer, from, to, NOW, slice));
    expect(moved).toEqual([1, 2]);
    const s2 = await target.save();
    expect(qpdfOk(s2.bytes)).toBe(true);
    expect(s2.tail.length).toBeLessThan(6000);
    const placed = await readImports(new Edit(await target.reader()), r.layer, slice);
    expect(placed.map((p) => [p.page, p.place])).toEqual([
      [1, { cx: 340, cy: 400, scale: 0.25, rotation: 90 }],
      [2, { cx: 340, cy: 400, scale: 0.25, rotation: 90 }],
    ]);

    // Delete: the content leaves the pages and the layer leaves the file.
    await target.change((e) => deleteImportLayer(e, r.layer, NOW, slice));
    ({ bytes } = await target.save());
    expect(qpdfOk(bytes)).toBe(true);
    const reader = await PdfReader.open(bytes, inflateStream);
    const e = new Edit(reader);
    for (const pg of await reader.pages())
      expect((await readTriya(e, pg.dict)).imports).toEqual([]);
    expect(await readImportLayers(e)).toEqual([]);
    expect((await readLayers(bytes, inflateStream)).layers).toEqual([]);
  });
});
