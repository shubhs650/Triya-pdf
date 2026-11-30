// Spike S36 (M15-02, D-82, D-86): builds the owner packs, checks them and
// measures the 500-page costs.
//   node --import ./spikes/shared/ts-ext.ts spikes/s36-page-content/run-node.ts [--pictures <dir>] [--pages <n>]
// Writes:
//   Synthetic PDF Corpus/pages/interop/S36_*.pdf   (committed: the owner's test files)
//   test-results/s36-node.json                      (the numbers in RESULTS.md)
//   <dir>/pdfium-*.png with --pictures               (PDFium pictures, not committed)
import { execFileSync } from 'node:child_process';
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bigSet, pageBytes } from '../../e2e/fixtures/page-corpus/index.ts';
import { encodePng } from '../../src/workers/work/png.ts';
import { engine } from '../s34-measure-markups/engine.ts';
import {
  colourCount,
  diff,
  hueCount,
  layersOf,
  markFonts,
  ownStreams,
  render,
  triyaOf,
  withLayers,
  type Image,
} from './check.ts';
import { importAsLayer, moveImport } from './importLayer.ts';
import { setPageLabels } from './labels.ts';
import { applyMarks, readMarks, type MarkSpec } from './marks.ts';
import {
  FILES,
  NOW,
  joinLayers,
  packImport,
  packLabels,
  packMarks,
  packTurned,
  type Pack,
} from './pack.ts';
import { Session } from './session.ts';
import { PdfReader, inflateStream } from '../../src/model/pdf/reader.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const PACK_DIR = join(ROOT, 'Synthetic PDF Corpus/pages/interop');
const JSON_OUT = join(ROOT, 'test-results/s36-node.json');
const arg = (k: string): string | undefined => {
  const i = process.argv.indexOf(k);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const PICS = arg('--pictures');
const BIG = Number(arg('--pages') ?? 500);

const e = await engine();
const report: Record<string, unknown> = {};
const log = (...a: unknown[]) => {
  console.log(...a);
};

// ---------------------------------------------------------------- packs
mkdirSync(PACK_DIR, { recursive: true });
const packs: Pack[] = [];
for (const build of [packImport, packTurned, packMarks, packLabels]) {
  const p = await build(e);
  packs.push(p);
  writeFileSync(join(PACK_DIR, p.file), p.bytes);
  log(`${p.file}: ${(p.bytes.length / 1e3).toFixed(1)} kB`);
  for (const s of p.steps)
    log(
      `  change: ${s.name}: ${String(s.objects)} objects, build ${s.ms.build.toFixed(0)} ms, apply ${s.ms.apply.toFixed(0)} ms`,
    );
  for (const s of p.saves)
    log(
      `  save:   ${s.name}: tail ${(s.tail / 1e3).toFixed(1)} kB, ${String(s.written.length)} objects`,
    );
}
report.packs = packs.map((p) => ({
  file: p.file,
  bytes: p.bytes.length,
  steps: p.steps,
  saves: p.saves.map((s) => ({ name: s.name, tail: s.tail, objects: s.written.length })),
}));

// ---------------------------------------------------------------- checks
const checks: Record<string, unknown> = {};
const qpdf = (bytes: Uint8Array, name: string): string => {
  const path = join(ROOT, 'test-results', `s36-${name}`);
  mkdirSync(join(ROOT, 'test-results'), { recursive: true });
  writeFileSync(path, bytes);
  try {
    execFileSync('qpdf', ['--check', path], { stdio: 'pipe' });
    return 'ok';
  } catch (err) {
    const out =
      (err as { stdout?: Buffer; code?: string }).code === 'ENOENT'
        ? 'qpdf not installed'
        : String((err as { stdout?: Buffer }).stdout ?? err);
    return out.includes('not installed') ? out : `ERRORS: ${out.slice(0, 300)}`;
  }
};
checks.qpdf = Object.fromEntries(packs.map((p) => [p.file, qpdf(p.bytes, p.file)]));

// 1. The pages' own content streams are never written by any save.
const untouched: Record<string, boolean> = {};
for (const p of packs) {
  const own = new Set((await ownStreams(p.original)).flat());
  untouched[p.file] = p.saves.every((s) => s.written.every((n) => !own.has(n)));
}
checks.ownStreamsUntouched = untouched;

// 2. An import's layer off = the page as it was (the import is wholly inside its layer).
const [pImport, pTurned, pMarks, pLabels] = packs as [
  Pack,
  Pack,
  Pack & { labels: (string | null)[][] },
  Pack & { labels: (string | null)[] },
];
const L1 = await layersOf(pImport.bytes);
checks.importLayers = L1;
const byName = (n: string) => L1.layers.find((l) => l.name === n)?.num ?? -1;
const SCALE = 0.5;
const orig = await render(e, pImport.original, [0, 1, 4], SCALE);
const allOn = await render(e, pImport.bytes, [0, 1, 4], SCALE);
const off = await render(
  e,
  await withLayers(pImport.bytes, {
    [byName('Structural overlay S-501')]: false,
    [byName('Letterhead (behind, 35 %)')]: false,
    [byName('Turned overlay (behind, green)')]: false,
  }),
  [0, 1, 4],
  SCALE,
);
const colsOff = await render(
  e,
  await withLayers(pImport.bytes, { [byName('Columns')]: false }),
  [1],
  SCALE,
);
const notesOn = await render(
  e,
  await withLayers(pImport.bytes, { [byName('Notes')]: true }),
  [1],
  SCALE,
);
const red: [number, number, number] = [217, 26, 26];
checks.layerSwitches = {
  importChangesPage: allOn.map((a, i) => diff(a, orig[i] as never)),
  importLayersOffEqualsOriginal: off.map((a, i) => diff(a, orig[i] as never)),
  redPixelsAllOn: colourCount(allOn[1] as never, red),
  redPixelsColumnsOff: colourCount(colsOff[0] as never, red),
  notesOnAddsInk: diff(notesOn[0] as never, allOn[1] as never),
};

// 3. Turned and cropped targets: the letterhead's blue lands top-left as displayed on both pages.
const t2 = await render(e, pTurned.bytes, [0, 1], SCALE);
const t2orig = await render(e, pTurned.original, [0, 1], SCALE);
const blue: [number, number, number] = [31, 79, 191];
checks.turnedPlacement = t2.map((img, i) => ({
  blueTopLeftQuarter: colourCount(img, blue, [0, 0, 0.5, 0.5]),
  blueElsewhere: colourCount(img, blue, [0.5, 0, 1, 1]) + colourCount(img, blue, [0, 0.5, 0.5, 1]),
  changed: diff(img, t2orig[i] as never),
}));

// 4. Joining a target's own layers.
const joined = await joinLayers(e);
const J = await layersOf(joined.bytes);
checks.joinExistingLayers = {
  order: J.order,
  layers: J.layers.map((l) => `${l.name}${l.on ? '' : ' (off)'}`),
};

// 5. Page marks: screen only vs print only, fonts, layers, labels and fields after page operations.
const M = await layersOf(pMarks.bytes);
const one = (imgs: Image[]): Image => {
  const img = imgs[0];
  if (!img) throw new Error('no picture');
  return img;
};
const viewImg = await render(e, pMarks.bytes, [0], 1);
const printImg = await render(e, pMarks.bytes, [0], 1, true);
const purple = (img: Image) =>
  hueCount(img, (r, g, b) => r - g > 60 && b - g > 60, [0.5, 0, 1, 0.15]);
const green = (img: Image) =>
  hueCount(img, (r, g, b) => g - r > 50 && g - b > 30, [0, 0, 0.5, 0.15]);
const markLayerOff = Object.fromEntries(M.layers.map((l) => [l.num, false]));
const marksOff = await render(e, await withLayers(pMarks.bytes, markLayerOff), [0], SCALE);
const marksOrig = await render(e, pMarks.original, [0], SCALE);
checks.pageMarks = {
  layers: M.layers,
  order: M.order,
  autoStateEntries: M.as,
  view: { printOnlyInk: purple(one(viewImg)), screenOnlyInk: green(one(viewImg)) },
  print: { printOnlyInk: purple(one(printImg)), screenOnlyInk: green(one(printImg)) },
  screenOnlySwitchedOff: green(
    (
      await render(
        e,
        await withLayers(pMarks.bytes, {
          [M.layers.find((l) => l.name === 'Screen only')?.num ?? -1]: false,
        }),
        [0],
        1,
      )
    )[0] as never,
  ),
  printOnlySwitchedOnInView: purple(
    (
      await render(
        e,
        await withLayers(pMarks.bytes, {
          [M.layers.find((l) => l.name === 'Print only')?.num ?? -1]: true,
        }),
        [0],
        1,
      )
    )[0] as never,
  ),
  allMarkLayersOffEqualsOriginal: diff(marksOff[0] as never, marksOrig[0] as never),
  fonts: await markFonts(pMarks.bytes),
  labelsAfterEachStep: pMarks.labels,
  triya: await triyaOf(pMarks.bytes),
};
checks.pageLabels = { want: pLabels.expect.labels, read: pLabels.labels };
checks.importTriya = await triyaOf(pImport.bytes);
const ownLabels = await (async () => {
  const s = await Session.open(e, pageBytes(FILES.labels));
  const l = s.labels();
  await s.close();
  return l;
})();
checks.existingLabels05 = ownLabels;
report.checks = checks;
log('checks:', JSON.stringify(checks, null, 1).slice(0, 4000));

// ---------------------------------------------------------------- 500 pages
const big = bigSet(BIG);
const perf: Record<string, unknown> = { pages: BIG, fileBytes: big.length };
{
  const s = await Session.open(e, big);
  const sheets = Array.from({ length: BIG }, (_, i) => `P-${String(1001 + i)}`);
  const marks: MarkSpec[] = [
    {
      id: 'header',
      name: 'Header',
      kind: 'Header',
      text: 'Large set · issued for review',
      spot: 'top-centre',
      family: 'inter',
      size: 9,
      colour: [0.1, 0.3, 0.75],
      opacity: 1,
      usage: 'both',
      margin: 3,
    },
    {
      id: 'footer',
      name: 'Footer',
      kind: 'Footer',
      text: 'Sheet {sheet} · Page {page} of {total}',
      spot: 'bottom-centre',
      family: 'inter',
      size: 8,
      colour: [0, 0, 0],
      opacity: 1,
      usage: 'both',
      margin: 3,
    },
  ];
  const fields = () => ({ sheets, date: '2026-11-30', file: 'large.pdf' });
  const t = async <T>(name: string, fn: () => Promise<T>): Promise<T> => {
    const t0 = performance.now();
    const r = await fn();
    perf[name] = { ...(perf[name] as object), ms: Math.round(performance.now() - t0) };
    return r;
  };
  const c1 = await t('labelsAndMarks', () =>
    s.change(async (ed) => {
      await setPageLabels(ed, sheets);
      return applyMarks(ed, e.faces, marks, fields(), NOW);
    }),
  );
  const s1 = await t('save1', () => s.save());
  perf.labelsAndMarks = {
    ...(perf.labelsAndMarks as object),
    objects: c1.objects,
    build: Math.round(c1.ms.build),
    apply: Math.round(c1.ms.apply),
    stats: c1.result,
  };
  perf.save1 = { ...(perf.save1 as object), tail: s1.tail, objects: s1.written.length };
  s.deletePages([9]);
  sheets.splice(9, 1);
  const c2 = await t('updateAfterDelete', () =>
    s.change(async (ed) => {
      await setPageLabels(ed, sheets);
      return applyMarks(ed, e.faces, marks, fields(), NOW, (await readMarks(ed)) ?? undefined);
    }),
  );
  const s2 = await t('save2', () => s.save());
  perf.updateAfterDelete = {
    ...(perf.updateAfterDelete as object),
    objects: c2.objects,
    build: Math.round(c2.ms.build),
    apply: Math.round(c2.ms.apply),
    fontsWritten: c2.result.fontsWritten,
  };
  perf.save2 = { ...(perf.save2 as object), tail: s2.tail, objects: s2.written.length };
  s.insertBlank(0, 1190.551, 841.89);
  sheets.unshift('G-000');
  const c3 = await t('updateAfterInsert', () =>
    s.change(async (ed) => {
      await setPageLabels(ed, sheets);
      return applyMarks(ed, e.faces, marks, fields(), NOW, (await readMarks(ed)) ?? undefined);
    }),
  );
  const s3 = await t('save3', () => s.save());
  perf.updateAfterInsert = {
    ...(perf.updateAfterInsert as object),
    objects: c3.objects,
    build: Math.round(c3.ms.build),
    apply: Math.round(c3.ms.apply),
    fontsWritten: c3.result.fontsWritten,
  };
  perf.save3 = { ...(perf.save3 as object), tail: s3.tail, objects: s3.written.length };
  // Labels only (no marks): one catalog object.
  const c4 = await t('labelsOnly', () =>
    s.change((ed) =>
      setPageLabels(
        ed,
        sheets.map((x) => x.replace('P-', 'M-')),
      ),
    ),
  );
  const s4 = await t('save4', () => s.save());
  perf.labelsOnly = {
    ...(perf.labelsOnly as object),
    objects: c4.objects,
    ranges: c4.result.length,
  };
  perf.save4 = { ...(perf.save4 as object), tail: s4.tail, objects: s4.written.length };
  // Import the letterhead behind every page, then move it on one page.
  const lb = pageBytes(FILES.letterhead);
  await e.native
    .openDocumentBuffer({ id: 's36-big-src', content: lb.slice().buffer }, {})
    .toPromise();
  const c5 = await t('importAllPages', () =>
    s.change((ed) =>
      importAsLayer(e, ed, {
        sourceId: 's36-big-src',
        sourceReader: null,
        sourcePages: [0],
        targets: Array.from({ length: BIG }, (_, page) => ({ page, source: 0 })),
        z: 'behind',
        opacity: 0.3,
        tint: null,
        layerName: 'Letterhead',
        id: 'imp-big',
        now: NOW,
      }),
    ),
  );
  const s5 = await t('save5', () => s.save());
  perf.importAllPages = {
    ...(perf.importAllPages as object),
    objects: c5.objects,
    build: Math.round(c5.ms.build),
    apply: Math.round(c5.ms.apply),
    stats: c5.result,
  };
  perf.save5 = { ...(perf.save5 as object), tail: s5.tail, objects: s5.written.length };
  const c6 = await t('moveOne', () =>
    s.change((ed) =>
      moveImport(ed, 3, 'imp-big', { cx: 300, cy: 300, scale: 0.5, rotation: 0 }, NOW),
    ),
  );
  const s6 = await t('save6', () => s.save());
  perf.moveOne = { ...(perf.moveOne as object), objects: c6.objects };
  perf.save6 = { ...(perf.save6 as object), tail: s6.tail, objects: s6.written.length };
  perf.finalBytes = s.saved.length;
  perf.labelsRead = s.labels().slice(0, 3);
  // Page dictionaries written by save1 that only the float32 re-serialization changed (no Triya data in them).
  const r1 = await PdfReader.open(s1.bytes, inflateStream);
  const pageNums = new Set((await r1.pages()).map((p) => p.num));
  perf.save1PageDicts = s1.written.filter((n) => pageNums.has(n)).length;
  await s.close();
}
report.perf = perf;
log('500 pages:', JSON.stringify(perf, null, 1));

mkdirSync(join(JSON_OUT, '..'), { recursive: true });
writeFileSync(JSON_OUT, JSON.stringify(report, null, 1));

if (PICS) {
  mkdirSync(PICS, { recursive: true });
  const put = async (name: string, img: { width: number; height: number; rgba: Uint8Array }) => {
    writeFileSync(join(PICS, `${name}.png`), await encodePng(img.rgba, img.width, img.height));
  };
  const pics: [string, Uint8Array, number, boolean][] = [];
  for (const p of packs) {
    const n = (await PdfReader.open(p.bytes, inflateStream).then((r) => r.pages())).length;
    for (let i = 0; i < n; i++)
      pics.push([`${p.file.replace('.pdf', '')}-p${String(i + 1)}`, p.bytes, i, false]);
  }
  pics.push(['S36_3_page_marks-p1-print', pMarks.bytes, 0, true]);
  for (const [name, bytes, page, print] of pics) {
    const [img] = await render(e, bytes, [page], 1, print);
    if (img) await put(`pdfium-${name}`, img);
  }
  await put(
    'pdfium-S36_1-p2-columns-off',
    (
      await render(e, await withLayers(pImport.bytes, { [byName('Columns')]: false }), [1], 1)
    )[0] as never,
  );
  await put(
    'pdfium-S36_1-p2-import-off',
    (
      await render(
        e,
        await withLayers(pImport.bytes, { [byName('Structural overlay S-501')]: false }),
        [1],
        1,
      )
    )[0] as never,
  );
}
