// Spike S35 (M15-01): pictures of the layer pack in Chromium's own PDF viewer
// (the Chrome/Edge viewer, PDFium), for the owner's hand check. The viewer has
// no layer switches: it shows each file's default, which is what these check.
//   node --import ./spikes/shared/ts-ext.ts spikes/s35-layers/viewer-shots.ts <out dir>
// Chromium only re-renders on a new tab, so each picture opens its own tab.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const DIR = fileURLToPath(new URL('../../Synthetic PDF Corpus/layers/', import.meta.url));
const out = process.argv[2];
if (!out) throw new Error('usage: viewer-shots.ts <out dir>');
mkdirSync(out, { recursive: true });

const shots: { name: string; file: string; page: number; view: string }[] = [
  {
    name: 'chrome-corpus01-plan-default',
    file: '01_cad_plan_8_layers.pdf',
    page: 1,
    view: 'view=Fit',
  },
  {
    name: 'chrome-corpus02-layers-off',
    file: '02_layers_off_by_default.pdf',
    page: 1,
    view: 'view=Fit',
  },
  {
    name: 'chrome-corpus03-markups-on-layers',
    file: '03_markups_on_layers.pdf',
    page: 1,
    view: 'view=Fit',
  },
  {
    name: 'chrome-corpus04-links-p1',
    file: '04_offpage_markups_and_links.pdf',
    page: 1,
    view: 'view=Fit',
  },
  {
    name: 'chrome-S35_1-p1',
    file: 'interop/S35_1_markups_on_layers.pdf',
    page: 1,
    view: 'view=Fit',
  },
  {
    name: 'chrome-S35_1-p3-comments',
    file: 'interop/S35_1_markups_on_layers.pdf',
    page: 3,
    view: 'view=Fit',
  },
  {
    name: 'chrome-S35_2-lock-and-print',
    file: 'interop/S35_2_lock_and_print.pdf',
    page: 1,
    view: 'view=Fit',
  },
  {
    name: 'chrome-S35_2-zoom-markups',
    file: 'interop/S35_2_lock_and_print.pdf',
    page: 1,
    view: 'zoom=150,1300,120',
  },
  {
    name: 'chrome-S35_3-save-and-keep',
    file: 'interop/S35_3_save_and_keep.pdf',
    page: 1,
    view: 'view=Fit',
  },
  {
    name: 'chrome-S35_4-default-written',
    file: 'interop/S35_4_default_written.pdf',
    page: 1,
    view: 'view=Fit',
  },
];

const browser = await chromium.launch({
  executablePath: process.env.PW_CHROMIUM_EXECUTABLE ?? '/opt/pw-browsers/chromium',
});
const ctx = await browser.newContext({
  viewport: { width: 1400, height: 950 },
  deviceScaleFactor: 2,
});
for (const s of shots) {
  const tab = await ctx.newPage();
  await tab.goto(
    `${pathToFileURL(join(DIR, s.file)).href}#page=${String(s.page)}&toolbar=0&${s.view}`,
  );
  await tab.waitForTimeout(2500);
  await tab.screenshot({ path: join(out, `${s.name}.png`) });
  await tab.close();
  console.log(s.name);
}
await browser.close();
