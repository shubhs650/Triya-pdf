import { mkdirSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { pageBytes, pagesManifest, type Box } from './fixtures/page-corpus/index.ts';
import { cap, darkTheme, drop } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';
import { skipReviewerPrompt } from './support/shots.ts';

// M15-10 (D-86, ADR-036 Amendment 2): Organize › Sheet Names. One row per
// page with its sheet number and title; a number range; Read from Title
// Block (two boxes drawn once, read on every page); Apply as one undo step.
// Numbers become /PageLabels (the page box, thumbnails and Go to use them),
// titles stay in the app's data; both follow their pages when pages are
// deleted. Corpus: Synthetic PDF Corpus/pages (self-made, rule 13).

/** Where the screenshots for the owner go (SHOTS=1 only), at twice the pixels. */
const SHOTS = process.env.SHOTS ? (process.env.SHOTS_DIR ?? 'test-results/m15-10-shots') : null;
test.use({ deviceScaleFactor: SHOTS ? 2 : 1, viewport: { width: 1440, height: 1000 } });

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  // Let the thumbnails and tiles finish drawing (screenshots only).
  await cap(page, 'view', 'settle');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

interface Sheet {
  number: string;
  title: string;
}

const SET = '01_sheet_set_A3_6_sheets.pdf';
const organize = (page: Page) => page.getByRole('toolbar', { name: 'Organize commands' });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Sheet Names' });
const list = (page: Page) => page.getByRole('listbox', { name: 'Page thumbnails' });
const statusBar = (page: Page) => page.getByRole('contentinfo', { name: 'Status bar' });
const sheets = async (page: Page, id: string) =>
  (await cap(page, 'pages', 'sheets', id)) as Sheet[];
const numberField = (page: Page, n: number) =>
  dialog(page).getByLabel(`Sheet number of page ${String(n)}`, { exact: true });
const titleField = (page: Page, n: number) =>
  dialog(page).getByLabel(`Title of page ${String(n)}`, { exact: true });

async function open(page: Page, file: string, theme: 'light' | 'dark' = 'light'): Promise<string> {
  if (theme === 'dark') await darkTheme(page);
  await page.goto('/');
  await skipReviewerPrompt(page);
  await drop(page, [{ name: file, b64: Buffer.from(pageBytes(file)).toString('base64') }]);
  await expect(page.locator('[data-page="0"] img.page-preview')).toBeVisible();
  return (await cap(page, 'view', 'activeDocId')) as string;
}

async function openSheetNames(page: Page) {
  await page.getByRole('tab', { name: 'Organize' }).click();
  await organize(page).getByRole('button', { name: 'Sheet Names' }).click();
  await expect(dialog(page)).toBeVisible();
  await expect(numberField(page, 1)).toBeVisible();
}

async function undo(page: Page) {
  await page.getByRole('button', { name: 'Undo' }).first().click();
  await expect.poll(() => cap(page, 'pages', 'busy')).toBe(false);
}

async function axe(page: Page, include: string) {
  const r = await new AxeBuilder({ page }).include(include).analyze();
  expect(r.violations.map((v) => `${v.id}: ${v.nodes.map((n) => n.target).join(' ')}`)).toEqual([]);
}

/** Drags a box (page points, top-left origin) on a page of the given width in points. */
async function drawBox(page: Page, index: number, pageWidth: number, b: Box) {
  const el = page.locator(`[data-page="${String(index)}"] .page-content`);
  await el.scrollIntoViewIfNeeded();
  const r = await el.boundingBox();
  if (!r) throw new Error('page not laid out');
  const s = r.width / pageWidth;
  const at = (x: number, y: number) => ({ x: r.x + x * s, y: r.y + y * s });
  // A little outside the box, so every character's centre is inside.
  const a = at(b.x - 2, b.y - 2);
  const z = at(b.x + b.width + 2, b.y + b.height + 2);
  if (z.y > (page.viewportSize()?.height ?? 0)) throw new Error('box below the window');
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(z.x, z.y, { steps: 8 });
  await expect(page.getByTestId('sheet-box-draft')).toBeVisible();
  await page.mouse.up();
}

/** Zooms so the whole first page shows (its title block is at the bottom). */
async function fitPage(page: Page) {
  await cap(page, 'view', 'zoom', 0.5);
  await cap(page, 'view', 'settle');
}

test('Sheet Names: a number range, Apply as one undo step, page box, Go to and thumbnails @smoke', async ({
  page,
}) => {
  const id = await open(page, SET);
  await openSheetNames(page);
  // No labels yet: every row empty.
  await expect(numberField(page, 1)).toHaveValue('');
  await expect(dialog(page).getByTestId('sheet-row')).toHaveCount(6);
  await axe(page, '[role="dialog"]');

  // A range: pages 2–4 as P-101… keeping the typed width; page 1 typed by hand.
  await dialog(page).getByTestId('sheet-range-pages').fill('2-4');
  await dialog(page).getByTestId('sheet-range-prefix').fill('P-');
  await dialog(page).getByTestId('sheet-range-start').fill('101');
  await dialog(page).getByTestId('sheet-range-fill').click();
  await expect(numberField(page, 2)).toHaveValue('P-101');
  await expect(numberField(page, 4)).toHaveValue('P-103');
  await expect(numberField(page, 5)).toHaveValue('');
  // A bad range is refused with a reason.
  await dialog(page).getByTestId('sheet-range-start').fill('');
  await dialog(page).getByTestId('sheet-range-fill').click();
  await expect(dialog(page).getByText('Type the first number, for example 101.')).toBeVisible();

  await numberField(page, 1).fill('G-001');
  await titleField(page, 1).fill('General notes');
  // Enter moves to the next row's same field.
  await numberField(page, 4).press('Enter');
  await expect(numberField(page, 5)).toBeFocused();
  await numberField(page, 5).fill('E-201');
  await shot(page, '01-table-range');

  await dialog(page).getByTestId('sheet-names-apply').click();
  await expect(dialog(page)).toBeHidden();
  await expect
    .poll(() => sheets(page, id))
    .toEqual([
      { number: 'G-001', title: 'General notes' },
      { number: 'P-101', title: '' },
      { number: 'P-102', title: '' },
      { number: 'P-103', title: '' },
      { number: 'E-201', title: '' },
      { number: '', title: '' },
    ]);
  expect(await cap(page, 'view', 'dirty', id)).toBe(true);

  // The page box shows the sheet number; Go to takes a sheet number.
  const box = statusBar(page).getByLabel('Sheet number or page number');
  await expect(box).toHaveValue('G-001');
  await box.fill('p-103');
  await box.press('Enter');
  await expect(box).toHaveValue('P-103');
  await expect(statusBar(page).getByText('(4 of 6)')).toBeVisible();
  await shot(page, '02-go-to-sheet');
  // A plain page number still works.
  await box.fill('6');
  await box.press('Enter');
  await expect(box).toHaveValue('6');

  // Thumbnails: the caption is the sheet number; the name tells number and title.
  await expect(
    list(page).getByRole('option', { name: 'Page 1: G-001 · General notes' }),
  ).toBeVisible();
  await expect(
    list(page).getByRole('option', { name: 'Page 3: P-102', exact: true }),
  ).toBeVisible();
  await shot(page, '03-thumbnails');

  // Deleting page 2 keeps the others' names with their pages, in the same step.
  expect(await cap(page, 'pages', 'run', id, { kind: 'delete', pages: [1] })).toBe(true);
  await expect
    .poll(async () => (await sheets(page, id)).map((s) => s.number))
    .toEqual(['G-001', 'P-102', 'P-103', 'E-201', '']);
  await undo(page);
  await expect
    .poll(async () => (await sheets(page, id)).map((s) => s.number))
    .toEqual(['G-001', 'P-101', 'P-102', 'P-103', 'E-201', '']);

  // Apply was one undo step: undoing it clears every name.
  await undo(page);
  await expect
    .poll(async () => (await sheets(page, id)).every((s) => !s.number && !s.title))
    .toBe(true);
});

test('Sheet Names: Read from Title Block reads every page; Skip Title; Esc cancels', async ({
  page,
}) => {
  const id = await open(page, SET);
  const file = pagesManifest().files.find((f) => f.file === SET);
  if (!file) throw new Error('corpus manifest');
  const first = file.pages[0];
  if (!first?.numberBox || !first.titleBox) throw new Error('no boxes in the manifest');
  const width = first.mediaBox[2] - first.mediaBox[0];
  await fitPage(page);

  // Esc on the page leaves the box tool and brings the table back.
  await openSheetNames(page);
  await dialog(page).getByTestId('sheet-read-box').click();
  await expect(page.getByTestId('sheet-box-tip')).toBeVisible();
  await expect(dialog(page)).toBeHidden();
  await expect(page.locator('[data-document-view]')).toBeFocused();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('sheet-box-tip')).toBeHidden();
  await expect(dialog(page)).toBeVisible();

  // Number box, then the title box: every page is read into the table.
  await dialog(page).getByTestId('sheet-read-box').click();
  await expect(page.getByTestId('sheet-box-tip')).toContainText('Step 1 of 2');
  await drawBox(page, 0, width, first.numberBox);
  await expect(page.getByTestId('sheet-box-tip')).toContainText('Step 2 of 2');
  await expect(page.getByTestId('sheet-box-number')).toBeVisible();
  await axe(page, '[data-testid="sheet-box-tip"]');
  await shot(page, '04-title-block-box');
  await drawBox(page, 0, width, first.titleBox);

  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByTestId('sheet-names-note')).toContainText(
    'Read 6 sheets from the title block.',
  );
  for (const [i, p] of file.pages.entries()) {
    await expect(numberField(page, i + 1)).toHaveValue(p.drawingNo ?? '');
    await expect(titleField(page, i + 1)).toHaveValue(p.title ?? '');
  }
  await shot(page, '05-table-read');
  await dialog(page).getByTestId('sheet-names-apply').click();
  await expect(dialog(page)).toBeHidden();
  await expect
    .poll(() => sheets(page, id))
    .toEqual(file.pages.map((p) => ({ number: p.drawingNo, title: p.title })));

  // Numbers only: Skip Title keeps the titles typed in the table.
  await openSheetNames(page);
  await titleField(page, 2).fill('Changed title');
  await dialog(page).getByTestId('sheet-read-box').click();
  await drawBox(page, 0, width, first.numberBox);
  await page.getByTestId('sheet-box-tip').getByRole('button', { name: 'Skip Title' }).click();
  await expect(dialog(page)).toBeVisible();
  await expect(numberField(page, 2)).toHaveValue('P-101');
  await expect(titleField(page, 2)).toHaveValue('Changed title');
});

