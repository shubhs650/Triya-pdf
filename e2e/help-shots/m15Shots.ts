// Help's pictures for M15 (M15-14): layers, import as layer, links, Combine Files,
// sheet names, page marks, templates and the mouse settings. Drawn on the
// self-made layer and page corpora (M15-01, M15-02; rule 13) with the real
// commands. shots.spec.ts runs these as tests, one picture each.
import type { Locator, Page } from '@playwright/test';
import { layerFileBytes } from '../fixtures/layer-corpus/index.ts';
import { pageBytes } from '../fixtures/page-corpus/index.ts';
import { cap, drop } from '../support/app.ts';
import { expect } from '../support/fixtures.ts';
import { shoot, type Box } from './shoot.ts';
import { dialog, panes, ribbonTab, start, toolbar } from './scenes.ts';

const PLAN = '01_cad_plan_8_layers.pdf';
const MARKUPS = '03_markups_on_layers.pdf';
const LINKS = '04_offpage_markups_and_links.pdf';
const SET = '01_sheet_set_A3_6_sheets.pdf';
const LETTERHEAD = '03_letterhead_A4.pdf';
const NAMED = '07_sheet_names_written.pdf';

/** Opens a corpus file under a person's name for it; returns its document id. */
async function openBytes(page: Page, name: string, bytes: Uint8Array): Promise<string> {
  await drop(page, [{ name, b64: Buffer.from(bytes).toString('base64') }]);
  await expect(page.locator('[data-page="0"] img.page-preview').last()).toBeVisible();
  const id = (await cap(page, 'view', 'activeDocId')) as string;
  await expect.poll(() => cap(page, 'annotate', 'list', id)).not.toBeNull();
  return id;
}

const layersPane = (page: Page) => page.locator('.layers-pane');

async function openLayers(page: Page): Promise<Locator> {
  await panes(page).getByRole('button', { name: 'Layers', exact: true }).click();
  const pane = layersPane(page);
  await expect(pane.getByRole('list', { name: 'Drawing layers' })).toBeVisible();
  return pane;
}

/** The left pane down to `height` px, for a picture of a pane. */
async function paneClip(page: Page, height: number): Promise<Box> {
  const box = (await page.getByTestId('left-pane').boundingBox()) as Box;
  return { ...box, height: Math.min(box.height, height) };
}

export async function drawingLayersShot(page: Page): Promise<void> {
  await start(page);
  await openBytes(page, 'Level 2 services plan.pdf', layerFileBytes(PLAN));
  const pane = await openLayers(page);
  const drawing = pane.getByRole('list', { name: 'Drawing layers' });
  await drawing.getByRole('button', { name: /^Hide Electrical/ }).click();
  await expect(drawing.getByRole('button', { name: /^Show Electrical/ })).toBeVisible();
  await page.waitForTimeout(600);
  await shoot(page, 'drawing-layers-1', {
    clip: await paneClip(page, 560),
    pad: 0,
    callouts: [
      { n: 1, target: pane.getByRole('button', { name: 'Import as Layer…' }), at: 'l', dx: -4 },
      { n: 2, target: drawing, at: 'r', dx: -14 },
      { n: 3, target: pane.getByText('Markup layers', { exact: true }), at: 'r', dx: 24 },
    ],
  });
}

