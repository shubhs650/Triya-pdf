// Spike S35 (M15-01, D-80, D-81): builds the owner's pack and checks it, and
// measures the on-screen route for drawing layer switches.
//   PDFJS_DIR=/path/with/node_modules/pdfjs-dist \
//   node --import ./spikes/shared/ts-ext.ts spikes/s35-layers/run-node.ts [pack|checks|route|all]
// Writes:
//   Synthetic PDF Corpus/layers/interop/S35_*.pdf  (committed: the owner's test files)
//   test-results/s35-node.json                     (the numbers in RESULTS.md)
// Needs Poppler (pdftoppm) and qpdf for those rows; pdf.js rows only with PDFJS_DIR.
/* eslint-disable @typescript-eslint/no-non-null-assertion -- corpus layers known to exist (spike code) */
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { layerFile, layerFileBytes } from '../../e2e/fixtures/layer-corpus/index.ts';
import { inflateStream } from '../../src/model/pdf/reader.ts';
import { layerCopy } from '../../src/workers/shared/layerCopy.ts';
import { engine } from '../s34-measure-markups/engine.ts';
import {
  checkAnnotTiles,
  checkMarkups,
  checkMatrix,
  checkNested,
  checkProbes,
  checkSaves,
  type MarkupRow,
  type ProbeRow,
} from './check.ts';
import { buildPack } from './pack.ts';
import { measureRoute } from './route.ts';
import { viewCopyBytes } from './viewPatch.ts';
import { Pdfjs, popplerVersion } from './viewers.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
export const PACK_DIR = join(ROOT, 'Synthetic PDF Corpus/layers/interop');
const JSON_OUT = join(ROOT, 'test-results/s35-node.json');
const what = process.argv[2] ?? 'all';

const e = await engine();
const out: Record<string, unknown> = { poppler: popplerVersion() };
const t0 = performance.now();
const pack = await buildPack(e);
out.packMs = performance.now() - t0;
mkdirSync(PACK_DIR, { recursive: true });
for (const f of pack) writeFileSync(join(PACK_DIR, f.file), f.bytes);
out.pack = pack.map((f) => ({
  file: f.file,
  question: f.question,
  bytes: f.bytes.length,
  markups: f.markups.length,
  onLayers: f.markups.filter((m) => m.layer).length,
  updateBytes: f.updateBytes,
}));
console.log('pack:');
for (const f of pack)
  console.log(
    `  ${f.file.padEnd(38)} ${(f.bytes.length / 1e3).toFixed(0).padStart(4)} kB, ${String(f.markups.length).padStart(2)} markups, layer update ${(f.updateBytes / 1e3).toFixed(1)} kB`,
  );

const tally = (rows: { expected: boolean | null; shown: boolean }[]) => {
  const right = rows.filter((r) => r.expected === null || r.expected === r.shown).length;
  return `${String(right)}/${String(rows.length)}`;
};
const wrong = (rows: MarkupRow[]) =>
  rows.filter((r) => r.expected !== null && r.expected !== r.shown);