test('Sheet Names: mixed sheet sizes read at the same corner of each sheet', async ({ page }) => {
  const name = '09_mixed_sheet_sizes.pdf';
  const id = await open(page, name);
  const file = pagesManifest().files.find((f) => f.file === name);
  const first = file?.pages[0];
  if (!file || !first?.numberBox) throw new Error('corpus manifest');
  await fitPage(page);
  await openSheetNames(page);
  await dialog(page).getByTestId('sheet-read-box').click();
  await drawBox(page, 0, first.mediaBox[2] - first.mediaBox[0], first.numberBox);
  await page.getByTestId('sheet-box-tip').getByRole('button', { name: 'Skip Title' }).click();
  for (const [i, p] of file.pages.entries())
    await expect(numberField(page, i + 1)).toHaveValue(p.drawingNo ?? '');
  await dialog(page).getByTestId('sheet-names-apply').click();
  await expect
    .poll(async () => (await sheets(page, id)).map((s) => s.number))
    .toEqual(file.pages.map((p) => p.drawingNo));
});

test('Sheet Names: labels written by another program show, with Unicode; dark theme passes axe', async ({
  page,
}) => {
  const id = await open(page, '10_page_labels_kids_unicode.pdf', 'dark');
  await expect
    .poll(async () => (await sheets(page, id)).map((s) => s.number))
    .toEqual(['', '', 'Ü-1', 'Ü-2', 'Ü-3', 'A', 'B', 'Ω-10', 'Ω-11']);
  await openSheetNames(page);
  await expect(numberField(page, 3)).toHaveValue('Ü-1');
  await axe(page, '[role="dialog"]');
  await shot(page, '06-table-dark');
});

