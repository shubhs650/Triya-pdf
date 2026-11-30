import AxeBuilder from '@axe-core/playwright';
import type { Page } from '@playwright/test';
import { simplePdf } from './fixtures/generate.ts';
import { layerFileBytes } from './fixtures/layer-corpus/index.ts';
import { cap, darkTheme, drop } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

// M15-05 (D-81, ADR-036 Amendment 1): markup layers. The first comment goes on a
// new layer "Markups" and the first measurement on "Measurements"; the Layers pane
// has every command, by mouse and by keys; a hidden or locked layer's markups are
// out of reach; the layers, the markups' /OC and their wrapped appearances are
// written with the next Ctrl+S (rule 7) and read back. Self-made PDFs only.

interface Markup {
  status: string;
  error: string | null;
  layers: { name: string; parent: string | null; locked: boolean; print: string | null }[];
  on: Record<string, string | null>;
  active: string | null;
}

const tabs = (page: Page) => page.getByRole('tablist', { name: 'Open documents' }).getByRole('tab');
const pane = (page: Page) => page.locator('.layers-pane');
const list = (page: Page) => pane(page).getByRole('list', { name: 'Markup layers' });
const row = (page: Page, name: string) =>
  list(page)
    .locator('[data-markup-layer]')
    .filter({
      has: page.locator('.layer-name-button, .layer-rename').filter({ hasText: name }),
    });
const nameButton = (page: Page, name: string) =>
  list(page).getByRole('button', { name, exact: true });
const menu = async (page: Page, name: string) => {
  await list(page)
    .getByRole('button', { name: `Options for ${name}`, exact: true })
    .click();
  return page.getByRole('menu');
};
const markup = (page: Page, id: string) => cap(page, 'layers', 'markup', id) as Promise<Markup>;
const names = async (page: Page, id: string) => (await markup(page, id)).layers.map((l) => l.name);
const selected = async (page: Page, id: string) =>
  ((await cap(page, 'annotate', 'selected', id)) as string[] | null) ?? [];
const ids = async (page: Page, id: string) =>
  (((await cap(page, 'annotate', 'list', id)) as { id: string; commit: string }[] | null) ?? [])
    .filter((o) => o.commit !== 'deleted')
    .map((o) => o.id);
const square = (page: Page, id: string, x = 60, y = 60) =>
  cap(page, 'annotate', 'createSquare', id, 0, x, y) as Promise<string>;

async function open(page: Page, bytes: Uint8Array | Buffer = simplePdf(1), name = 'sheet.pdf') {
  await page.goto('/');
  await cap(page, 'annotate', 'setProfile', 'Ana de Vries');
  await drop(page, [{ name, b64: Buffer.from(bytes).toString('base64') }]);
  await expect(page.locator('[data-page="0"] img.page-preview')).toBeVisible();
  const id = (await cap(page, 'view', 'activeDocId')) as string;
  await expect.poll(() => cap(page, 'annotate', 'list', id)).not.toBeNull();
  await expect.poll(async () => (await markup(page, id)).status).toBe('ready');
  return id;
}

