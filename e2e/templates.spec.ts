import { mkdirSync, readFileSync } from 'node:fs';
import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { cap, darkTheme, drop } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

// M15-13 (D-87): engineering templates in File › New. The backstage's template
// list opens the New PDF dialog with the template chosen; the Work worker
// draws the pages as vector content; a sketch sheet's title block is form text
// fields, filled in, saved and reopened.

/** Where the screenshots for the owner go (SHOTS=1 only). */
const SHOTS = process.env.SHOTS ? (process.env.SHOTS_DIR ?? 'test-results/m15-13-shots') : null;
// Pictures for people at twice the pixels (the owner's packs).
if (SHOTS) test.use({ deviceScaleFactor: 2 });
async function shot(page: Page, name: string): Promise<void> {
  if (!SHOTS) return;
  mkdirSync(SHOTS, { recursive: true });
  await page.screenshot({ path: `${SHOTS}/${name}.png` });
}

const tabs = (page: Page) => page.getByRole('tablist', { name: 'Open documents' }).getByRole('tab');
const dialog = (page: Page) => page.getByRole('dialog', { name: 'New PDF' });
const activeId = async (page: Page) => (await cap(page, 'view', 'activeDocId')) as string;
const sizes = async (page: Page) =>
  ((await cap(page, 'pages', 'info', await activeId(page))) as { w: number; h: number }[]).map(
    (p) => `${String(p.w)}x${String(p.h)}`,
  );
const today = () => new Intl.DateTimeFormat('en', { dateStyle: 'medium' }).format(new Date());

async function axe(page: Page): Promise<string[]> {
  return (await new AxeBuilder({ page }).include('.ui-dialog').analyze()).violations.map(
    (v) => v.id,
  );
}

for (const theme of ['light', 'dark'] as const)
  test(`File › New: the template list, the dialog's tiles and options (${theme}) @smoke`, async ({
    page,
  }) => {
    if (theme === 'dark') await darkTheme(page);
    await page.setViewportSize({ width: 1366, height: 800 });
    await page.goto('/');
    await page.getByTestId('file-tab').click();
    const backstage = page.getByTestId('backstage');
    const list = backstage.getByRole('region', { name: 'Templates' });
    await expect(list).toBeVisible();
    const names = [
      'Square grid',
      'Dot grid',
      'Engineering paper',
      'Isometric grid',
      'Sketch sheet',
    ];
    await expect(list.getByRole('button')).toHaveText(names.map((n) => new RegExp(`^${n}`)));
    await expect(list.getByRole('button', { name: 'Sketch sheet' })).toHaveAccessibleDescription(
      'A frame and a title block to fill in',
    );
    await shot(page, `01-file-new-templates-${theme}`);

    await list.getByRole('button', { name: 'Dot grid' }).click();
    await expect(backstage).toBeHidden();
    const d = dialog(page);
    await expect(d).toBeVisible();
    const group = d.getByRole('group', { name: 'Template' });
    await expect(group.getByRole('radio')).toHaveCount(6);
    await expect(group.getByRole('radio', { name: 'Dot grid' })).toBeChecked();
    await expect(d.getByLabel('Grid spacing')).toHaveValue('mm5');
    await expect(d.getByRole('group', { name: 'Title block' })).toHaveCount(0);
    expect(await axe(page)).toEqual([]);
    await shot(page, `02-dialog-dot-grid-${theme}`);

    // Engineering paper offers its own squares; the sketch sheet a title block place.
    await group.getByRole('radio', { name: 'Engineering paper' }).check();
    await expect(d.getByLabel('Grid spacing').locator('option')).toHaveText([
      '2 mm squares, heavy every 10 mm',
      '0.2 in squares, heavy every inch',
    ]);
    await group.getByRole('radio', { name: 'Sketch sheet' }).check();
    await expect(d.getByLabel('Grid spacing')).toHaveCount(0);
    const place = d.getByRole('group', { name: 'Title block' });
    await expect(place.getByRole('radio', { name: 'Down the right side' })).toBeChecked();
    await place.getByRole('radio', { name: 'Across the bottom' }).check();
    await d.getByRole('radio', { name: 'Landscape' }).check();
    expect(await axe(page)).toEqual([]);
    await shot(page, `03-dialog-sketch-sheet-${theme}`);

    // Too small for a title block: refused until the page is large enough.
    await d.getByLabel('Page size').selectOption('custom');
    await d.getByLabel('Units').selectOption('mm');
    await d.getByLabel('Width').fill('100');
    await d.getByLabel('Height').fill('300');
    await expect(d.getByTestId('template-too-small')).toHaveText(
      'A sketch sheet needs pages at least 105 mm on each side.',
    );
    await expect(d.getByRole('button', { name: 'Create' })).toBeDisabled();
    await group.getByRole('radio', { name: 'Isometric grid' }).check();
    await expect(d.getByTestId('template-too-small')).toHaveCount(0);
    await expect(d.getByRole('button', { name: 'Create' })).toBeEnabled();
    await d.getByRole('button', { name: 'Cancel' }).click();
    await expect(d).toHaveCount(0);
  });

