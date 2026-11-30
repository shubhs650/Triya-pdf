import { mkdirSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { pageBytes } from './fixtures/page-corpus/index.ts';
import { cap, darkTheme, drop } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';
import { skipReviewerPrompt } from './support/shots.ts';

// M15-12 (D-86, ADR-036 Amendment 2 decision 4): Organize › Page Marks.
// Headers and footers, page numbers and watermarks are page content on their
// own layer, with fields (page, total, sheet number, date, file name). After a
// page insert, delete or move the fields are drawn again in the same undo
// step, with a short note. Update and Remove work later, also after a save and
// reopen. Corpus: Synthetic PDF Corpus/pages (self-made, rule 13).

/** Where the screenshots for the owner go (SHOTS=1 only), at twice the pixels. */
const SHOTS = process.env.SHOTS ? (process.env.SHOTS_DIR ?? 'test-results/m15-12-shots') : null;
test.use({ deviceScaleFactor: SHOTS ? 2 : 1, viewport: { width: 1440, height: 1000 } });

async function shot(page: Page, name: string) {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await cap(page, 'view', 'settle');
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

interface StoredSet {
  kind: string;
  texts: Record<string, string>;
  usage: string;
}

const NAMED = '07_sheet_names_written.pdf';
const SET = '01_sheet_set_A3_6_sheets.pdf';
const organize = (page: Page) => page.getByRole('toolbar', { name: 'Organize commands' });
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Page Marks' });
const text = (page: Page, id: string, i: number) =>
  cap(page, 'pages', 'text', id, i) as Promise<string>;
const marks = (page: Page, id: string) => cap(page, 'pages', 'marks', id) as Promise<StoredSet[]>;
const tabs = (page: Page) => page.getByRole('tablist', { name: 'Open documents' }).getByRole('tab');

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

/** Organize › Page Marks › `item` from the button's arrow. */
async function fromMenu(page: Page, item: string) {
  await page.getByRole('tab', { name: 'Organize' }).click();
  await organize(page).getByRole('button', { name: 'Page Marks options' }).click();
  await page.getByRole('menuitem', { name: item }).click();
}

async function openMarks(page: Page, item: string) {
  await fromMenu(page, item);
  await expect(dialog(page)).toBeVisible();
  await expect(dialog(page).getByTestId('marks-preview')).toBeVisible();
}

async function apply(page: Page) {
  await dialog(page).getByRole('button', { name: 'Apply' }).click();
  await expect(dialog(page)).toBeHidden();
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

test('Page Marks: page numbers with sheet numbers, kept right after a page delete, Undo, Remove @smoke', async ({
  page,
}) => {
  const id = await open(page, NAMED);
  await openMarks(page, 'Page Numbers');
  const format = dialog(page).getByLabel('Text', { exact: true });
  await expect(format).toHaveValue('Page {page} of {total}');
  // Insert Field puts the sheet number where the cursor is.
  await format.focus();
  await format.press('Home');
  await dialog(page).getByRole('button', { name: 'Insert Field' }).click();
  await page.getByRole('menuitem', { name: 'Sheet number' }).click();
  await format.press('End');
  await expect(format).toHaveValue('{sheet}Page {page} of {total}');
  await format.fill('{sheet} · Page {page} of {total}');
  await dialog(page).getByTestId('marks-position').selectOption('bottom-centre');
  await expect(dialog(page).getByTestId('marks-preview')).toContainText('G-001 · Page 1 of 6');
  await axe(page, '[role="dialog"]');
  await shot(page, '01-page-numbers-dialog');
  await apply(page);

  await expect.poll(() => text(page, id, 0)).toContain('G-001 · Page 1 of 6');
  expect(await text(page, id, 5)).toContain('D-301 · Page 6 of 6');
  expect(await cap(page, 'view', 'dirty', id)).toBe(true);

  // A page deleted: the numbers and the total follow, in the same step, with a note.
  expect(await cap(page, 'pages', 'run', id, { kind: 'delete', pages: [1] })).toBe(true);
  await expect(page.getByTestId('marks-note')).toBeVisible();
  await expect.poll(() => text(page, id, 4)).toContain('D-301 · Page 5 of 5');
  expect(await text(page, id, 1)).toContain('P-102 · Page 2 of 5');
  await shot(page, '02-note-after-delete');
  await undo(page);
  await expect.poll(() => text(page, id, 5)).toContain('D-301 · Page 6 of 6');

  // Remove takes them off again (one undo step).
  await fromMenu(page, 'Remove Page Marks');
  await expect.poll(async () => (await marks(page, id)).length).toBe(0);
  expect(await text(page, id, 0)).not.toContain('Page 1 of 6');
  await undo(page);
  await expect.poll(() => text(page, id, 0)).toContain('Page 1 of 6');
});

test('Page Marks: header and footer, print-only watermark, comments on their layer, save, reopen and Update', async ({
  page,
}) => {
  const id = await open(page, SET);
  // A comment first: it goes on the automatic Markups layer, written at Ctrl+S.
  await cap(page, 'annotate', 'createSquare', id, 0, 80, 80);

  await openMarks(page, 'Header & Footer');
  await dialog(page).getByLabel('Header left').fill('Project Alpha');
  await dialog(page).getByLabel('Header right').fill('Issued {date}');
  await dialog(page).getByLabel('Footer left').fill('{file}');
  await expect(dialog(page).getByTestId('marks-preview')).toContainText('Project Alpha');
  await shot(page, '03-header-footer-dialog');
  await apply(page);
  await expect.poll(() => text(page, id, 0)).toContain('Project Alpha');
  expect(await text(page, id, 3)).toContain(SET);

  await openMarks(page, 'Watermark');
  await dialog(page).getByRole('textbox', { name: 'Text', exact: true }).fill('FOR REVIEW');
  await dialog(page).getByTestId('marks-usage').selectOption('print');
  await shot(page, '04-watermark-dialog');
  await apply(page);
  await expect
    .poll(async () => (await marks(page, id)).map((m) => [m.kind, m.usage]))
    .toEqual([
      ['headerFooter', 'both'],
      ['watermark', 'print'],
    ]);
  await shot(page, '05-page-with-marks');

  const saved = await save(page, 'marked.pdf');
  const raw = saved.toString('latin1');
  // Print only: printed, never on screen (never /View /ViewState /ON, S36 finding 1).
  expect(raw).toMatch(/\/PrintState\s*\/ON/);
  expect(raw).toMatch(/\/ViewState\s*\/OFF/);
  expect(raw).not.toMatch(/\/ViewState\s*\/ON/);
  // The page marks' layers and the comment's layer are both in the saved file.
  expect(raw).toContain('(Page marks)');
  expect(raw).toContain('(Header & footer)');
  expect(raw).toContain('(Markups)');

  // Reopened: the marks are still there and Update draws them again.
  const again = await open(page, 'marked.pdf', saved);
  await expect.poll(async () => (await marks(page, again)).length).toBe(2);
  expect(await text(page, again, 0)).toContain('Project Alpha');
  await page
    .getByRole('complementary', { name: 'Navigation panes' })
    .getByRole('button', { name: 'Layers' })
    .click();
  await expect(page.getByText('Page marks', { exact: true })).toBeVisible();
  await shot(page, '06-layers-pane');
  await fromMenu(page, 'Update Page Marks');
  await expect.poll(() => cap(page, 'view', 'dirty', again)).toBe(true);
  expect(await text(page, again, 0)).toContain('Project Alpha');
});

test('Page Marks: the dialog in the dark theme passes axe', async ({ page }) => {
  await open(page, SET, pageBytes(SET), 'dark');
  await openMarks(page, 'Watermark');
  await axe(page, '[role="dialog"]');
  await shot(page, '07-watermark-dialog-dark');
  await dialog(page).getByLabel('Image', { exact: true }).check();
  await dialog(page).getByRole('radio', { name: 'Header & footer' }).check();
  await dialog(page).getByLabel('Header centre').fill('Sheet {sheet}');
  await axe(page, '[role="dialog"]');
  await shot(page, '08-header-footer-dark');
});