async function openLayers(page: Page): Promise<void> {
  const button = page
    .getByRole('complementary', { name: 'Navigation panes' })
    .getByRole('button', { name: 'Layers' });
  await expect(async () => {
    if ((await pane(page).count()) === 0) await button.click();
    await expect(list(page)).toBeVisible({ timeout: 2000 });
  }).toPass({ timeout: 10_000 });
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

test('auto layers: the first comment goes on Markups, a layer set active takes new items @smoke', async ({
  page,
}) => {
  const id = await open(page);
  const a = await square(page, id);
  await expect.poll(async () => (await markup(page, id)).on[a]).toBe('Markups');
  expect(await names(page, id)).toEqual(['Markups']);
  // One undo step with the comment: Undo takes the comment and the new layer away.
  await cap(page, 'annotate', 'undo', id);
  await expect.poll(() => names(page, id)).toEqual([]);
  await cap(page, 'annotate', 'redo', id);
  await expect.poll(() => names(page, id)).toEqual(['Markups']);
  await expect.poll(async () => (await markup(page, id)).on[a]).toBe('Markups');

  await openLayers(page);
  await expect(row(page, 'Markups')).toContainText('1 markup');
  // New Layer: named in place, then active by a click on its name.
  await pane(page).getByRole('button', { name: 'New Layer' }).click();
  const field = pane(page).getByRole('textbox', { name: 'Name of the layer' });
  await expect(field).toBeFocused();
  await field.fill('Review');
  await page.keyboard.press('Enter');
  await expect(nameButton(page, 'Review')).toBeFocused();
  await nameButton(page, 'Review').click();
  await expect(nameButton(page, 'Review')).toHaveAttribute('aria-pressed', 'true');
  await expect(nameButton(page, 'Review')).toHaveAccessibleDescription(
    /New comments and measurements go on this layer\./,
  );
  const b = await square(page, id, 260, 60);
  await expect.poll(async () => (await markup(page, id)).on[b]).toBe('Review');
  expect((await markup(page, id)).active).toBe('Review');

  // Automatic layers off and no active layer: a new comment is on no layer.
  await nameButton(page, 'Review').click();
  await expect(nameButton(page, 'Review')).toHaveAttribute('aria-pressed', 'false');
  await page.getByTestId('file-tab').click();
  const backstage = page.getByTestId('backstage');
  await backstage.getByRole('button', { name: 'Settings', exact: true }).click();
  const auto = backstage.getByTestId('layers-section').getByRole('checkbox', {
    name: 'Put new comments and measurements on automatic layers',
  });
  await expect(auto).toBeChecked();
  await auto.uncheck();
  await page.keyboard.press('Escape');
  await expect(backstage).toBeHidden();
  const c = await square(page, id, 60, 260);
  await expect.poll(() => ids(page, id)).toContain(c);
  expect((await markup(page, id)).on[c] ?? null).toBeNull();
  await openLayers(page);
  await expect(list(page).locator('[data-markup-layer-none]')).toContainText('1 markup');
});

test('every Layers pane command, by mouse and by keys, each one undo step', async ({ page }) => {
  test.setTimeout(120_000);
  const id = await open(page);
  const a = await square(page, id);
  const b = await square(page, id, 260, 60);
  await expect.poll(async () => (await markup(page, id)).on[b]).toBe('Markups');
  await openLayers(page);

  // New layer by keys: Tab to New Layer, Enter, type, Enter.
  await pane(page).getByRole('button', { name: 'New Layer' }).focus();
  await page.keyboard.press('Enter');
  await page.keyboard.type('Site notes');
  await page.keyboard.press('Enter');
  await expect(nameButton(page, 'Site notes')).toBeFocused();
  // F2 renames.
  await page.keyboard.press('F2');
  await page.keyboard.type('Site');
  await page.keyboard.press('Enter');
  await expect(nameButton(page, 'Site')).toBeFocused();
  await expect.poll(() => names(page, id)).toEqual(['Markups', 'Site']);
  // Alt+Up moves it up; Alt+Right makes it a sub-layer of the layer above; Alt+Left back out.
  await page.keyboard.press('Alt+ArrowUp');
  await expect.poll(() => names(page, id)).toEqual(['Site', 'Markups']);
  await page.keyboard.press('Alt+ArrowDown');
  await expect.poll(() => names(page, id)).toEqual(['Markups', 'Site']);
  await page.keyboard.press('Alt+ArrowRight');
  await expect
    .poll(async () => (await markup(page, id)).layers.find((l) => l.name === 'Site')?.parent)
    .toBe('Markups');
  await cap(page, 'annotate', 'undo', id);
  await expect
    .poll(async () => (await markup(page, id)).layers.find((l) => l.name === 'Site')?.parent)
    .toBeNull();
  await cap(page, 'annotate', 'redo', id);
  await expect
    .poll(async () => (await markup(page, id)).layers.find((l) => l.name === 'Site')?.parent)
    .toBe('Markups');
  await nameButton(page, 'Site').focus();
  await page.keyboard.press('Alt+ArrowLeft');
  await expect
    .poll(async () => (await markup(page, id)).layers.find((l) => l.name === 'Site')?.parent)
    .toBeNull();

  // Move Selected Markups Here (the menu, opened by Shift+F10).
  await cap(page, 'annotate', 'selectMany', id, [a]);
  await nameButton(page, 'Site').focus();
  await page.keyboard.press('Shift+F10');
  await page.getByRole('menuitem', { name: 'Move Selected Markups Here' }).click();
  await expect.poll(async () => (await markup(page, id)).on[a]).toBe('Site');
  await expect(row(page, 'Site')).toContainText('1 markup');

  // The eye hides a layer: its markups can't be selected; Hide Others and show again.
  await row(page, 'Markups').getByRole('button', { name: 'Hide Markups' }).click();
  await expect(row(page, 'Markups')).toHaveAttribute('data-shown', 'false');
  await cap(page, 'annotate', 'selectMany', id, [b]);
  expect(await selected(page, id)).toEqual([]);
  await row(page, 'Markups').getByRole('button', { name: 'Show Markups' }).click();
  await (await menu(page, 'Site')).getByRole('menuitem', { name: 'Hide Others' }).click();
  await expect(row(page, 'Markups')).toHaveAttribute('data-shown', 'false');
  await expect(row(page, 'Site')).toHaveAttribute('data-shown', 'true');
  await (
    await menu(page, 'Site')
  )
    .getByRole('menuitem', { name: 'Show All Markup Layers' })
    .click();
  await expect(row(page, 'Markups')).toHaveAttribute('data-shown', 'true');
  // A view only: hiding never changes the file's markups.

  // Lock: its markups can't be selected; Select All on Layer is greyed.
  await row(page, 'Site').getByRole('button', { name: 'Lock Site' }).click();
  await expect(row(page, 'Site')).toHaveAttribute('data-locked', 'true');
  await cap(page, 'annotate', 'selectMany', id, [a]);
  expect(await selected(page, id)).toEqual([]);
  await expect(
    (await menu(page, 'Site')).getByRole('menuitem', { name: 'Select All on Layer' }),
  ).toBeDisabled();
  await page.keyboard.press('Escape');
  await row(page, 'Site').getByRole('button', { name: 'Unlock Site' }).click();
  await expect(row(page, 'Site')).not.toHaveAttribute('data-locked', 'true');

  // Select All on Layer.
  await (
    await menu(page, 'Markups')
  )
    .getByRole('menuitem', { name: 'Select All on Layer' })
    .click();
  await expect.poll(() => selected(page, id)).toEqual([b]);

  // Printing: never prints.
  await (await menu(page, 'Site')).getByRole('menuitem', { name: 'Printing' }).click();
  await page.getByRole('menuitemradio', { name: 'Never prints' }).click();
  await expect
    .poll(async () => (await markup(page, id)).layers.find((l) => l.name === 'Site')?.print)
    .toBe('never');
  await page.keyboard.press('Escape');
  await expect(row(page, 'Site')).toContainText('Never prints');

  // New Sub-layer, then Merge Into: its markups and sub-layers go to the other layer.
  await (await menu(page, 'Markups')).getByRole('menuitem', { name: 'New Sub-layer' }).click();
  await page.keyboard.type('Clouds');
  await page.keyboard.press('Enter');
  await expect
    .poll(async () => (await markup(page, id)).layers.find((l) => l.name === 'Clouds')?.parent)
    .toBe('Markups');
  await (await menu(page, 'Site')).getByRole('menuitem', { name: 'Merge Into' }).click();
  await page.getByRole('menuitem', { name: 'Clouds' }).click();
  await expect.poll(() => names(page, id)).toEqual(['Markups', 'Clouds']);
  await expect.poll(async () => (await markup(page, id)).on[a]).toBe('Clouds');
  await cap(page, 'annotate', 'undo', id);
  await expect.poll(() => names(page, id)).toEqual(['Markups', 'Clouds', 'Site']);
  await expect.poll(async () => (await markup(page, id)).on[a]).toBe('Site');

  // Drag and drop: Site onto Markups' middle makes it a sub-layer.
  await nameButton(page, 'Site').dragTo(row(page, 'Markups'));
  await expect
    .poll(async () => (await markup(page, id)).layers.find((l) => l.name === 'Site')?.parent)
    .toBe('Markups');

  const { violations } = await new AxeBuilder({ page }).include('.layers-pane').analyze();
  expect(violations.map((v) => v.id)).toEqual([]);

  // Delete asks: "Markups" itself goes, so its markups stay on no layer.
  await nameButton(page, 'Markups').focus();
  await page.keyboard.press('Delete');
  const dialog = page.getByRole('dialog', { name: 'Delete Markups?' });
  await expect(dialog).toContainText('2 markups are on this layer or its sub-layers');
  await expect(dialog.getByRole('button', { name: 'Cancel' })).toBeFocused();
  await dialog.getByRole('button', { name: 'Keep Markups' }).click();
  await expect.poll(() => names(page, id)).toEqual([]);
  await expect(list(page).locator('[data-markup-layer-none]')).toContainText('2 markups');
  expect((await ids(page, id)).sort()).toEqual([a, b].sort());
  await cap(page, 'annotate', 'undo', id);
  await expect.poll(() => names(page, id)).toEqual(['Markups', 'Clouds', 'Site']);
  await expect.poll(async () => (await markup(page, id)).on[b]).toBe('Markups');

  // Delete with its markups: one step that Undo takes back whole.
  await (await menu(page, 'Site')).getByRole('menuitem', { name: 'Delete Layer…' }).click();
  await page
    .getByRole('dialog', { name: 'Delete Site?' })
    .getByRole('button', { name: 'Delete Markups Too' })
    .click();
  await expect.poll(() => ids(page, id)).toEqual([b]);
  await expect.poll(() => names(page, id)).toEqual(['Markups', 'Clouds']);
  await cap(page, 'annotate', 'undo', id);
  await expect.poll(async () => (await ids(page, id)).length).toBe(2);
  await expect.poll(() => names(page, id)).toEqual(['Markups', 'Clouds', 'Site']);
  await expect.poll(async () => (await markup(page, id)).on[a]).toBe('Site');
});

test('the Properties pane moves a markup to another layer; Tool Properties set where new items go', async ({
  page,
}) => {
  const id = await open(page);
  const a = await square(page, id);
  await expect.poll(async () => (await markup(page, id)).on[a]).toBe('Markups');
  await openLayers(page);
  await pane(page).getByRole('button', { name: 'New Layer' }).click();
  await page.keyboard.type('Checked');
  await page.keyboard.press('Enter');

  await page.getByRole('tab', { name: 'View' }).click();
  await page.getByRole('button', { name: 'Properties Pane', exact: true }).click();
  await cap(page, 'annotate', 'select', id, 0, a);
  const props = page.getByTestId('annotation-properties');
  await expect(props).toBeVisible();
  const field = props.getByLabel('Layer', { exact: true });
  await expect(field).toHaveValue(/.+/);
  await field.selectOption({ label: 'Checked' });
  await expect.poll(async () => (await markup(page, id)).on[a]).toBe('Checked');
  await cap(page, 'annotate', 'undo', id);
  await expect.poll(async () => (await markup(page, id)).on[a]).toBe('Markups');
});

test('markup layers are written with Ctrl+S and read back; lock and print survive', async ({
  page,
}) => {
  test.setTimeout(90_000);
  const original = simplePdf(1);
  const id = await open(page, original);
  const a = await square(page, id);
  await expect.poll(async () => (await markup(page, id)).on[a]).toBe('Markups');
  await openLayers(page);
  await pane(page).getByRole('button', { name: 'New Layer' }).click();
  await page.keyboard.type('Locked notes');
  await page.keyboard.press('Enter');
  await nameButton(page, 'Locked notes').click();
  const b = await square(page, id, 260, 60);
  await expect.poll(async () => (await markup(page, id)).on[b]).toBe('Locked notes');
  await row(page, 'Locked notes').getByRole('button', { name: 'Lock Locked notes' }).click();
  await (await menu(page, 'Markups')).getByRole('menuitem', { name: 'Printing' }).click();
  await page.getByRole('menuitemradio', { name: 'Print only' }).click();
  await page.keyboard.press('Escape');
  await expect
    .poll(async () => (await markup(page, id)).layers.map((l) => [l.name, l.locked, l.print]))
    .toEqual([
      ['Markups', false, 'only'],
      ['Locked notes', true, null],
    ]);
  const saved = await save(page, 'sheet.pdf');
  // Incremental (rule 7): the original bytes, then one update.
  expect(saved.subarray(0, original.length).equals(Buffer.from(original))).toBe(true);
  const tail = saved.subarray(original.length).toString('latin1');
  expect(tail).toContain('/OCProperties');
  expect(tail).toContain('/Locked');
  expect(tail.match(/%%EOF/g)?.length).toBe(1);
  await page.getByRole('button', { name: 'Close sheet.pdf' }).click();
  await expect(tabs(page)).toHaveCount(0);

  await drop(page, [{ name: 'again.pdf', b64: saved.toString('base64') }]);
  await expect(page.locator('[data-page="0"] img.page-preview')).toBeVisible();
  const again = (await cap(page, 'view', 'activeDocId')) as string;
  await expect.poll(async () => (await markup(page, again)).status).toBe('ready');
  const m = await markup(page, again);
  expect(m.layers.map((l) => [l.name, l.locked, l.print])).toEqual([
    ['Markups', false, 'only'],
    ['Locked notes', true, null],
  ]);
  expect(m.on[a]).toBe('Markups');
  expect(m.on[b]).toBe('Locked notes');
  // The locked layer's markup is out of reach after opening too.
  await cap(page, 'annotate', 'selectMany', again, [b]);
  expect(await selected(page, again)).toEqual([]);
});

test('a file with drawing layers keeps them; markup layers are listed apart', async ({ page }) => {
  const id = await open(page, layerFileBytes('01_cad_plan_8_layers.pdf'), 'plan.pdf');
  const a = await square(page, id);
  await expect.poll(async () => (await markup(page, id)).on[a]).toBe('Markups');
  await openLayers(page);
  await expect(pane(page).getByRole('list', { name: 'Drawing layers' })).toBeVisible();
  await expect(row(page, 'Markups')).toBeVisible();
  const saved = await save(page, 'plan.pdf');
  await page.getByRole('button', { name: 'Close plan.pdf' }).click();
  await drop(page, [{ name: 'plan again.pdf', b64: saved.toString('base64') }]);
  await expect(page.locator('[data-page="0"] img.page-preview')).toBeVisible();
  const again = (await cap(page, 'view', 'activeDocId')) as string;
  await expect.poll(async () => (await markup(page, again)).status).toBe('ready');
  expect(await names(page, again)).toEqual(['Markups']);
  await openLayers(page);
  await expect(
    pane(page).getByRole('list', { name: 'Drawing layers' }).getByRole('listitem'),
  ).not.toHaveCount(0);
  await expect(
    pane(page).getByRole('list', { name: 'Drawing layers' }).getByText('Markups', { exact: true }),
  ).toHaveCount(0);
});

test.describe('screenshots', () => {
  test.use({ deviceScaleFactor: 2 });
  for (const theme of ['light', 'dark'] as const) {
    test(`markup layers pass axe and are screenshotted (${theme})`, async ({ page }) => {
      if (theme === 'dark') await darkTheme(page);
      await page.setViewportSize({ width: 1280, height: 800 });
      const id = await open(page, layerFileBytes('01_cad_plan_8_layers.pdf'), 'plan.pdf');
      await square(page, id);
      await openLayers(page);
      await pane(page).getByRole('button', { name: 'New Layer' }).click();
      await page.keyboard.type('Site review');
      await page.keyboard.press('Enter');
      await nameButton(page, 'Site review').click();
      await row(page, 'Site review').getByRole('button', { name: 'Lock Site review' }).click();
      await (await menu(page, 'Markups')).getByRole('menuitem', { name: 'New Sub-layer' }).click();
      await page.keyboard.type('Clouds');
      await page.keyboard.press('Enter');
      await expect(row(page, 'Clouds')).toBeVisible();
      const { violations } = await new AxeBuilder({ page }).include('.layers-pane').analyze();
      expect(violations.map((v) => v.id)).toEqual([]);
      const dir = process.env.SHOTS_DIR;
      if (dir) {
        await nameButton(page, 'Markups').focus();
        await list(page).scrollIntoViewIfNeeded();
        await page.screenshot({ path: `${dir}/layers-pane-${theme}.png` });
        await menu(page, 'Markups');
        await page.screenshot({ path: `${dir}/layer-menu-${theme}.png` });
        await page.keyboard.press('Escape');
        await nameButton(page, 'Markups').focus();
        await page.keyboard.press('Delete');
        await expect(page.getByRole('dialog')).toBeVisible();
        await page.screenshot({ path: `${dir}/delete-dialog-${theme}.png` });
      }
    });
  }
});
