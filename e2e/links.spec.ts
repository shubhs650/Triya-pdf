import AxeBuilder from '@axe-core/playwright';
import { mkdirSync, readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { simplePdf } from './fixtures/generate.ts';
import { cap, darkTheme, drop } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

// M15-06 (D-83, plan M15 §6): the Links pane (This page or All pages, Go to,
// Edit, Delete), Check links against the layer corpus's link sheet, Auto-link
// with the count first, every link target (page, spot, web, email, another
// PDF), following an email or another PDF (asked first), and a link's border
// and highlight in the Properties pane; axe light and dark; screenshots.

interface Obj {
  id: string;
  type: number;
  pageIndex: number;
  target?: { type: string; action?: { type: number; uri?: string; file?: string } };
  strokeWidth?: number;
  strokeStyle?: number;
  strokeColor?: string;
  highlight?: string;
}

const LINK = 2;
const SHOTS = '/mnt/project-files/M15-06';
const CORPUS = 'Synthetic PDF Corpus/layers';
const LINK_SHEET = '04_offpage_markups_and_links.pdf';

const pane = (page: Page) => page.getByTestId('links-pane');
const rows = (page: Page) => page.getByTestId('links-row');
const objects = async (page: Page, id: string) =>
  ((await cap(page, 'annotate', 'objects', id)) as Obj[] | null) ?? [];
const links = async (page: Page, id: string) =>
  (await objects(page, id)).filter((o) => o.type === LINK);
const axe = async (page: Page) =>
  (await new AxeBuilder({ page }).analyze()).violations.map((v) => v.id);
const corpus = (name: string) => ({
  name,
  b64: readFileSync(`${CORPUS}/${name}`).toString('base64'),
});

test.use({ deviceScaleFactor: 2 });

async function shot(page: Page, name: string) {
  await page.waitForTimeout(400);
  try {
    mkdirSync(SHOTS, { recursive: true });
    await page.screenshot({ path: `${SHOTS}/${name}.png` });
  } catch {
    await page.screenshot({ path: `test-results/M15-06/${name}.png` });
  }
}

async function open(page: Page, files: { name: string; b64: string }[], width = 1366) {
  await page.setViewportSize({ width, height: 860 });
  await page.goto('/');
  await cap(page, 'annotate', 'setProfile', 'Ana de Vries');
  await drop(page, files);
  await expect(page.locator('[data-page="0"] img.page-preview')).toBeVisible();
  const id = (await cap(page, 'view', 'activeDocId')) as string;
  await expect.poll(() => cap(page, 'annotate', 'list', id)).not.toBeNull();
  return id;
}

async function openPane(page: Page) {
  await page.getByRole('button', { name: 'Links', exact: true }).click();
  await expect(pane(page)).toBeVisible();
}

async function savedTail(page: Page, id: string): Promise<string> {
  const saved = (await cap(page, 'save', 'verifiedSave', id)) as {
    fellBack: boolean;
    tail: string;
  };
  expect(saved.fellBack).toBe(false);
  return Buffer.from(saved.tail, 'base64').toString('latin1');
}

/** Screen point of a page point (top-left origin) on page 1 of a `width`-point page. */
async function at(page: Page, x: number, y: number, width = 595) {
  const box = await page.locator('[data-page="0"] .page-content').boundingBox();
  if (!box) throw new Error('page not laid out');
  const s = box.width / width;
  return { x: box.x + x * s, y: box.y + y * s };
}

async function drawLink(page: Page, from: [number, number], to: [number, number]) {
  await page.getByRole('tab', { name: 'Comment' }).click();
  const b = page
    .getByRole('toolbar', { name: 'Comment commands' })
    .getByRole('button', { name: 'Link', exact: true });
  if ((await b.getAttribute('aria-pressed')) !== 'true') await b.click();
  const a = await at(page, ...from);
  const c = await at(page, ...to);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(c.x, c.y, { steps: 6 });
  await page.mouse.up();
}

test('the Links pane lists the links, Check links names the broken ones (axe light and dark)', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const id = await open(page, [corpus(LINK_SHEET)]);
  await openPane(page);
  await expect(rows(page)).toHaveCount(17);
  await expect(pane(page)).toContainText('https://example.com/standards/layers');
  await expect(pane(page)).toContainText('Email reviews@example.com');
  await expect(pane(page)).toContainText('01_cad_plan_8_layers.pdf, page');
  await expect(pane(page)).toContainText('“DetailA”');
  await expect(page.getByRole('status').filter({ hasText: '17 links' })).toBeVisible();

  // This page: sheet 1's fifteen.
  await pane(page).getByText('This page', { exact: true }).click();
  await expect(rows(page)).toHaveCount(15);
  await pane(page).getByText('All pages', { exact: true }).click();

  await pane(page).getByRole('button', { name: 'Check Links' }).click();
  const check = page.getByTestId('links-check');
  await expect(check).toContainText('3 of 17 links go nowhere.');
  await expect(check).toContainText('3 links go to another file or program: not checked.');
  await expect(page.getByTestId('links-problem')).toHaveCount(3);
  await expect(pane(page)).toContainText('“no-such-destination” is not in this file');
  await expect(pane(page)).toContainText('Page 8 is not in this file');
  await expect(pane(page)).toContainText('Does nothing');
  await check.getByLabel('Show only links that go nowhere').check();
  await expect(rows(page)).toHaveCount(3);
  await shot(page, '01-check-links');
  expect(await axe(page)).toEqual([]);

  // Delete the link that does nothing: the check forgets it; undo brings it back.
  const list = page.getByTestId('links-list');
  await list.focus();
  await page.keyboard.press('End');
  await page.keyboard.press('Delete');
  await expect(rows(page)).toHaveCount(2);
  await expect.poll(async () => (await links(page, id)).length).toBe(16);
  await cap(page, 'annotate', 'undo', id);
  await expect.poll(async () => (await links(page, id)).length).toBe(17);
});

