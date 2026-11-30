// Spike S36 (M15-02): pictures of the owner packs in Chromium's own PDF viewer
// (the Chrome/Edge viewer), for the owner's hand check.
//   node --import ./spikes/shared/ts-ext.ts spikes/s36-page-content/viewer-shots.ts <out dir>
// Chromium only re-renders on a new tab, so each picture opens its own tab.
import { mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { chromium } from 'playwright';

const DIR = fileURLToPath(new URL('../../Synthetic PDF Corpus/pages/interop/', import.meta.url));
const out = process.argv[2];
if (!out) throw new Error('usage: viewer-shots.ts <out dir>');
mkdirSync(out, { recursive: true });

/** Pack, page, the viewer's view, and whether the toolbar (with its page box) shows. */
const shots: { name: string; file: string; page: number; view: string; toolbar?: boolean }[] = [
  {
    name: 'chrome-1-p1-letterhead-behind',
    file: 'S36_1_import_as_layer.pdf',
    page: 1,
    view: 'view=Fit',
  },
  {
    name: 'chrome-1-p2-overlay-front',
    file: 'S36_1_import_as_layer.pdf',
    page: 2,
    view: 'view=Fit',
  },
  { name: 'chrome-1-p3-moved', file: 'S36_1_import_as_layer.pdf', page: 3, view: 'view=Fit' },
  {
    name: 'chrome-1-p5-turned-behind',
    file: 'S36_1_import_as_layer.pdf',
    page: 5,
    view: 'view=Fit',
  },
  {
    name: 'chrome-1-p1-zoom-behind',
    file: 'S36_1_import_as_layer.pdf',
    page: 1,
    view: 'zoom=200,0,0',
  },
  {
    name: 'chrome-2-p1-turned-page',
    file: 'S36_2_import_turned_and_cropped.pdf',
    page: 1,
    view: 'view=Fit',
  },
  {
    name: 'chrome-2-p2-crop-offset',
    file: 'S36_2_import_turned_and_cropped.pdf',
    page: 2,
    view: 'view=Fit',
  },
  {
    name: 'chrome-3-p1-page-marks',
    file: 'S36_3_page_marks.pdf',
    page: 1,
    view: 'view=Fit',
    toolbar: true,
  },
  {
    name: 'chrome-3-p3-after-delete',
    file: 'S36_3_page_marks.pdf',
    page: 3,
    view: 'view=Fit',
    toolbar: true,
  },
  {
    name: 'chrome-3-p6-inserted',
    file: 'S36_3_page_marks.pdf',
    page: 6,
    view: 'view=Fit',
    toolbar: true,
  },
  {
    name: 'chrome-3-p1-zoom-footer',
    file: 'S36_3_page_marks.pdf',
    page: 1,
    view: 'zoom=300,300,830',
  },
  {
    name: 'chrome-4-p2-labels',
    file: 'S36_4_page_labels.pdf',
    page: 2,
    view: 'view=Fit',
    toolbar: true,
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
  const url = pathToFileURL(join(DIR, s.file)).href;
  await tab.goto(`${url}#page=${String(s.page)}&toolbar=${s.toolbar ? '1' : '0'}&${s.view}`);
  await tab.waitForTimeout(2500);
  await tab.screenshot({ path: join(out, `${s.name}.png`) });
  await tab.close();
  console.log(s.name);
}
await browser.close();