if (what === 'checks' || what === 'all') {
  const pj = await Pdfjs.start();
  out.pdfjs = pj?.version ?? null;

  const matrix = await checkMatrix(e, pj);
  out.matrix = matrix;
  console.log('\nfour ways to put a markup on a layer (drawn?):');
  for (const m of matrix)
    console.log(
      `  ${m.how.padEnd(40)} ${m.layer.padEnd(12)} PDFium ${m.pdfiumScreen ? 'drawn ' : 'hidden'} / print ${m.pdfiumPrint ? 'drawn ' : 'hidden'}  Poppler ${m.poppler === null ? '-     ' : m.poppler ? 'drawn ' : 'hidden'}  pdf.js ${m.pdfjsScreen === null ? '-' : m.pdfjsScreen ? 'drawn ' : 'hidden'} / print ${m.pdfjsPrint === null ? '-' : m.pdfjsPrint ? 'drawn' : 'hidden'}`,
    );

  const [q1, q2, q3, q4, q5] = pack as [
    (typeof pack)[0],
    (typeof pack)[0],
    (typeof pack)[0],
    (typeof pack)[0],
    (typeof pack)[0],
  ];
  const markupRows: MarkupRow[] = [
    ...(await checkMarkups(e, pj, q1, [
      { name: 'default', hide: [], print: false },
      { name: 'Markups hidden', hide: ['markups'], print: false },
      { name: 'Measurements hidden', hide: ['measure'], print: false },
      { name: 'print', hide: [], print: true },
    ])),
    ...(await checkMarkups(e, pj, q2, [
      { name: 'default', hide: [], print: false },
      { name: 'print', hide: [], print: true },
      { name: 'Markups hidden, print', hide: ['markups'], print: true },
    ])),
    ...(await checkMarkups(e, pj, q3, [{ name: 'default', hide: [], print: false }])),
  ];
  out.markups = markupRows;
  console.log('\nmarkups follow their layer (right / checked):');
  const groups = new Map<string, MarkupRow[]>();
  for (const r of markupRows) {
    const k = `${r.file} | ${r.scenario} | ${r.engine}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  for (const [k, rows] of groups) {
    const bad = wrong(rows);
    const open = rows.filter((r) => r.expected === null);
    console.log(
      `  ${k.padEnd(78)} ${tally(rows)}${bad.length ? `  WRONG: ${bad.map((b) => `${b.kind}@${String(b.layer)}=${b.shown ? 'shown' : 'hidden'}`).join(', ')}` : ''}${open.length ? `  (viewer's choice: ${open.map((o) => `${o.kind}@${String(o.layer)} ${o.shown ? 'shown' : 'hidden'}`).join(', ')})` : ''}`,
    );
  }

  const probeRows: ProbeRow[] = [];
  probeRows.push(
    ...(await checkProbes(
      e,
      pj,
      '01_cad_plan_8_layers.pdf',
      layerFileBytes('01_cad_plan_8_layers.pdf'),
      [],
    )),
  );
  probeRows.push(
    ...(await checkProbes(
      e,
      pj,
      '02_layers_off_by_default.pdf',
      layerFileBytes('02_layers_off_by_default.pdf'),
      [],
    )),
  );
  probeRows.push(
    ...(await checkProbes(
      e,
      pj,
      '05_encrypted_layers.pdf',
      layerFileBytes('05_encrypted_layers.pdf'),
      [],
      'layers-open',
    )),
  );
  const tag = (rows: ProbeRow[], file: string) => rows.map((r) => ({ ...r, file }));
  probeRows.push(
    ...tag(
      await checkProbes(e, pj, '01_cad_plan_8_layers.pdf', q4.bytes, [
        'walls',
        'elec',
        'light',
        'power',
      ]),
      q4.file,
    ),
  );
  probeRows.push(
    ...tag(
      await checkProbes(
        e,
        pj,
        '05_encrypted_layers.pdf',
        q5.bytes,
        ['walls', 'elec', 'light', 'power'],
        'layers-open',
      ),
      q5.file,
    ),
  );
  // The screen copy: hiding Walls and the never-print Viewport frames (a group with /Usage /View).
  const f01 = layerFile('01_cad_plan_8_layers.pdf');
  const hide = (keys: string[]) =>
    Object.fromEntries(keys.map((k) => [f01.layers.find((l) => l.key === k)!.id, false]));
  const copyNew = await viewCopyBytes(
    layerFileBytes(f01.file),
    hide(['walls', 'vports']),
    inflateStream,
    { auto: 'drop' },
  );
  const copyOld = await layerCopy(
    layerFileBytes(f01.file),
    hide(['walls', 'vports']),
    inflateStream,
  );
  const screenOnly = (rows: ProbeRow[], file: string) =>
    rows.filter((r) => r.scenario === 'screen').map((r) => ({ ...r, file }));
  probeRows.push(
    ...screenOnly(
      await checkProbes(e, null, f01.file, copyNew, ['walls', 'vports']),
      'screen copy, usage rewritten (S35)',
    ),
  );
  probeRows.push(
    ...screenOnly(
      await checkProbes(e, null, f01.file, copyOld, ['walls', 'vports']),
      'screen copy of today (layerCopy.ts)',
    ),
  );
  // The encrypted file's screen copy (today's layerCopy refuses encrypted files).
  const f05 = layerFile('05_encrypted_layers.pdf');
  const encCopy = await viewCopyBytes(
    layerFileBytes(f05.file),
    Object.fromEntries(
      ['walls', 'hot'].map((k) => [f05.layers.find((l) => l.key === k)!.id, false]),
    ),
    inflateStream,
    { auto: 'drop', password: 'layers-open' },
  );
  probeRows.push(
    ...screenOnly(
      await checkProbes(e, null, f05.file, encCopy, ['walls', 'hot'], 'layers-open'),
      'encrypted screen copy (S35)',
    ),
  );
  out.probes = probeRows;
  console.log('\ndrawing layers (legend probes right / checked):');
  const pg = new Map<string, ProbeRow[]>();
  for (const r of probeRows) {
    const k = `${r.file} | ${r.engine} ${r.scenario}`;
    pg.set(k, [...(pg.get(k) ?? []), r]);
  }
  for (const [k, rows] of pg) {
    const bad = rows.filter((r) => r.expected !== r.shown);
    console.log(
      `  ${k.padEnd(78)} ${tally(rows)}${bad.length ? `  WRONG: ${bad.map((b) => `${b.layer}=${b.shown ? 'shown' : 'hidden'}`).join(', ')}` : ''}`,
    );
  }

  if (pj) {
    const nested = await checkNested(pj);
    out.nested = nested;
    console.log('\npdf.js, parent layer hidden with its own switch:');
    for (const n of nested)
      console.log(`  ${n.parent} off → ${n.child} ${n.childShown ? 'still shown' : 'hidden'}`);
  }

  const saves = [...(await checkSaves(e, q1)), ...(await checkSaves(e, q3))];
  out.saves = saves;
  console.log(
    '\nafter a save elsewhere (markups still on layers / wrapped appearances / layers / order kept / hidden stays hidden in PDFium):',
  );
  for (const s of saves)
    console.log(
      `  ${s.route.padEnd(58)} ${String(s.markupsOnLayers)}/${String(s.of)}  wrapped ${String(s.wrappedAppearances)}  layers ${String(s.layersInFile)}  order ${s.orderKept ? 'kept' : 'CHANGED'}  hidden ${String(s.hiddenStillHidden)}  ${(s.bytes / 1e3).toFixed(0)} kB`,
    );

  const tiles = await checkAnnotTiles(e, q1);
  out.annotTiles = tiles;
  console.log(
    "\nthe app's annotation tiles (EPDF_RenderAnnotBitmap), markups drawn from the document:",
  );
  for (const t of tiles)
    console.log(
      `  ${t.nm.padEnd(40)} layer ${String(t.layer).padEnd(8)} pixels ${String(t.drawnPixels)}`,
    );
  await pj?.stop();
}

if (what === 'route' || what === 'all') {
  const routes = [await measureRoute(e, 'contract'), await measureRoute(e, 'big')];
  out.route = routes;
  console.log('\ndrawing layer switches on screen (one view copy):');
  for (const r of routes) {
    console.log(
      `  ${r.fixture}: ${r.fileMb.toFixed(1)} MB, ${String(r.pages)} pages, hiding ${r.hidden.join(' + ')}`,
    );
    console.log(
      `    document open ${r.documentOpenMs.toFixed(0)} ms; copy: slice ${r.copy.sliceMs.toFixed(1)} ms + patch ${r.copy.patchMs.toFixed(1)} ms (${String(r.copy.patchBytes)} B) + open ${r.copy.openMs.toFixed(1)} ms = ${r.copy.totalMs.toFixed(1)} ms`,
    );
    console.log(
      `    first tile: document ${r.firstTileMs.document.toFixed(0)} ms, copy ${r.firstTileMs.copy.toFixed(0)} ms; heap growth: view copy ${r.heapGrowthMb.viewCopy.toFixed(1)} MB, second buffer (today) ${r.heapGrowthMb.secondBuffer.toFixed(1)} MB`,
    );
    console.log(`    probes right: ${String(r.probesRight)} (${r.probeDetail})`);
    console.log(
      `    with Thin Lines: ${String(r.thinAndLayers.copiesOpen)} copy, ${String(r.thinAndLayers.walkedPages)} page walked, ${String(r.thinAndLayers.thinnedPaths)} paths thin, tile ${r.thinAndLayers.tileMs.toFixed(0)} ms, probes right ${String(r.thinAndLayers.probesRight)}`,
    );
    console.log(
      `    after a change: PDFium section ${(r.afterChange.wholeSectionBytes / 1e3).toFixed(1)} kB (copy ${r.afterChange.wholeMs.toFixed(0)} ms) or narrow tail ${(r.afterChange.narrowTailBytes / 1e3).toFixed(1)} kB (copy ${r.afterChange.narrowMs.toFixed(0)} ms: patch ${r.afterChange.patchMs.toFixed(1)} ms, open ${r.afterChange.openMs.toFixed(1)} ms), probes right ${String(r.afterChange.probesRight)}, note in copy ${String(r.afterChange.noteKept)}`,
    );
    console.log(
      `    print copy: patch ${r.print.patchMs.toFixed(1)} ms, probes right ${String(r.print.probesRight)} (${r.print.detail})`,
    );
  }
}

mkdirSync(join(JSON_OUT, '..'), { recursive: true });
writeFileSync(JSON_OUT, JSON.stringify(out, null, 1));
