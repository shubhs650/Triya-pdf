import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { layeredContractPath } from '../fixtures/layer-corpus/index.ts';
import { cap, drop } from '../support/app.ts';
import { expect, test } from '../support/fixtures.ts';

// M15-03 (D-80, ADR-036 Amendment 1, rule 1): switching drawing layers on the
// 500-page layered contract causes no main-thread long task (perf guard): the
// view copy is patched and opened in the Render worker, and every render asks
// for it by the layers' states. Sharp tiles follow each step; the time until
// they do is measured and reported.

const QUIET_MS = 400;
const bar = (page: Page) => page.getByRole('contentinfo', { name: 'Status bar' });
const pageBox = (page: Page) => bar(page).getByRole('textbox', { name: 'Page number' });
const eye = (page: Page, name: string) =>
  page
    .locator('.layers-pane')
    .getByRole('list', { name: 'Drawing layers' })
    .getByRole('button', { name: new RegExp(`^(Show|Hide) ${name}$`) });

test('switching layers on the 500-page contract: no long tasks, sharp tiles', async ({
  page,
  guard,
}) => {
  test.setTimeout(120_000);
  await page.goto('/');
  const bytes = readFileSync(layeredContractPath());
  await drop(page, [{ name: 'contract.pdf', b64: bytes.toString('base64') }]);
  await expect(page.locator('[data-page="0"] img.page-preview')).toBeVisible();
  await page
    .getByRole('complementary', { name: 'Navigation panes' })
    .getByRole('button', { name: 'Layers' })
    .click();
  await expect(eye(page, 'Redlines')).toBeVisible();
  await cap(page, 'view', 'settle', QUIET_MS);
  await guard.startMeasuring();
  const sharpMs: Record<string, number> = {};
  const step = async (name: string, act: () => Promise<void>) => {
    const t0 = await page.evaluate(() => performance.now());
    await act();
    await cap(page, 'view', 'settle', QUIET_MS);
    sharpMs[name] = Math.round((await page.evaluate(() => performance.now())) - t0 - QUIET_MS);
    expect(await cap(page, 'view', 'sharpVisiblePages')).toBeGreaterThan(0);
    expect(await cap(page, 'view', 'blankVisiblePages')).toBe(0);
  };
  await step('hide', async () => {
    await eye(page, 'Redlines').click();
    await expect(eye(page, 'Redlines')).toHaveAttribute('aria-pressed', 'false');
  });
  await step('page 250', async () => {
    await pageBox(page).fill('250');
    await pageBox(page).press('Enter');
    await expect(pageBox(page)).toHaveValue('250');
  });
  await step('hide 2', async () => {
    await eye(page, 'Signature blocks').click();
    await expect(eye(page, 'Signature blocks')).toHaveAttribute('aria-pressed', 'false');
  });
  await step('show', async () => {
    await eye(page, 'Redlines').click();
    await eye(page, 'Signature blocks').click();
    await expect(eye(page, 'Redlines')).toHaveAttribute('aria-pressed', 'true');
  });
  test.info().annotations.push({ type: 'layers-sharp-ms', description: JSON.stringify(sharpMs) });
});