export async function markupLayersShot(page: Page): Promise<void> {
  await start(page);
  await openBytes(page, 'Level 2 review.pdf', layerFileBytes(MARKUPS));
  const pane = await openLayers(page);
  const list = pane.getByRole('list', { name: 'Markup layers' });
  await expect(list.locator('[data-markup-layer]').first()).toBeVisible();
  // The first layer active, the second's options open.
  const names = list.locator('.layer-name-button');
  await names.first().click();
  await expect(list.getByText('active', { exact: true })).toBeVisible();
  // The section at the top of the pane, so the menu opens below the layers.
  await pane.getByRole('button', { name: 'New Layer' }).evaluate((el) => {
    el.scrollIntoView({ block: 'start' });
  });
  await page.waitForTimeout(300);
  // Boxes first: an open menu hides the rest of the window from the accessibility tree.
  const box = (await list.boundingBox()) as Box;
  const newLayer = (await pane.getByRole('button', { name: 'New Layer' }).boundingBox()) as Box;
  const active = (await list.getByText('active', { exact: true }).boundingBox()) as Box;
  const first = (await names.first().textContent())?.trim() ?? '';
  await list.getByRole('button', { name: `Options for ${first}`, exact: true }).click();
  const menu = page.getByRole('menu');
  await expect(menu).toBeVisible();
  await shoot(page, 'markup-layers-1', {
    clip: [{ ...box, y: newLayer.y - 8, height: box.y + box.height - newLayer.y + 8 }, menu],
    pad: 8,
    mouseAway: false,
    callouts: [
      { n: 1, target: active, at: 'b', dx: 0, dy: 14 },
      { n: 2, target: menu, at: 'r', dx: -6 },
    ],
  });
}

async function importDialog(page: Page): Promise<Locator> {
  await page.setViewportSize({ width: 1366, height: 1180 });
  await start(page);
  await openBytes(page, 'Pump house sheets.pdf', pageBytes(SET));
  await ribbonTab(page, 'Organize').click();
  await toolbar(page, 'Organize').getByRole('button', { name: 'Import as Layer' }).click();
  const d = dialog(page, 'Import as Layer');
  await expect(d).toBeVisible();
  await d.getByTestId('import-file').setInputFiles({
    name: 'Letterhead.pdf',
    mimeType: 'application/pdf',
    buffer: Buffer.from(pageBytes(LETTERHEAD)),
  });
  await expect(d.getByRole('img', { name: /Source page 1/ })).toBeVisible();
  await d.getByRole('radio', { name: 'Pages:' }).check();
  await d.getByLabel('Page range').fill('2-3');
  await d.getByRole('radio', { name: 'Behind the page' }).check();
  await d.getByLabel('Opacity (%)').fill('40');
  await expect(d.getByText('Goes on 2 pages.')).toBeVisible();
  return d;
}

export async function importLayerDialogShot(page: Page): Promise<void> {
  const d = await importDialog(page);
  await page.waitForTimeout(400);
  await shoot(page, 'import-layer-1', {
    clip: d,
    pad: 8,
    callouts: [
      { n: 1, target: d.getByTestId('import-source'), at: 'l', dx: -16 },
      { n: 2, target: d.getByRole('radio', { name: 'Pages:' }), at: 'l', dx: -16 },
      { n: 3, target: d.getByLabel('Layer name'), at: 'l', dx: -16 },
      { n: 4, target: d.getByLabel('Opacity (%)'), at: 'l', dx: -16 },
      { n: 5, target: d.getByRole('img', { name: /Source page 1/ }), at: 'tr' },
    ],
  });
}

export async function importLayerPlaceShot(page: Page): Promise<void> {
  const d = await importDialog(page);
  await d.getByRole('button', { name: 'Place on Page' }).click();
  const bar = page.getByRole('region', { name: 'Place the imported page' });
  await expect(bar).toBeVisible();
  const layer = page.locator('[data-page="1"] [data-testid="import-place-layer"]');
  await expect(layer).toBeVisible();
  const box = (await layer.boundingBox()) as Box;
  await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.45);
  await page.mouse.down();
  await page.mouse.up();
  await expect(layer).not.toHaveAttribute('data-following', 'true');
  await bar.getByLabel('Centre X (mm)').fill('210');
  await bar.getByLabel('Centre Y (mm)').fill('148');
  await bar.getByLabel('Centre Y (mm)').press('Tab');
  await page.waitForTimeout(800);
  const sheet = (await page.locator('[data-page="1"] .page-content').boundingBox()) as Box;
  const barBox = (await bar.boundingBox()) as Box;
  const placed = (await page
    .locator('[data-page="1"] [data-testid="import-place-layer"] button')
    .first()
    .boundingBox()) as Box;
  const top = barBox.y;
  await shoot(page, 'import-layer-2', {
    clip: {
      x: sheet.x,
      y: top,
      width: sheet.width,
      height: Math.min(560, sheet.y + sheet.height - top),
    },
    pad: 8,
    callouts: [
      { n: 1, target: barBox, at: 'l', dx: 4 },
      { n: 2, target: placed, at: 'tr', dx: -16, dy: 16 },
    ],
  });
}