test('the Links pane and Check links in the dark theme (axe)', async ({ page }) => {
  await darkTheme(page);
  await open(page, [corpus(LINK_SHEET)]);
  await openPane(page);
  await pane(page).getByRole('button', { name: 'Check Links' }).click();
  await expect(page.getByTestId('links-check')).toContainText('3 of 17 links go nowhere.');
  await shot(page, '02-check-links-dark');
  expect(await axe(page)).toEqual([]);
  await pane(page).getByRole('button', { name: 'Auto-Link…' }).click();
  await expect(page.getByTestId('auto-link-count')).toContainText('4 addresses');
  await shot(page, '10-auto-link-dark');
  expect(await axe(page)).toEqual([]);
});

test('Go to selects the link, its target and style show in Properties, and the style is saved', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const id = await open(page, [corpus(LINK_SHEET)]);
  await openPane(page);
  await rows(page).filter({ hasText: 'https://example.com/standards/layers' }).click();
  await expect
    .poll(async () => ((await cap(page, 'annotate', 'selected', id)) as string[] | null) ?? [])
    .toEqual(['lc04-link-07']);
  await page.getByRole('button', { name: 'Properties Pane', exact: true }).click();
  const props = page.locator('.annot-props');
  await expect(props.getByLabel('Goes to')).toHaveValue('https://example.com/standards/layers');
  await expect(props.getByLabel('Border', { exact: true })).toHaveValue('dashed');
  await props.getByLabel('Border', { exact: true }).selectOption('solid');
  await props.getByLabel('Highlight on click').selectOption('O');
  await expect
    .poll(async () => (await links(page, id)).find((l) => l.id === 'lc04-link-07'))
    .toMatchObject({ highlight: 'O', strokeStyle: 1 });
  await shot(page, '03-link-properties');
  expect(await axe(page)).toEqual([]);

  // The page draws the border; a click flashes the outline, then asks before the browser opens it.
  const button = page.getByRole('button', { name: 'Link to https://example.com/standards/layers' });
  await expect(button).toHaveAttribute('data-highlight', 'O');
  await expect(button).toHaveCSS('border-top-style', 'solid');

  const tail = await savedTail(page, id);
  expect(tail).toMatch(/\/NM\s*\(lc04-link-07\)/);
  expect(tail).toMatch(/\/H\s*\/O/);
  expect(tail).toMatch(/\/BS\s*<<[^>]*\/S\s*\/S/);
});