test('each grid template makes a new document of the chosen size', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 800 });
  await page.goto('/');
  const choices: [string, string | null][] = [
    ['Square grid', 'mm10'],
    ['Dot grid', 'in025'],
    ['Engineering paper', 'in02'],
    ['Isometric grid', 'mm5'],
  ];
  for (const [i, [name, spacing]] of choices.entries()) {
    await page.keyboard.press('Control+Alt+n');
    const d = dialog(page);
    await expect(d).toBeVisible();
    await d.getByRole('group', { name: 'Template' }).getByRole('radio', { name }).check();
    if (spacing) await d.getByLabel('Grid spacing').selectOption(spacing);
    await d.getByLabel('Page size').selectOption('a4');
    await d.getByRole('radio', { name: 'Portrait' }).check();
    await d.getByLabel('Number of pages').fill('2');
    await d.getByRole('button', { name: 'Create' }).click();
    await expect(tabs(page)).toHaveCount(i + 1);
    await expect(tabs(page).nth(i)).toHaveAccessibleName(
      `Untitled ${String(i + 1)}.pdf, unsaved changes`,
    );
    await expect.poll(() => sizes(page)).toEqual(['595x842', '595x842']);
    await expect(page.locator('[data-page="0"] img.page-preview')).toBeVisible();
    await shot(page, `04-${name.toLowerCase().replaceAll(' ', '-')}`);
  }
  // The dialog remembers the last template and spacing.
  await page.keyboard.press('Control+Alt+n');
  await expect(
    dialog(page)
      .getByRole('group', { name: 'Template' })
      .getByRole('radio', { name: 'Isometric grid' }),
  ).toBeChecked();
  await expect(dialog(page).getByLabel('Grid spacing')).toHaveValue('mm5');
});

test('a sketch sheet: fill the title block, save, reopen', async ({ page }) => {
  // No file pickers: Save As falls back to a download with the suggested name.
  await page.addInitScript(() => {
    Object.defineProperty(window, 'showSaveFilePicker', { value: undefined });
  });
  await page.setViewportSize({ width: 1366, height: 800 });
  await page.goto('/');
  await page.getByTestId('file-tab').click();
  await page
    .getByTestId('backstage')
    .getByRole('region', { name: 'Templates' })
    .getByRole('button', { name: 'Sketch sheet' })
    .click();
  const d = dialog(page);
  await d.getByRole('radio', { name: 'Across the bottom' }).check();
  await d.getByLabel('Page size').selectOption('a3');
  await d.getByRole('radio', { name: 'Landscape' }).check();
  await d.getByLabel('Number of pages').fill('2');
  await d.getByRole('button', { name: 'Create' }).click();
  await expect(tabs(page).first()).toHaveAccessibleName('Untitled 1.pdf, unsaved changes');
  await expect.poll(() => sizes(page)).toEqual(['1191x842', '1191x842']);

  // Today's date and each sheet's number are filled in; project is one field on both pages.
  const date = page.getByRole('textbox', { name: 'Date' }).first();
  await expect(date).toHaveValue(today());
  await expect(page.getByRole('textbox', { name: 'Sheet 1' })).toHaveValue('1 of 2');
  const project = page.getByRole('textbox', { name: 'Project' }).first();
  await project.fill('Pump house');
  await project.press('Tab');
  await page.getByRole('textbox', { name: 'Title 1' }).fill('Ground floor plan');
  await page.getByRole('textbox', { name: 'Title 1' }).press('Tab');
  await shot(page, '05-sketch-sheet-filled');

  const download = page.waitForEvent('download');
  await page.keyboard.press('Control+s');
  const file = await download;
  expect(file.suggestedFilename()).toBe('Untitled 1.pdf');
  const bytes = readFileSync(await file.path());
  const text = bytes.toString('latin1');
  expect(text).toMatch(/\/T ?\(Project\)\/V ?\(Pump house\)/);
  expect(text).toMatch(/\/T ?\(Sheet 2\)/);

  await drop(page, [{ name: 'sketch.pdf', b64: bytes.toString('base64') }]);
  await expect(tabs(page)).toHaveCount(2);
  await expect(page.getByRole('textbox', { name: 'Title 1' })).toHaveValue('Ground floor plan');
  await expect(page.getByRole('textbox', { name: 'Project' }).first()).toHaveValue('Pump house');
  await expect(page.getByRole('textbox', { name: 'Sheet 1' })).toHaveValue('1 of 2');
});
