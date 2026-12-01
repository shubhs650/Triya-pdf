import AxeBuilder from '@axe-core/playwright';
import { mkdirSync, readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { simplePdf } from './fixtures/generate.ts';
import { cap, darkTheme, drop } from './support/app.ts';
import { expect, showCadTip, test } from './support/fixtures.ts';

// M15-08 (D-85, ADR-036, plan M15 §8): the Document and CAD mouse presets with
// their separate settings, Space and middle-drag pan in both, the mouse's back and
// forward buttons, the one-time CAD tip on a drawing-size page (also in Tell Me),
// Previous Tool (W and the page menu), Return to Select after each markup, and
// markups outside the page (the Comments pane's flag and Bring Off-Page Markups
// Back in one undo step); axe light and dark; screenshots.
// D-92 (2026-12-01): Document's middle button holds to scroll (autoscroll) and a
// double-click fits the page.

interface View {
  page: number;
  zoom: number | string;
  scale: number;
}
interface Obj {
  id: string;
  type: number;
  pageIndex: number;
  rect: { origin: { x: number; y: number }; size: { width: number; height: number } };
}

const SHOTS = '/mnt/project-files/M15-08';
const AUTO_SHOTS = '/mnt/project-files/mouse-autoscroll';
const OFFPAGE = 'Synthetic PDF Corpus/layers/04_offpage_markups_and_links.pdf';
const MOUSE_KEY = 'pdftools.mouse';

test.use({ deviceScaleFactor: 2 });

const backstage = (page: Page) => page.getByTestId('backstage');
const viewport = (page: Page) => page.getByTestId('document-view');
const tip = (page: Page) => page.getByTestId('cad-tip');
const menu = (page: Page) => page.getByRole('menu');

async function shot(page: Page, name: string, dir = SHOTS) {
  await page.waitForTimeout(400);
  try {
    mkdirSync(dir, { recursive: true });
    await page.screenshot({ path: `${dir}/${name}.png` });
  } catch {
    await page.screenshot({ path: `test-results/${dir.split('/').pop() ?? ''}/${name}.png` });
  }
}

async function viewState(page: Page): Promise<View> {
  const view = await page.evaluate(() => {
    const t = (
      window as unknown as {
        __pdftoolsTest: {
          capabilities: {
            stores: {
              documents: {
                getState(): { activeId: string | null; docs: Record<string, { view: View }> };
              };
            };
          };
        };
      }
    ).__pdftoolsTest.capabilities.stores.documents.getState();
    return t.activeId ? (t.docs[t.activeId]?.view ?? null) : null;
  });
  if (!view) throw new Error('no active document');
  return view;
}

const appState = (page: Page) =>
  page.evaluate(() => {
    const s = (
      window as unknown as {
        __pdftoolsTest: {
          capabilities: {
            stores: { app: { getState(): { tool: string; previousTool: string | null } } };
          };
        };
      }
    ).__pdftoolsTest.capabilities.stores.app.getState();
    return { tool: s.tool, previousTool: s.previousTool };
  });

const scrollTop = (page: Page) => viewport(page).evaluate((el) => el.scrollTop);

async function open(page: Page, name: string, bytes: Buffer) {
  await page.setViewportSize({ width: 1366, height: 860 });
  await page.goto('/');
  await cap(page, 'annotate', 'setProfile', 'Ana de Vries');
  await drop(page, [{ name, b64: bytes.toString('base64') }]);
  await expect(page.locator('[data-page="0"] img.page-preview')).toBeVisible();
  const id = (await cap(page, 'view', 'activeDocId')) as string;
  await expect.poll(() => cap(page, 'annotate', 'list', id)).not.toBeNull();
  return id;
}

async function openSettings(page: Page) {
  await page.getByTestId('file-tab').click();
  await backstage(page).getByRole('button', { name: 'Settings', exact: true }).click();
  const section = backstage(page).getByTestId('mouse-section');
  await expect(section).toBeVisible();
  return section;
}

async function setZoom(page: Page, percent: string) {
  const box = page.getByRole('textbox', { name: 'Zoom', exact: true });
  await box.fill(percent);
  await box.press('Enter');
  await expect(box).toHaveValue(`${percent}%`);
  await cap(page, 'view', 'settle');
}

async function centre(page: Page) {
  const box = await viewport(page).boundingBox();
  if (!box) throw new Error('no viewport');
  return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
}

test('Document is the default: the wheel scrolls and Ctrl+wheel zooms; Space pans; the middle button holds to scroll', async ({
  page,
}) => {
  await open(page, 'plain.pdf', Buffer.from(simplePdf(6)));
  await setZoom(page, '150');
  const c = await centre(page);
  await page.mouse.move(c.x, c.y);
  const before = await viewState(page);
  const top = await scrollTop(page);
  await page.mouse.wheel(0, 300);
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(top + 100);
  expect((await viewState(page)).scale).toBeCloseTo(before.scale, 3);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, -200);
  await page.keyboard.up('Control');
  await expect.poll(async () => (await viewState(page)).scale).toBeGreaterThan(before.scale * 1.2);

  // Space held pans, in a drawing tool too.
  await viewport(page).focus();
  await page.keyboard.press('b'); // Rectangle
  await expect.poll(async () => (await appState(page)).tool).toBe('square');
  const t1 = await scrollTop(page);
  await page.keyboard.down('Space');
  await page.mouse.move(c.x, c.y);
  await page.mouse.down();
  await page.mouse.move(c.x, c.y - 150, { steps: 6 });
  await page.mouse.up();
  await page.keyboard.up('Space');
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(t1 + 100);
  expect((await appState(page)).tool).toBe('square');

  // The middle button held and moved down scrolls down until it is let go (D-92),
  // with the press point marked; a measurement or markup in progress is untouched.
  const t2 = await scrollTop(page);
  await page.mouse.move(c.x, c.y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(c.x + 10, c.y + 90, { steps: 6 });
  await expect(page.getByTestId('autoscroll-marker')).toBeVisible();
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(t2 + 200);
  await shot(page, '02-scrolling-down-light', AUTO_SHOTS);
  await page.mouse.up({ button: 'middle' });
  await expect(page.getByTestId('autoscroll-marker')).toHaveCount(0);
  const stopped = await scrollTop(page);
  await page.waitForTimeout(300);
  expect(await scrollTop(page)).toBe(stopped);
  expect((await appState(page)).tool).toBe('square');

  // A double-click of the wheel fits the page.
  await page.mouse.click(c.x, c.y, { button: 'middle', clickCount: 1 });
  await page.mouse.click(c.x, c.y, { button: 'middle', clickCount: 2 });
  await expect.poll(async () => (await viewState(page)).zoom).toBe('fitPage');
  // On Linux a middle click pastes the selection: not here.
  await expect(page.getByText('Nothing to paste', { exact: false })).toHaveCount(0);

  // Settings: the third Middle button choice is Document's.
  const section = await openSettings(page);
  await expect(
    section
      .getByRole('group', { name: 'Middle button' })
      .getByRole('radio', { name: 'Drag to scroll, double-click to fit the page' }),
  ).toBeChecked();
  await section.evaluate((el) => {
    el.scrollIntoView({ block: 'start' });
  });
  await shot(page, '01-settings-light', AUTO_SHOTS);
  await page.evaluate(() => {
    document.documentElement.setAttribute('data-theme', 'dark');
  });
  await shot(page, '03-settings-dark', AUTO_SHOTS);
});

test('Settings › Mouse and tools: the CAD preset zooms with the wheel and fits the page on a wheel double-click; Custom; kept on the device', async ({
  page,
}) => {
  await open(page, 'plain.pdf', Buffer.from(simplePdf(6)));
  const section = await openSettings(page);
  const presets = section.getByRole('group', { name: 'Mouse preset' });
  await expect(presets.getByRole('radio', { name: /^Document/ })).toBeChecked();
  await presets.getByRole('radio', { name: /^CAD/ }).check();
  await expect(
    section.getByRole('group', { name: 'Mouse wheel' }).getByRole('radio', { name: /^Zooms/ }),
  ).toBeChecked();
  await expect(
    section
      .getByRole('group', { name: 'Middle button' })
      .getByRole('radio', { name: 'Drag to pan, double-click to fit the page' }),
  ).toBeChecked();
  await section.evaluate((el) => {
    el.scrollIntoView({ block: 'start' });
  });
  await shot(page, '01-settings-mouse-cad-light');
  // Another zoom speed: neither preset, "Custom".
  await section
    .getByRole('group', { name: 'Zoom speed' })
    .getByRole('radio', { name: 'Fast' })
    .check();
  await expect(section.getByTestId('mouse-custom')).toBeVisible();
  await expect(presets.getByRole('radio', { checked: true })).toHaveCount(0);
  await section
    .getByRole('group', { name: 'Zoom speed' })
    .getByRole('radio', { name: 'Normal' })
    .check();
  await expect(presets.getByRole('radio', { name: /^CAD/ })).toBeChecked();
  await page.keyboard.press('Escape');
  await expect(backstage(page)).toBeHidden();

  // The wheel zooms at the pointer: the point under it stays put.
  await setZoom(page, '150');
  const c = await centre(page);
  await page.mouse.move(c.x, c.y);
  const docPoint = () =>
    page.evaluate(({ x, y }) => {
      const el = document.querySelector('[data-page="0"]');
      const r = el?.getBoundingClientRect();
      if (!r) return null;
      const s = r.width / 595;
      return { x: (x - r.left) / s, y: (y - r.top) / s };
    }, c);
  const before = await docPoint();
  const scale = (await viewState(page)).scale;
  await page.mouse.wheel(0, -200);
  await expect.poll(async () => (await viewState(page)).scale).toBeGreaterThan(scale * 1.2);
  await cap(page, 'view', 'settle');
  const after = await docPoint();
  expect(Math.abs((after?.x ?? 0) - (before?.x ?? 0))).toBeLessThan(3);
  expect(Math.abs((after?.y ?? 0) - (before?.y ?? 0))).toBeLessThan(3);

  // Shift+wheel scrolls (the zoom stays).
  const zoomed = (await viewState(page)).scale;
  const top = await scrollTop(page);
  await page.keyboard.down('Shift');
  await page.mouse.wheel(0, 300);
  await page.keyboard.up('Shift');
  await page.waitForTimeout(300);
  expect((await viewState(page)).scale).toBeCloseTo(zoomed, 3);
  expect(top).toBeGreaterThanOrEqual(0);

  // A middle drag pans (dragging up moves the pages up).
  const t3 = await scrollTop(page);
  await page.mouse.move(c.x, c.y);
  await page.mouse.down({ button: 'middle' });
  await page.mouse.move(c.x, c.y - 120, { steps: 6 });
  await page.mouse.up({ button: 'middle' });
  await expect.poll(() => scrollTop(page)).toBeGreaterThan(t3 + 80);

  // A double-click of the wheel fits the page.
  await page.mouse.click(c.x, c.y, { button: 'middle', clickCount: 1 });
  await page.mouse.click(c.x, c.y, { button: 'middle', clickCount: 2 });
  await expect.poll(async () => (await viewState(page)).zoom).toBe('fitPage');

  // Kept on this device.
  const stored = await page.evaluate((k) => localStorage.getItem(k), MOUSE_KEY);
  expect(JSON.parse(stored ?? '{}')).toMatchObject({
    wheel: 'zoom',
    middle: 'panFit',
    zoomSpeed: 'normal',
    cadTipSeen: true,
  });
});

test('the status bar and Home › Tools switch between Document and CAD; kept after a restart (ADR-038)', async ({
  page,
}) => {
  await open(page, 'plain.pdf', Buffer.from(simplePdf(2)));
  const bar = page.getByRole('contentinfo', { name: 'Status bar' });
  const status = bar.getByRole('button', { name: /^Mouse:/ });
  const home = page
    .getByRole('toolbar', { name: 'Home commands' })
    .getByRole('button', { name: 'Use the CAD Mouse' });
  // A fresh start: Document.
  await expect(status).toHaveAccessibleName('Mouse: Document');
  await expect(status).toHaveText('Document');
  await expect(home).toHaveAttribute('aria-pressed', 'false');
  await status.click();
  await expect(status).toHaveAccessibleName('Mouse: CAD');
  await expect(home).toHaveAttribute('aria-pressed', 'true');
  // The wheel now zooms.
  const scale = (await viewState(page)).scale;
  const c = await centre(page);
  await page.mouse.move(c.x, c.y);
  await page.mouse.wheel(0, -200);
  await expect.poll(async () => (await viewState(page)).scale).toBeGreaterThan(scale * 1.2);
  // Remembered on this device (open() starts the app again).
  await open(page, 'plain.pdf', Buffer.from(simplePdf(2)));
  await expect(status).toHaveAccessibleName('Mouse: CAD');
  // Home › Tools switches back, by keyboard.
  await home.focus();
  await page.keyboard.press('Enter');
  await expect(status).toHaveAccessibleName('Mouse: Document');
  await expect(home).toHaveAttribute('aria-pressed', 'false');
});

test('the mouse back and forward buttons are Previous View and Next View', async ({ page }) => {
  await open(page, 'plain.pdf', Buffer.from(simplePdf(6)));
  const pageBox = page.getByRole('textbox', { name: 'Page number' });
  await pageBox.fill('5');
  await pageBox.press('Enter');
  await expect.poll(async () => (await viewState(page)).page).toBe(4);
  const side = (button: number) =>
    viewport(page).evaluate((el, b) => {
      const down = new MouseEvent('mousedown', { button: b, bubbles: true, cancelable: true });
      const up = new MouseEvent('mouseup', { button: b, bubbles: true, cancelable: true });
      el.dispatchEvent(down);
      el.dispatchEvent(up);
      return up.defaultPrevented;
    }, button);
  // Back: the browser's own history move is stopped; the view goes back.
  expect(await side(3)).toBe(true);
  await expect.poll(async () => (await viewState(page)).page).toBe(0);
  expect(await side(4)).toBe(true);
  await expect.poll(async () => (await viewState(page)).page).toBe(4);
  expect(page.url()).not.toContain('about:blank');
});

test('the CAD tip shows once on a drawing-size page; No Thanks keeps Document; Tell Me finds the CAD mouse', async ({
  page,
  pdfs,
}) => {
  await showCadTip(page);
  // An A4 page: no tip.
  await open(page, 'plain.pdf', Buffer.from(simplePdf(1)));
  await page.waitForTimeout(800);
  await expect(tip(page)).toHaveCount(0);
  // An A0 sheet: the tip, which does not take the focus from the page.
  await drop(page, [{ name: 'a0.pdf', b64: pdfs.a0(50).toString('base64') }]);
  await expect(tip(page)).toBeVisible();
  await expect(tip(page)).toContainText('Use the CAD mouse?');
  await shot(page, '02-cad-tip-light');
  const axe = await new AxeBuilder({ page }).include('[data-testid="cad-tip"]').analyze();
  expect(axe.violations).toEqual([]);
  await tip(page).getByRole('button', { name: 'No Thanks' }).click();
  await expect(tip(page)).toHaveCount(0);
  const stored = await page.evaluate((k) => localStorage.getItem(k), MOUSE_KEY);
  expect(JSON.parse(stored ?? '{}')).toMatchObject({ wheel: 'scroll', cadTipSeen: true });
  // Never again, after a reload either.
  await page.reload();
  await drop(page, [{ name: 'a0.pdf', b64: pdfs.a0(50).toString('base64') }]);
  await expect(page.locator('[data-page="0"] img.page-preview')).toBeVisible();
  await page.waitForTimeout(800);
  await expect(tip(page)).toHaveCount(0);

  // Tell Me: "cad mouse" finds Use the CAD Mouse in Home › Tools (ADR-038), and runs it.
  await page.keyboard.press('Alt+q');
  const box = page.getByRole('combobox', { name: 'Tell me what you want to do' });
  await box.fill('cad mouse');
  await box.press('Enter');
  const first = page.getByTestId('tell-me').getByRole('option').first();
  await expect(first).toContainText('Use the CAD Mouse');
  await expect(first).toContainText('Home › Tools');
  await box.press('Enter');
  await expect
    .poll(
      async () =>
        JSON.parse(
          (await page.evaluate((k) => localStorage.getItem(k), MOUSE_KEY)) ?? '{}',
        ) as unknown,
    )
    .toMatchObject({ wheel: 'zoom', middle: 'panFit' });
});

test('Use It in the CAD tip switches to the CAD preset', async ({ page, pdfs }) => {
  await showCadTip(page);
  await open(page, 'a0.pdf', pdfs.a0(50));
  await expect(tip(page)).toBeVisible();
  await tip(page).getByRole('button', { name: 'Use It' }).focus();
  await page.keyboard.press('Enter');
  await expect(tip(page)).toHaveCount(0);
  const section = await openSettings(page);
  await expect(
    section.getByRole('group', { name: 'Mouse preset' }).getByRole('radio', { name: /^CAD/ }),
  ).toBeChecked();
});

test('Previous Tool (W and the page menu) and Return to Select after each markup', async ({
  page,
}) => {
  const id = await open(page, 'plain.pdf', Buffer.from(simplePdf(1)));
  await viewport(page).focus();
  await page.keyboard.press('b');
  await expect.poll(async () => (await appState(page)).tool).toBe('square');
  await page.keyboard.press('Escape');
  await expect.poll(async () => (await appState(page)).tool).toBe('select');
  await page.keyboard.press('w');
  await expect.poll(async () => (await appState(page)).tool).toBe('square');
  await page.keyboard.press('l');
  await expect.poll(async () => (await appState(page)).tool).toBe('line');
  // W swaps back and forth between the last two tools.
  await page.keyboard.press('w');
  await expect.poll(async () => (await appState(page)).tool).toBe('square');
  await page.keyboard.press('Escape');

  // The page menu's Previous Tool.
  const c = await centre(page);
  await page.mouse.click(c.x, c.y + 120, { button: 'right' });
  await expect(menu(page)).toHaveAccessibleName('Page');
  await shot(page, '03-page-menu-light');
  await menu(page).getByRole('menuitem', { name: 'Previous Tool' }).click();
  await expect.poll(async () => (await appState(page)).tool).toBe('square');
  await page.keyboard.press('Escape');

  // Return to Select after each markup: one rectangle, then Select.
  const section = await openSettings(page);
  await section.getByRole('checkbox', { name: 'Return to Select after each markup' }).check();
  await page.keyboard.press('Escape');
  await viewport(page).focus();
  await page.keyboard.press('b');
  const box = await page.locator('[data-page="0"] .page-content').boundingBox();
  if (!box) throw new Error('page not laid out');
  const drag = async (x: number, y: number) => {
    await page.mouse.move(box.x + x, box.y + y);
    await page.mouse.down();
    await page.mouse.move(box.x + x + 80, box.y + y + 50, { steps: 5 });
    await page.mouse.up();
  };
  await drag(60, 200);
  await expect.poll(async () => (await appState(page)).tool).toBe('select');
  await expect
    .poll(async () => ((await cap(page, 'annotate', 'objects', id)) as Obj[]).length)
    .toBe(1);
  // W picks the rectangle up again for the next one.
  await viewport(page).focus();
  await page.keyboard.press('w');
  await expect.poll(async () => (await appState(page)).tool).toBe('square');
  await drag(60, 320);
  await expect.poll(async () => (await appState(page)).tool).toBe('select');
  // Undo and Redo never turn a tool off.
  await viewport(page).focus();
  await page.keyboard.press('w');
  await expect.poll(async () => (await appState(page)).tool).toBe('square');
  await page.keyboard.press('Control+z');
  await expect
    .poll(async () => ((await cap(page, 'annotate', 'objects', id)) as Obj[]).length)
    .toBe(1);
  await page.keyboard.press('Control+y');
  await expect
    .poll(async () => ((await cap(page, 'annotate', 'objects', id)) as Obj[]).length)
    .toBe(2);
  await page.waitForTimeout(300);
  expect((await appState(page)).tool).toBe('square');
  await page.keyboard.press('Escape');

  // A text box: made, edited, then Select.
  await viewport(page).focus();
  await page.keyboard.press('t');
  await page.mouse.click(box.x + 300, box.y + 450);
  const editor = page.locator('[data-text-comment] [contenteditable="true"]');
  await expect(editor).toBeFocused();
  await page.keyboard.type('Checked');
  await expect(editor).toHaveText('Checked');
  // Still the text tool while the new text box is edited; Select once its editing ends.
  expect((await appState(page)).tool).toBe('freeText');
  // A click elsewhere ends the editing (it makes no second text box).
  await page.mouse.click(box.x + 40, box.y + 700);
  await expect.poll(async () => (await appState(page)).tool).toBe('select');
  expect((await cap(page, 'annotate', 'objects', id)) as Obj[]).toHaveLength(3);
  await expect
    .poll(async () =>
      ((await cap(page, 'annotate', 'objects', id)) as (Obj & { contents?: string })[]).some(
        (o) => o.contents === 'Checked',
      ),
    )
    .toBe(true);
});

test('off-page markups: the Comments pane says how many; Bring Off-Page Markups Back moves them in one undo step', async ({
  page,
}) => {
  test.setTimeout(120_000);
  const id = await open(page, 'offpage.pdf', readFileSync(OFFPAGE));
  await page
    .getByRole('complementary', { name: 'Navigation panes' })
    .getByRole('button', { name: 'Comments' })
    .click();
  const flag = page.getByTestId('offpage-flag');
  await expect(flag).toContainText('3 outside the page');
  await shot(page, '04-comments-offpage-light');

  const before = (await cap(page, 'annotate', 'objects', id)) as Obj[];

  // The page menu (on sheet 1): Bring Off-Page Markups Back.
  const c = await centre(page);
  await page.mouse.click(c.x, c.y, { button: 'right' });
  await menu(page).getByRole('menuitem', { name: 'Bring Off-Page Markups Back' }).click();
  await expect(flag).toHaveCount(0);
  const after = (await cap(page, 'annotate', 'objects', id)) as Obj[];
  const moved = after.filter((a) => {
    const b = before.find((x) => x.id === a.id);
    return b && (b.rect.origin.x !== a.rect.origin.x || b.rect.origin.y !== a.rect.origin.y);
  });
  expect(moved.length).toBe(3);
  // The cloud across the edge stays where it was.
  const cloudBefore = before.find((o) => o.id.includes('offpage-cloud'));
  const cloudAfter = after.find((o) => o.id.includes('offpage-cloud'));
  if (cloudBefore && cloudAfter) expect(cloudAfter.rect).toEqual(cloudBefore.rect);
  await shot(page, '05-brought-back-light');

  // One undo step puts all three back outside.
  await page.keyboard.press('Control+z');
  await expect(flag).toContainText('3 outside the page');
  // The pane's own Bring Back does the same.
  await flag.getByRole('button', { name: 'Bring Back' }).click();
  await expect(flag).toHaveCount(0);
});

for (const dark of [false, true])
  test(`Settings › Mouse and tools and the off-page flag pass axe (${dark ? 'dark' : 'light'}) @a11y`, async ({
    page,
  }) => {
    if (dark) await darkTheme(page);
    await open(page, 'offpage.pdf', readFileSync(OFFPAGE));
    await page
      .getByRole('complementary', { name: 'Navigation panes' })
      .getByRole('button', { name: 'Comments' })
      .click();
    await expect(page.getByTestId('offpage-flag')).toBeVisible();
    const flag = await new AxeBuilder({ page }).include('[data-testid="offpage-flag"]').analyze();
    expect(flag.violations).toEqual([]);
    if (dark) await shot(page, '06-comments-offpage-dark');
    const section = await openSettings(page);
    const settings = await new AxeBuilder({ page })
      .include('[data-testid="mouse-section"]')
      .analyze();
    expect(settings.violations).toEqual([]);
    if (dark) {
      await section.evaluate((el) => {
        el.scrollIntoView({ block: 'start' });
      });
      await shot(page, '07-settings-mouse-dark');
    }
    // Keyboard: the preset radios move with the arrows.
    await section.getByRole('radio', { name: /^Document/ }).focus();
    await page.keyboard.press('ArrowDown');
    await expect(section.getByRole('radio', { name: /^CAD/ })).toBeChecked();
  });
