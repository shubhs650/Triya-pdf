import { mkdirSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { pageBytes } from './fixtures/page-corpus/index.ts';
import { cap, darkTheme, drop } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';
import { skipReviewerPrompt } from './support/shots.ts';

// M15-11 (D-82, ADR-036 Amendment 2 decision 3): Import as layer. Another
// PDF's pages placed on this document's pages as page content on their own
// layer, in front or behind, the source's own layers as sub-layers; placed
// live on the page (the preview follows the pointer, a click puts it down,
// the numbers fine-tune it, Enter applies to every target page in one undo
// step); Move or resize later and Delete from the layer's menu, also after a
// save and reopen. Corpus: Synthetic PDF Corpus/pages (self-made, rule 13).

/** Where the screenshots for the owner go (SHOTS=1 only), at twice the pixels. */
const SHOTS = process.env.SHOTS ? (process.env.SHOTS_DIR ?? 'test-results/m15-11-shots') : null;
test.use({ deviceScaleFactor: SHOTS ? 2 : 1, viewport: { width: 1440, height: 1000 } });

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await cap(page, 'view', 'settle');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

interface Imported {
  name: string | null;
  subs: (string | null)[];
  pages: { page: number; z: string; place: { cx: number; cy: number; scale: number } }[];
}

const SET = '01_sheet_set_A3_6_sheets.pdf';
const LETTERHEAD = '03_letterhead_A4.pdf';
const TARGET = '06_target_with_2_layers.pdf';
const OVERLAY = '02_overlay_source_4_layers.pdf';
const MM = 72 / 25.4;
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Import as Layer' });
const bar = (page: Page) => page.getByRole('region', { name: 'Place the imported page' });
const text = (page: Page, id: string, i: number) =>
  cap(page, 'pages', 'text', id, i) as Promise<string>;
const imports = (page: Page, id: string) =>
  cap(page, 'pages', 'imports', id) as Promise<Imported[]>;
const tabs = (page: Page) => page.getByRole('tablist', { name: 'Open documents' }).getByRole('tab');
const layersPane = (page: Page) =>
  page
    .getByRole('complementary', { name: 'Navigation panes' })
    .getByRole('button', { name: 'Layers' });

async function open(
  page: Page,
  file: string,
  bytes: Uint8Array = pageBytes(file),
  theme: 'light' | 'dark' = 'light',
): Promise<string> {
  if (theme === 'dark') await darkTheme(page);
  await page.goto('/');
  await skipReviewerPrompt(page);
  await drop(page, [{ name: file, b64: Buffer.from(bytes).toString('base64') }]);
  await expect(page.locator('[data-page="0"] img.page-preview')).toBeVisible();
  return (await cap(page, 'view', 'activeDocId')) as string;
}

/** Picks a corpus file as the source in the open dialog. */
async function chooseSource(page: Page, file: string) {
  await dialog(page)
    .getByTestId('import-file')
    .setInputFiles({
      name: file,
      mimeType: 'application/pdf',
      buffer: Buffer.from(pageBytes(file)),
    });
  await expect(dialog(page).getByTestId('import-source')).toHaveValue('file');
  await expect(dialog(page).getByRole('img', { name: /Source page 1/ })).toBeVisible();
}

async function applied(page: Page) {
  await expect(bar(page)).toBeHidden();
  await expect.poll(() => cap(page, 'pages', 'busy')).toBe(false);
}

async function undo(page: Page) {
  await page.getByRole('button', { name: 'Undo' }).first().click();
  await expect.poll(() => cap(page, 'pages', 'busy')).toBe(false);
}

async function axe(page: Page, include: string) {
  const r = await new AxeBuilder({ page }).include(include).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
}

/** Ctrl+S into the test folder; returns the saved bytes. */
async function save(page: Page, file: string): Promise<Buffer> {
  await page.evaluate((f) => {
    (window as unknown as { showSaveFilePicker: unknown }).showSaveFilePicker = async () => {
      const root = await navigator.storage.getDirectory();
      const dir = await root.getDirectoryHandle('e2e-files', { create: true });
      return dir.getFileHandle(f, { create: true });
    };
  }, file);
  await page.locator('[data-page="0"] .page-content').click({ position: { x: 5, y: 5 } });
  await page.keyboard.press('Control+S');
  await expect(tabs(page).first()).not.toHaveAccessibleName(/unsaved/);
  return Buffer.from((await cap(page, 'open', 'readFile', file)) as string, 'base64');
}

/** The layer's own menu in the Layers pane. */
async function layerMenu(page: Page, name: string, item: string) {
  await page.getByRole('button', { name: `${name} options` }).click();
  await page.getByRole('menuitem', { name: item }).click();
}

test('Import as Layer: a letterhead behind two sheets, placed on the page, Enter, Undo @smoke', async ({
  page,
}) => {
  const id = await open(page, SET);
  await page.getByRole('tab', { name: 'Organize' }).click();
  await page
    .getByRole('toolbar', { name: 'Organize commands' })
    .getByRole('button', { name: 'Import as Layer' })
    .click();
  await expect(dialog(page)).toBeVisible();
  await chooseSource(page, LETTERHEAD);
  await expect(dialog(page).getByLabel('Layer name')).toHaveValue('03_letterhead_A4');
  await dialog(page).getByRole('radio', { name: 'Pages:' }).check();
  await dialog(page).getByLabel('Page range').fill('2-3');
  await dialog(page).getByRole('radio', { name: 'Behind the page' }).check();
  await dialog(page).getByLabel('Opacity (%)').fill('40');
  await expect(dialog(page).getByText('Goes on 2 pages.')).toBeVisible();
  await axe(page, '[role="dialog"]');
  await shot(page, '01-dialog-light');
  await dialog(page).getByRole('button', { name: 'Place on Page' }).click();

  // The preview follows the pointer on page 2 until a click puts it down.
  await expect(bar(page)).toBeVisible();
  const layer = page.locator('[data-page="1"] [data-testid="import-place-layer"]');
  await expect(layer).toBeVisible();
  await expect(layer).toHaveAttribute('data-following', 'true');
  const box = await layer.boundingBox();
  if (!box) throw new Error('no page');
  await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * 0.4);
  await page.mouse.down();
  await page.mouse.up();
  await expect(layer).not.toHaveAttribute('data-following', 'true');
  // The numbers fine-tune it.
  await bar(page).getByLabel('Centre X (mm)').fill('150');
  await bar(page).getByLabel('Centre Y (mm)').fill('120');
  await axe(page, '[data-testid="import-place-bar"]');
  await shot(page, '02-placing-light');
  await bar(page).getByLabel('Centre Y (mm)').press('Enter');
  await applied(page);

  const got = await imports(page, id);
  expect(got.map((l) => [l.name, l.pages.map((p) => [p.page, p.z])])).toEqual([
    [
      '03_letterhead_A4',
      [
        [1, 'behind'],
        [2, 'behind'],
      ],
    ],
  ]);
  expect(got[0]?.pages[0]?.place.cx).toBeCloseTo(150 * MM, 1);
  expect(got[0]?.pages[0]?.place.cy).toBeCloseTo(120 * MM, 1);
  // Page content: the letterhead's text is on pages 2 and 3, not on page 1.
  await expect.poll(() => text(page, id, 1)).toContain('TRIYA ENGINEERING');
  expect(await text(page, id, 2)).toContain('TRIYA ENGINEERING');
  expect(await text(page, id, 0)).not.toContain('TRIYA ENGINEERING');
  expect(await cap(page, 'view', 'dirty', id)).toBe(true);
  await shot(page, '03-placed-light');

  // One undo step takes it off both pages.
  await undo(page);
  await expect.poll(async () => (await imports(page, id)).length).toBe(0);
  expect(await text(page, id, 1)).not.toContain('TRIYA ENGINEERING');
});