export async function linksShot(page: Page): Promise<void> {
  await start(page);
  await openBytes(page, 'Level 2 links.pdf', layerFileBytes(LINKS));
  await panes(page).getByRole('button', { name: 'Links', exact: true }).click();
  const pane = page.getByTestId('links-pane');
  await expect(pane).toBeVisible();
  await pane.getByText('All pages', { exact: true }).click();
  await pane.getByRole('button', { name: 'Check Links' }).click();
  await expect(page.getByTestId('links-check')).toContainText('go nowhere');
  await page.waitForTimeout(400);
  await shoot(page, 'links-1', {
    clip: await paneClip(page, 600),
    pad: 0,
    callouts: [
      { n: 1, target: pane.getByRole('button', { name: 'Check Links' }), at: 'tr' },
      { n: 2, target: pane.getByText('All pages', { exact: true }), at: 'r', dx: 6 },
      { n: 3, target: page.getByTestId('links-row').first(), at: 'r', dx: -14 },
    ],
  });
}

export async function combineShot(page: Page): Promise<void> {
  await start(page);
  await openBytes(page, 'Level 2 review.pdf', layerFileBytes(MARKUPS));
  await openBytes(page, 'Pump house sheets.pdf', pageBytes(SET));
  await openBytes(page, 'Level 2 services plan.pdf', layerFileBytes(PLAN));
  await ribbonTab(page, 'Organize').click();
  await toolbar(page, 'Organize').getByRole('button', { name: 'Combine Files' }).click();
  const d = dialog(page, 'Combine Files');
  await expect(d).toBeVisible();
  for (const name of ['Pump house sheets.pdf', 'Level 2 review.pdf']) {
    await d.getByRole('button', { name: 'Add Open Document' }).click();
    await page.getByRole('menuitem', { name }).click();
  }
  await d.getByLabel('Pages of Pump house sheets.pdf').fill('1-4');
  await expect(d.locator('.combine-name')).toHaveCount(3);
  await expect(
    d.locator('.combine-thumb canvas:not(.combine-thumb--loading)').first(),
  ).toBeVisible();
  await page.waitForTimeout(1500);
  await shoot(page, 'combine-files-1', {
    clip: d,
    pad: 8,
    callouts: [
      { n: 1, target: d.getByRole('button', { name: 'Add Files…' }), at: 'tr' },
      { n: 2, target: d.locator('.combine-name').first(), at: 'l', dx: -14 },
      { n: 3, target: d.getByRole('checkbox', { name: /^Bookmarks/u }), at: 'l', dx: -16 },
    ],
  });
}