test('every link target: page, spot, web, email and another PDF, followed after asking', async ({
  page,
}) => {
  test.setTimeout(150_000);
  const id = await open(page, [
    { name: 'other.pdf', b64: Buffer.from(simplePdf(4)).toString('base64') },
    { name: 'targets.pdf', b64: Buffer.from(simplePdf(3)).toString('base64') },
  ]);
  expect(id).toBeTruthy();
  const docId = (await cap(page, 'view', 'activeDocId')) as string;
  const dialog = page.getByRole('dialog', { name: 'Link' });

  // A spot: the dialog steps aside while the view goes there.
  await drawLink(page, [100, 100], [250, 120]);
  await dialog.getByLabel('A spot in this document (page, position and zoom)').check();
  await expect(dialog.getByTestId('link-spot')).toHaveText('No spot chosen yet.');
  await dialog.getByRole('button', { name: 'Create link' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Choose the spot');
  await dialog.getByRole('button', { name: 'Choose the Spot…' }).click();
  const bar = page.getByTestId('link-spot-bar');
  await expect(bar).toBeVisible();
  await expect(dialog).toBeHidden();
  await cap(page, 'view', 'zoom', 1.5);
  const pageBox = page
    .getByRole('contentinfo', { name: 'Status bar' })
    .getByRole('textbox', { name: 'Page number' });
  await pageBox.fill('2');
  await pageBox.press('Enter');
  await expect(pageBox).toHaveValue('2');
  await shot(page, '04-spot-bar');
  await bar.getByRole('button', { name: 'Use This View' }).click();
  await expect(dialog.getByTestId('link-spot')).toHaveText(/^Page 2 at 150/);
  await shot(page, '05-link-dialog-spot');
  expect(await axe(page)).toEqual([]);
  await dialog.getByRole('button', { name: 'Create link' }).click();
  await expect(dialog).toBeHidden();

  // Back to page 1 for the rest.
  await cap(page, 'view', 'zoom', 1);
  await page.waitForTimeout(300);
  await pageBox.fill('1');
  await pageBox.press('Enter');
  await expect(pageBox).toHaveValue('1');
  await page.waitForTimeout(300);

  await drawLink(page, [100, 160], [250, 180]);
  await dialog.getByLabel('An email address').check();
  await dialog.getByLabel('Email address', { exact: true }).fill('not an address');
  await dialog.getByRole('button', { name: 'Create link' }).click();
  await expect(dialog.getByRole('alert')).toContainText('name@example.com');
  await dialog.getByLabel('Email address', { exact: true }).fill('checker@example.com');
  await dialog.getByRole('button', { name: 'Create link' }).click();
  await expect(dialog).toBeHidden();

  await drawLink(page, [100, 220], [250, 240]);
  await dialog.getByLabel('Another PDF').check();
  await dialog.getByLabel('File name').fill('C:\\drawings\\other.pdf');
  await dialog.getByLabel('Page in that file').fill('3');
  await dialog.getByRole('button', { name: 'Create link' }).click();
  await expect(dialog.getByRole('alert')).toContainText('PDF file name');
  await dialog.getByLabel('File name').fill('other.pdf');
  await shot(page, '06-link-dialog-file');
  await dialog.getByRole('button', { name: 'Create link' }).click();
  await expect(dialog).toBeHidden();

  await drawLink(page, [100, 280], [250, 300]);
  await dialog.getByLabel('A page in this document').check();
  await dialog.getByLabel('Page (1 to 3)').fill('3');
  await dialog.getByRole('button', { name: 'Create link' }).click();

  await drawLink(page, [100, 340], [250, 360]);
  await dialog.getByLabel('A web address').check();
  await dialog.getByLabel('Web address', { exact: true }).fill('example.com/specs');
  await dialog.getByRole('button', { name: 'Create link' }).click();
  await expect(dialog).toBeHidden();

  await expect.poll(async () => (await links(page, docId)).length).toBe(5);
  const made = await links(page, docId);
  expect(made.map((l) => l.target?.action?.type)).toEqual(expect.arrayContaining([1, 2, 3]));

  // The Links pane says where each goes.
  await openPane(page);
  await expect(pane(page)).toContainText('Page 2 at 150');
  await expect(pane(page)).toContainText('Email checker@example.com');
  await expect(pane(page)).toContainText('other.pdf, page 3');
  await expect(pane(page)).toContainText('Page 3');
  await expect(pane(page)).toContainText('https://example.com/specs');
  await shot(page, '07-links-pane');

  // Saved: a /GoToR with the file name only, a mailto: URI and an XYZ destination.
  const tail = await savedTail(page, docId);
  expect(tail).toMatch(/\/S\s*\/GoToR/);
  expect(tail).toMatch(/\/F\s*\(other\.pdf\)/);
  expect(tail).toMatch(/\/URI\s*\(mailto:checker@example\.com\)/);
  expect(tail).toMatch(/\/XYZ/);

  // Following: the hand tool, then each link.
  await page.keyboard.press('Escape');
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  await page
    .getByRole('toolbar', { name: 'Home commands' })
    .getByRole('button', { name: 'Hand', exact: true })
    .click();
  await page.getByRole('button', { name: 'Link to email checker@example.com' }).click();
  await expect(page.getByTestId('link-url')).toHaveText('mailto:checker@example.com');
  await page.getByRole('button', { name: 'Cancel' }).click();

  await page.getByRole('button', { name: 'Link to other.pdf, page 3' }).click();
  const fileDialog = page.getByRole('dialog', { name: 'Open another PDF?' });
  await expect(fileDialog.getByTestId('link-file')).toHaveText('other.pdf');
  await shot(page, '08-open-other-pdf');
  expect(await axe(page)).toEqual([]);
  await fileDialog.getByRole('button', { name: 'Go to Its Tab' }).click();
  await expect(fileDialog).toBeHidden();
  await expect.poll(() => cap(page, 'view', 'activeDocId')).not.toBe(docId);
  await expect(pageBox).toHaveValue('3');

  // Back, and the spot: page 2 at 150 %.
  await page.getByRole('tab', { name: /targets\.pdf/ }).click();
  await expect.poll(() => cap(page, 'view', 'activeDocId')).toBe(docId);
  await page.getByRole('button', { name: 'Link to page 2', exact: true }).click();
  await expect(pageBox).toHaveValue('2');
  await expect(
    page.getByRole('contentinfo', { name: 'Status bar' }).getByRole('textbox', { name: 'Zoom' }),
  ).toHaveValue(/^150\s?%$/);
});

test('Edit changes a link’s target in one undo step', async ({ page }) => {
  const id = await open(page, [corpus(LINK_SHEET)]);
  await openPane(page);
  await rows(page).filter({ hasText: 'Email reviews@example.com' }).click();
  await pane(page).getByRole('button', { name: 'Edit…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Link' });
  await expect(dialog.getByLabel('An email address')).toBeChecked();
  await expect(dialog.getByLabel('Email address', { exact: true })).toHaveValue(
    'reviews@example.com',
  );
  await dialog.getByLabel('Email address', { exact: true }).fill('sheets@example.com');
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(pane(page)).toContainText('Email sheets@example.com');
  await cap(page, 'annotate', 'undo', id);
  await expect(pane(page)).toContainText('Email reviews@example.com');
});

test('Auto-link shows the count first, then makes the links in one undo step', async ({ page }) => {
  test.setTimeout(120_000);
  const id = await open(page, [corpus(LINK_SHEET)]);
  await openPane(page);
  await pane(page).getByRole('button', { name: 'Auto-Link…' }).click();
  const dialog = page.getByRole('dialog', { name: 'Auto-Link' });
  const count = dialog.getByTestId('auto-link-count');
  await expect(count).toContainText('4 addresses will become links.');
  await expect(count).toContainText('3 web addresses');
  await expect(count).toContainText('1 email address');
  await shot(page, '09-auto-link');
  expect(await axe(page)).toEqual([]);
  const before = (await links(page, id)).length;
  await dialog.getByRole('button', { name: 'Make 4 Links' }).click();
  await expect(dialog).toBeHidden();
  await expect.poll(async () => (await links(page, id)).length).toBe(before + 4);
  const uris = (await links(page, id)).map((l) => l.target?.action?.uri).filter(Boolean);
  expect(uris).toEqual(
    expect.arrayContaining([
      'https://example.com/specs/rev-b',
      'https://www.example.org/drawings',
      'mailto:checker@example.com',
      'http://example.net/standards?id=42',
    ]),
  );
  await cap(page, 'annotate', 'undo', id);
  await expect.poll(async () => (await links(page, id)).length).toBe(before);

  // Run again after redo: nothing left to link.
  await cap(page, 'annotate', 'redo', id);
  await expect.poll(async () => (await links(page, id)).length).toBe(before + 4);
  await pane(page).getByRole('button', { name: 'Auto-Link…' }).click();
  await expect(count).toContainText('No addresses without a link were found');
});