test('Import as Layer: source layers as sub-layers, one to one, save and reopen, Move or resize, Delete', async ({
  page,
}) => {
  await open(page, TARGET);
  await layersPane(page).click();
  await page.getByRole('button', { name: 'Import as Layer…' }).click();
  await expect(dialog(page)).toBeVisible();
  await chooseSource(page, OVERLAY);
  await dialog(page).getByLabel('Source pages', { exact: true }).fill('1-2');
  await dialog(page)
    .getByRole('radio', { name: /One to one/ })
    .check();
  await dialog(page).getByLabel('Layer name').fill('Structure');
  await expect(dialog(page).getByText('Goes on 2 pages.')).toBeVisible();
  await dialog(page).getByRole('button', { name: 'Place on Page' }).click();
  await expect(bar(page)).toBeVisible();
  // Enter at once: centred on the page, as the dialog's scale.
  await page.keyboard.press('Enter');
  await applied(page);

  // The layer and the source's four layers as its sub-layers, in the pane.
  await expect(page.getByRole('button', { name: 'Structure options' })).toBeVisible();
  for (const sub of ['Grid', 'Columns', 'Setting-out', 'Notes'])
    await expect(page.locator('.layer-name', { hasText: sub })).toBeVisible();
  await shot(page, '04-layers-pane-light');

  const saved = await save(page, 'imported.pdf');
  const again = await open(page, 'imported.pdf', saved);
  let got = await imports(page, again);
  expect(got.map((l) => [l.name, [...l.subs].sort(), l.pages.map((p) => [p.page, p.z])])).toEqual([
    [
      'Structure',
      ['Columns', 'Grid', 'Notes', 'Setting-out'],
      [
        [0, 'front'],
        [1, 'front'],
      ],
    ],
  ]);
  const before = got[0]?.pages[0]?.place;
  expect(await text(page, again, 0)).toContain('STRUCTURAL OVERLAY S-501');
  expect(await text(page, again, 1)).toContain('TURNED PAGE');

  // Move or resize later: the outline comes back, the numbers resize it, Enter moves every page.
  await layersPane(page).click();
  await layerMenu(page, 'Structure', 'Move or Resize Imported Content');
  await expect(bar(page)).toBeVisible();
  await expect(page.locator('[data-page="0"] [data-testid="import-place-box"]')).toBeVisible();
  await bar(page)
    .getByLabel('Scale (%)')
    .fill(String(Math.round((before?.scale ?? 1) * 50)));
  await page.locator('[data-page="0"] [data-testid="import-place-box"]').press('Shift+ArrowRight');
  await shot(page, '05-move-light');
  await page.locator('[data-page="0"] [data-testid="import-place-box"]').press('Enter');
  await applied(page);
  got = await imports(page, again);
  for (const p of got[0]?.pages ?? []) {
    expect(p.place.scale).toBeCloseTo((before?.scale ?? 1) / 2, 2);
  }
  expect(got[0]?.pages[0]?.place.cx).toBeCloseTo((before?.cx ?? 0) + 10, 1);

  // Delete layer: the content, the layer and its sub-layers go (one undo step).
  await layerMenu(page, 'Structure', 'Delete Layer');
  await expect.poll(async () => (await imports(page, again)).length).toBe(0);
  await expect(page.getByRole('button', { name: 'Structure options' })).toBeHidden();
  await expect(page.locator('.layer-name', { hasText: 'Grid' })).toBeHidden();
  expect(await text(page, again, 0)).not.toContain('STRUCTURAL OVERLAY S-501');
  await undo(page);
  await expect.poll(async () => (await imports(page, again)).length).toBe(1);
});

test('Import as Layer: the dialog and the placement in the dark theme pass axe', async ({
  page,
}) => {
  await open(page, SET, pageBytes(SET), 'dark');
  await layersPane(page).click();
  await page.getByRole('button', { name: 'Import as Layer…' }).click();
  await chooseSource(page, LETTERHEAD);
  await dialog(page).getByRole('checkbox', { name: 'Tint' }).check();
  await axe(page, '[role="dialog"]');
  await shot(page, '06-dialog-dark');
  await dialog(page).getByRole('button', { name: 'Place on Page' }).click();
  await expect(bar(page)).toBeVisible();
  const layer = page.locator('[data-page="0"] [data-testid="import-place-layer"]');
  const box = await layer.boundingBox();
  if (!box) throw new Error('no page');
  await page.mouse.move(box.x + box.width * 0.5, box.y + box.height * 0.5);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.45, { steps: 4 });
  await page.mouse.up();
  await axe(page, '[data-testid="import-place-bar"]');
  await shot(page, '07-placing-dark');
  await page.keyboard.press('Escape');
  await expect(bar(page)).toBeHidden();
});
