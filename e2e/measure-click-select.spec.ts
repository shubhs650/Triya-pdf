import type { Page } from '@playwright/test';
import { simplePdf } from './fixtures/generate.ts';
import { cap, drop } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';

// A click selects a measurement as it selects a comment (owner's bug report
// after M14): on its line or outline, a little off it too, on an Angle's arm,
// a Radius's circle, a Count's symbol, an Area's see-through fill, a
// caption, and a Length's dimension line set beside its points. Selected, it
// moves with a drag and goes with Delete. With a measuring tool on, a click
// still places a point. Self-made sheet only.

interface Obj {
  id: string;
  contents?: string;
  measure?: { tool: string; fill?: string; pts?: { x: number; y: number }[] };
  leader?: { ll: number } | null;
}

type XY = [number, number];

const measureTab = (page: Page) => page.getByRole('toolbar', { name: 'Measure commands' });
const objects = async (page: Page, id: string) =>
  ((await cap(page, 'annotate', 'objects', id)) as Obj[] | null) ?? [];
const one = async (page: Page, id: string, annot: string) =>
  (await objects(page, id)).find((o) => o.id === annot);
const selected = async (page: Page, id: string) =>
  ((await cap(page, 'annotate', 'selected', id)) as string[] | null) ?? [];

async function open(page: Page, bytes: Uint8Array = simplePdf(1), name = 'sheet.pdf') {
  // Tall enough for the whole page at Fit Width: no scrolling between clicks.
  await page.setViewportSize({ width: 1280, height: 1600 });
  await page.goto('/');
  await cap(page, 'annotate', 'setProfile', 'Ana de Vries');
  await drop(page, [{ name, b64: Buffer.from(bytes).toString('base64') }]);
  await expect(page.locator('[data-page="0"] img.page-preview')).toBeVisible();
  const id = (await cap(page, 'view', 'activeDocId')) as string;
  await expect.poll(() => cap(page, 'annotate', 'list', id)).not.toBeNull();
  await page.getByRole('tab', { name: 'Measure', exact: true }).click();
  return id;
}

async function setScale(page: Page, real: string) {
  await measureTab(page).getByRole('button', { name: 'Set Scale' }).click();
  const dialog = page.getByRole('dialog', { name: 'Set scale' });
  await dialog.getByLabel('Real').fill(real);
  await dialog.getByLabel('Units').selectOption({ label: 'Metres' });
  await dialog.getByRole('button', { name: 'Apply' }).click();
  await expect(dialog).toBeHidden();
}

/** A page point (EmbedPDF page points, A4) on screen. */
async function at(page: Page, [x, y]: XY) {
  const box = await page.locator('[data-page="0"] .page-content').boundingBox();
  if (!box) throw new Error('page not laid out');
  const s = box.width / 595;
  return { x: box.x + x * s, y: box.y + y * s };
}

async function tool(page: Page, name: string) {
  const b = measureTab(page).getByRole('button', { name, exact: true });
  // A tool stays on after it places a measurement; a click would turn it off.
  if ((await b.getAttribute('aria-pressed')) !== 'true') await b.click();
  await expect(b).toHaveAttribute('aria-pressed', 'true');
}

/** Draws a measurement by clicks (Enter ends a line or shape); returns it once it has its value. */
async function draw(page: Page, id: string, name: string, pts: XY[], enter: boolean) {
  const before = (await objects(page, id)).map((o) => o.id);
  await tool(page, name);
  for (const p of pts) {
    const s = await at(page, p);
    await page.mouse.move(s.x, s.y, { steps: 4 });
    await page.mouse.click(s.x, s.y);
  }
  if (enter) await page.keyboard.press('Enter');
  await expect
    .poll(async () => (await objects(page, id)).some((o) => !before.includes(o.id) && !!o.contents))
    .toBe(true);
  const m = (await objects(page, id)).find((o) => !before.includes(o.id));
  if (!m) throw new Error('measurement missing');
  return m;
}

/** The Select pointer, with nothing selected. */
async function selectPointer(page: Page, id: string) {
  await page.getByRole('tab', { name: 'Home', exact: true }).click();
  const b = page.getByRole('button', { name: 'Select', exact: true });
  await b.click();
  await expect(b).toHaveAttribute('aria-pressed', 'true');
  await cap(page, 'annotate', 'selectMany', id, []);
}

/** Clicks a page point with nothing selected; what is selected after. */
async function clickAt(page: Page, id: string, p: XY | { x: number; y: number }) {
  await cap(page, 'annotate', 'selectMany', id, []);
  await expect.poll(() => selected(page, id)).toEqual([]);
  const s = Array.isArray(p) ? await at(page, p) : p;
  await page.mouse.move(s.x, s.y, { steps: 3 });
  await page.mouse.click(s.x, s.y);
  return selected(page, id);
}