export async function sheetNamesShot(page: Page): Promise<void> {
  await start(page);
  await openBytes(page, 'Pump house sheets.pdf', pageBytes(SET));
  await ribbonTab(page, 'Organize').click();
  await toolbar(page, 'Organize').getByRole('button', { name: 'Sheet Names' }).click();
  const d = dialog(page, 'Sheet Names');
  await expect(d).toBeVisible();
  await expect(d.getByTestId('sheet-row')).toHaveCount(6);
  await d.getByTestId('sheet-range-prefix').fill('P-');
  await d.getByTestId('sheet-range-start').fill('101');
  await d.getByRole('button', { name: 'Fill Numbers' }).click();
  await expect(d.getByLabel('Sheet number of page 6')).toHaveValue('P-106');
  const titles = [
    'Ground floor piping plan',
    'First floor piping plan',
    'Pump room layout',
    'Sections A-A and B-B',
    'Valve schedule',
    'Details',
  ];
  for (const [i, title] of titles.entries())
    await d.getByLabel(`Title of page ${String(i + 1)}`).fill(title);
  await page.waitForTimeout(300);
  await shoot(page, 'sheet-names-1', {
    clip: d,
    pad: 8,
    callouts: [
      { n: 1, target: d.getByTestId('sheet-range-prefix'), at: 'l', dx: -16 },
      { n: 2, target: d.getByRole('button', { name: 'Read from Title Block…' }), at: 'tr' },
      { n: 3, target: d.getByTestId('sheet-row').first(), at: 'l', dx: -16 },
    ],
  });
}

export async function pageMarksShot(page: Page): Promise<void> {
  await start(page);
  await openBytes(page, 'Pump house sheets.pdf', pageBytes(NAMED));
  await ribbonTab(page, 'Organize').click();
  await toolbar(page, 'Organize').getByRole('button', { name: 'Page Marks options' }).click();
  await page.getByRole('menuitem', { name: 'Page Numbers' }).click();
  const d = dialog(page, 'Page Marks');
  await expect(d.getByTestId('marks-preview')).toBeVisible();
  await d.getByLabel('Text', { exact: true }).fill('{sheet} · Page {page} of {total}');
  await d.getByTestId('marks-position').selectOption('bottom-right');
  await expect(d.getByTestId('marks-preview')).toContainText('Page 1 of 6');
  await page.waitForTimeout(600);
  await shoot(page, 'page-marks-1', {
    clip: d,
    pad: 8,
    callouts: [
      { n: 1, target: d.getByRole('radio', { name: 'Header & footer' }), at: 'l', dx: -16 },
      { n: 2, target: d.getByRole('button', { name: 'Insert Field' }), at: 'tr' },
      { n: 3, target: d.getByTestId('marks-position'), at: 'l', dx: -16 },
      { n: 4, target: d.getByText('Look', { exact: true }), at: 'r', dx: 10 },
      { n: 5, target: d.getByTestId('marks-preview'), at: 'tr' },
    ],
  });
}

export async function templatesShot(page: Page): Promise<void> {
  await start(page);
  await page.getByTestId('file-tab').click();
  const list = page.getByTestId('backstage').getByRole('region', { name: 'Templates' });
  await list.getByRole('button', { name: 'Sketch sheet' }).click();
  const d = dialog(page, 'New PDF');
  await expect(d).toBeVisible();
  await d
    .getByRole('group', { name: 'Title block' })
    .getByRole('radio', { name: 'Across the bottom' })
    .check();
  await d.getByLabel('Page size').selectOption('a3');
  await d.getByRole('radio', { name: 'Landscape' }).check();
  await page.waitForTimeout(600);
  await shoot(page, 'templates-1', {
    clip: d,
    pad: 8,
    callouts: [
      { n: 1, target: d.getByRole('group', { name: 'Template' }), at: 'tr', dx: -6 },
      { n: 2, target: d.getByRole('group', { name: 'Title block' }), at: 'l', dx: -16 },
      { n: 3, target: d.getByLabel('Page size'), at: 'l', dx: -16 },
    ],
  });
}

export async function mouseShot(page: Page): Promise<void> {
  await start(page);
  await page.getByTestId('file-tab').click();
  const backstage = page.getByTestId('backstage');
  await backstage.getByRole('button', { name: 'Settings', exact: true }).click();
  const section = backstage.getByTestId('mouse-section');
  await expect(section).toBeVisible();
  await section.scrollIntoViewIfNeeded();
  await page.waitForTimeout(300);
  await shoot(page, 'mouse-and-tools-1', { clip: section, pad: 8 });
}