test('Sheet Names: scanned title blocks have no text; Recognize Text There reads them with OCR', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const name = '08_scanned_title_blocks.pdf';
  await open(page, name);
  const file = pagesManifest().files.find((f) => f.file === name);
  const first = file?.pages[0];
  if (!file || !first?.numberBox || !first.titleBox) throw new Error('corpus manifest');
  const width = first.mediaBox[2] - first.mediaBox[0];
  await fitPage(page);
  await openSheetNames(page);
  await dialog(page).getByTestId('sheet-read-box').click();
  await drawBox(page, 0, width, first.numberBox);
  await drawBox(page, 0, width, first.titleBox);
  const note = dialog(page).getByTestId('sheet-names-note');
  await expect(note).toContainText('No text in the box on 3 pages (scans?).');
  await dialog(page).getByTestId('sheet-recognize').click();
  await expect(note).toContainText('Recognized 3 sheets.', { timeout: 90_000 });
  // OCR rows are marked for checking.
  await expect(note).toContainText('Check the 3 marked rows before you apply.');
  for (const [i, p] of file.pages.entries()) {
    await expect(numberField(page, i + 1)).toHaveValue(p.drawingNo ?? '');
    await expect(titleField(page, i + 1)).toHaveValue(p.title ?? '');
  }
  await shot(page, '07-ocr-check');
});