test('a click on any measurement selects it, as on a comment; a drag moves it, Delete removes it @smoke', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const id = await open(page);
  await setScale(page, '100');
  const length = await draw(
    page,
    id,
    'Length',
    [
      [60, 60],
      [200, 60],
    ],
    true,
  );
  const area = await draw(
    page,
    id,
    'Area',
    [
      [300, 60],
      [450, 60],
      [450, 160],
      [300, 160],
    ],
    true,
  );
  expect(area.measure?.fill).toBeTruthy();
  const angle = await draw(
    page,
    id,
    'Angle',
    [
      [150, 300],
      [60, 300],
      [105, 240],
    ],
    false,
  );
  const radius = await draw(
    page,
    id,
    'Radius',
    [
      [130, 450],
      [180, 450],
    ],
    false,
  );
  const count = await draw(page, id, 'Count', [[400, 450]], false);
  await page.keyboard.press('Escape');
  await selectPointer(page, id);

  // Near the line (about 6 screen pixels off), on the outline, an Angle's arm, a
  // Radius's circle (far from its points), a Count's symbol, inside a filled Area.
  expect(await clickAt(page, id, [130, 64])).toEqual([length.id]);
  expect(await clickAt(page, id, [375, 63])).toEqual([area.id]);
  expect(await clickAt(page, id, [320, 145])).toEqual([area.id]);
  expect(await clickAt(page, id, [80, 302])).toEqual([angle.id]);
  expect(await clickAt(page, id, [130, 501])).toEqual([radius.id]);
  expect(await clickAt(page, id, [180, 450])).toEqual([radius.id]);
  expect(await clickAt(page, id, [400, 450])).toEqual([count.id]);
  // Empty paper selects nothing.
  expect(await clickAt(page, id, [500, 700])).toEqual([]);

  // The caption: where it shows while selected.
  await cap(page, 'annotate', 'select', id, 0, length.id);
  const caption = await page.locator('.selected-measure-caption').boundingBox();
  if (!caption) throw new Error('no caption');
  expect(
    await clickAt(page, id, {
      x: caption.x + caption.width / 2,
      y: caption.y + caption.height / 2,
    }),
  ).toEqual([length.id]);

  // A Length's dimension line dragged 40 pt off its points: a click on it selects.
  await cap(page, 'annotate', 'select', id, 0, length.id);
  const grip = await page.getByTestId('measure-line-grip').boundingBox();
  if (!grip) throw new Error('no grip');
  const to = await at(page, [130, 100]);
  await page.mouse.move(grip.x + grip.width / 2, grip.y + grip.height / 2);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(async () => Math.abs((await one(page, id, length.id))?.leader?.ll ?? 0))
    .toBeGreaterThan(39);
  expect(await clickAt(page, id, [130, 101])).toEqual([length.id]);

  // A press on an unselected Count and a drag: it moves, in one go.
  const from = await at(page, [400, 450]);
  const end = await at(page, [440, 450]);
  await cap(page, 'annotate', 'selectMany', id, []);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(end.x, end.y, { steps: 8 });
  await page.mouse.up();
  await expect
    .poll(async () => (await one(page, id, count.id))?.measure?.pts?.[0]?.x ?? 0)
    .toBeCloseTo(440, -1);
  expect(await selected(page, id)).toEqual([count.id]);

  // Clicked, then Delete: gone.
  expect(await clickAt(page, id, [80, 302])).toEqual([angle.id]);
  await page.keyboard.press('Delete');
  await expect.poll(async () => !!(await one(page, id, angle.id))).toBe(false);

  // With a measuring tool on, a click inside the Area places a point instead.
  await page.getByRole('tab', { name: 'Measure', exact: true }).click();
  await tool(page, 'Length');
  await cap(page, 'annotate', 'selectMany', id, []);
  const inside = await at(page, [320, 145]);
  await page.mouse.move(inside.x, inside.y, { steps: 3 });
  await page.mouse.click(inside.x, inside.y);
  await expect(page.getByTestId('measure-live')).toBeVisible();
  expect(await selected(page, id)).toEqual([]);
  await page.keyboard.press('Escape');
});

test('measurements read back from the saved file select with a click too', async ({ page }) => {
  const bytes = simplePdf(1);
  const id = await open(page, bytes);
  await setScale(page, '100');
  await draw(
    page,
    id,
    'Angle',
    [
      [150, 300],
      [60, 300],
      [105, 240],
    ],
    false,
  );
  await draw(
    page,
    id,
    'Radius',
    [
      [130, 450],
      [180, 450],
    ],
    false,
  );
  await draw(page, id, 'Count', [[400, 450]], false);
  await draw(
    page,
    id,
    'Area',
    [
      [300, 60],
      [450, 60],
      [450, 160],
      [300, 160],
    ],
    true,
  );
  await draw(
    page,
    id,
    'Length',
    [
      [60, 60],
      [200, 60],
    ],
    true,
  );
  await page.keyboard.press('Escape');
  const s = (await cap(page, 'save', 'verifiedSave', id)) as { mode: string; tail: string };
  expect(s.mode).toBe('narrow');
  const file = Buffer.concat([Buffer.from(bytes), Buffer.from(s.tail, 'base64')]);

  const back = await open(page, file, 'saved.pdf');
  await expect.poll(async () => (await objects(page, back)).length).toBe(5);
  const byText = async (re: RegExp) =>
    (await objects(page, back)).find((o) => re.test(o.contents ?? ''))?.id;
  await selectPointer(page, back);
  expect(await clickAt(page, back, [80, 302])).toEqual([await byText(/^∠/)]);
  expect(await clickAt(page, back, [130, 501])).toEqual([await byText(/^R /)]);
  expect(await clickAt(page, back, [400, 450])).toEqual([await byText(/1$/)]);
  // Inside the filled Area, and on the Length's caption.
  expect(await clickAt(page, back, [320, 145])).toEqual([await byText(/m²$/)]);
  const length = (await byText(/ m$/)) ?? '';
  await cap(page, 'annotate', 'select', back, 0, length);
  const caption = await page.locator('.selected-measure-caption').boundingBox();
  if (!caption) throw new Error('no caption');
  expect(
    await clickAt(page, back, {
      x: caption.x + caption.width / 2,
      y: caption.y + caption.height / 2,
    }),
  ).toEqual([length]);
});
