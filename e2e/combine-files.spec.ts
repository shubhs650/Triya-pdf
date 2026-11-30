import AxeBuilder from '@axe-core/playwright';
import { mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { fullFormPdf } from './fixtures/generate.ts';
import { layerFileBytes } from './fixtures/layer-corpus/index.ts';
import { cap, darkTheme, drop, type DropFile } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

// M15-09 (D-84, plan M15 §9): Combine Files. Open documents, an image and a
// layered drawing in one list; the combined tab has the drawing layers of each
// file under its name and the markup layers joined into one set. Form fields
// whose names an earlier file uses are listed with their new names before the
// combine. Self-made PDFs only (layer corpus, generated forms, self-made photo).

const SHOTS = '/mnt/project-files/M15-09';
const PHOTO = join(import.meta.dirname, 'fixtures/self-made/images/site-photo-1.jpg');

test.use({ deviceScaleFactor: 2 });

const tabs = (page: Page) => page.getByRole('tablist', { name: 'Open documents' }).getByRole('tab');
const dialog = (page: Page) => page.getByRole('dialog', { name: 'Combine Files' });
const layersPane = (page: Page) => page.locator('.layers-pane');
const b64 = (b: Uint8Array | Buffer) => Buffer.from(b).toString('base64');

async function shot(page: Page, name: string) {
  await page.mouse.move(0, 0);
  await page.waitForTimeout(400);
  try {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
  } catch {
    await page.screenshot({ path: `test-results/M15-09/${name}.png` });
  }
}

async function openFile(page: Page, name: string, bytes: Uint8Array) {
  await drop(page, [{ name, b64: b64(bytes) }]);
  await expect(tabs(page).filter({ hasText: name })).toHaveAttribute('aria-selected', 'true');
  await page.locator('[data-page="0"] img.page-preview').waitFor();
}

/** Each showOpenFilePicker call returns the next list of files. */
async function stubOpenPicker(page: Page, picks: DropFile[][]) {
  await page.evaluate((queue) => {
    const w = window as unknown as { showOpenFilePicker: () => Promise<unknown[]> };
    w.showOpenFilePicker = () => {
      const files = queue.shift() ?? [];
      return Promise.resolve(
        files.map((f) => {
          const bytes = Uint8Array.from(atob(f.b64), (c) => c.charCodeAt(0));
          const file = new File([bytes], f.name, { type: f.type ?? 'application/pdf' });
          return { kind: 'file', name: f.name, getFile: () => Promise.resolve(file) };
        }),
      );
    };
  }, picks);
}

async function openCombine(page: Page) {
  await page.getByRole('tab', { name: 'Organize' }).click();
  await page
    .getByRole('toolbar', { name: 'Organize commands' })
    .getByRole('button', { name: 'Combine Files' })
    .click();
  await expect(dialog(page)).toBeVisible();
}

for (const theme of ['light', 'dark'] as const)
  test(`open documents, an image and a layered file: layers grouped per file and joined (${theme})`, async ({
    page,
  }) => {
    test.setTimeout(120_000);
    if (theme === 'dark') await darkTheme(page);
    await page.setViewportSize({ width: 1366, height: 900 });
    await page.goto('/');
    await openFile(page, 'markups.pdf', layerFileBytes('03_markups_on_layers.pdf'));
    await openFile(page, 'plan.pdf', layerFileBytes('01_cad_plan_8_layers.pdf'));
    await stubOpenPicker(page, [
      [
        { name: 'site photo.jpg', b64: b64(readFileSync(PHOTO)), type: 'image/jpeg' },
        { name: 'markups copy.pdf', b64: b64(layerFileBytes('03_markups_on_layers.pdf')) },
      ],
    ]);
    await openCombine(page);
    const d = dialog(page);
    // The active document is listed; the other open one comes from the menu.
    await expect(d.locator('.combine-name')).toHaveText(['plan.pdf']);
    await d.getByRole('button', { name: 'Add Open Document' }).click();
    await page.getByRole('menuitem', { name: 'markups.pdf' }).click();
    await d.getByRole('button', { name: 'Add Files…' }).click();
    await expect(d.locator('.combine-name')).toHaveText([
      'plan.pdf',
      'markups.pdf',
      'site photo.jpg',
      'markups copy.pdf',
    ]);
    await expect(d.getByText('Image, one page')).toBeVisible();
    await expect(d.getByTestId('combine-total')).toHaveText('4 pages from 4 files');
    await expect(d.locator('.combine-thumb canvas:not(.combine-thumb--loading)')).toHaveCount(4);
    // The photo goes first (keyboard path).
    await d.getByRole('button', { name: 'Move site photo.jpg up' }).click();
    await d.getByRole('button', { name: 'Move site photo.jpg up' }).click();
    expect((await new AxeBuilder({ page }).include('.ui-dialog').analyze()).violations).toEqual([]);
    await shot(page, `01-dialog-${theme}`);

    await d.getByRole('button', { name: 'Combine', exact: true }).click();
    await expect(tabs(page)).toHaveCount(3);
    await expect(tabs(page).nth(2)).toHaveAccessibleName('Combined (4 pages).pdf, unsaved changes');
    const id = (await cap(page, 'view', 'activeDocId')) as string;
    await expect
      .poll(async () => ((await cap(page, 'pages', 'info', id)) as unknown[]).length)
      .toBe(4);

    // Layers: each file's drawing layers under its name, one set of markup layers.
    await page
      .getByRole('complementary', { name: 'Navigation panes' })
      .getByRole('button', { name: 'Layers' })
      .click();
    const drawing = layersPane(page).getByRole('list', { name: 'Drawing layers' });
    await expect(drawing.locator('.layer-heading')).toHaveText(['plan', 'markups', 'markups copy']);
    const markups = layersPane(page).getByRole('list', { name: 'Markup layers' });
    await expect(markups.getByText('Site walk', { exact: true })).toHaveCount(1);
    await expect(markups.getByText('Hidden review', { exact: true })).toHaveCount(1);
    await page.locator('[data-page="1"] img.page-preview').scrollIntoViewIfNeeded();
    await shot(page, `02-layers-${theme}`);
  });

test('form fields: clashing names listed with their new names, then renamed', async ({ page }) => {
  await page.setViewportSize({ width: 1366, height: 900 });
  await page.goto('/');
  await openFile(page, 'inspection form.pdf', fullFormPdf());
  await openCombine(page);
  const d = dialog(page);
  // The same form twice: every field name clashes.
  await d.getByRole('button', { name: 'Add Open Document' }).click();
  await page.getByRole('menuitem', { name: 'inspection form.pdf' }).click();
  const renames = d.getByRole('list', { name: 'Form fields renamed' });
  await expect(renames.getByRole('listitem')).toHaveCount(8);
  await expect(renames.getByRole('listitem').first()).toHaveText(
    /^\w+ → \w+_2 \(inspection form\.pdf\)$/u,
  );
  await shot(page, '03-field-renames-light');
  // Without form fields nothing is renamed.
  await d.getByRole('checkbox', { name: /^Form fields/u }).uncheck();
  await expect(renames).toHaveCount(0);
  await d.getByRole('checkbox', { name: /^Form fields/u }).check();
  await d.getByRole('button', { name: 'Combine', exact: true }).click();
  await expect(tabs(page)).toHaveCount(2);
  await expect(page.getByTestId('snapshot-toast')).toHaveText(
    '8 form fields were renamed so they stay apart.',
  );
});
