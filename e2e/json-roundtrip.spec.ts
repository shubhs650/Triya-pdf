import { readFileSync } from 'node:fs';
import type { Page } from '@playwright/test';
import { hasQpdf } from './fixtures/encrypted.ts';
import { simplePdf } from './fixtures/generate.ts';
import {
  annotationsOf,
  diffAnnot,
  hasPdftoppm,
  layerName,
  markupLayersOf,
  pageDataOf,
  pixelDiff,
  renderPages,
  stripAnnotations,
  stripMarkupsAndData,
} from './support/annotDiff.ts';
import { cap, drop } from './support/app.ts';
import { expect, test } from './support/fixtures.ts';
import { stubSavePicker } from './support/savePicker.ts';

// M8-01 (ADR-025), M15-15 (ADR-036 Amendment 3): the JSON comment round trip is
// lossless. Every comment of our interop files (made in the app, saved with
// Ctrl+S), of the layer corpus and of a file of properties set in the app is
// exported as JSON v3 with the Export dialog, imported with the Import dialog
// into the same file without its comments, saved with Ctrl+S, and compared
// with the original: every annotation by /NM, key by key, streams
// (appearances, pictures, attached files) by their data (a markup on a layer:
// its layer by name, as the app writes layers its own way); and pixel by pixel
// when pdftoppm is there. Every measuring tool's file also loses its
// Triya data, scales and layers first: JSON v3 brings them all back.

const FIXTURES = [
  'm3-interop/types__ctrl-s.pdf', // every M3 tool, the stamp included
  'm3-interop/replies-states__ctrl-s.pdf',
  'm3-interop/measure-page__ctrl-s.pdf', // measurements with their labels
  'm6-interop/comments-m6__ctrl-s.pdf', // Attach File, callout, rotation, styles
  'm7-interop/default-styles__ctrl-s.pdf',
  'm7-interop/paste-image__ctrl-s.pdf',
  'm7-interop/sticky-note-popups__ctrl-s.pdf',
  'm7-interop/text-colors__ctrl-s.pdf',
  'm7-interop/text-comments__ctrl-s.pdf',
];

/** The layer corpus (M15-01): markups already on markup layers, nested, locked and hidden. */
const LAYERED = 'Synthetic PDF Corpus/layers/03_markups_on_layers.pdf';

const b64 = (b: Uint8Array) => Buffer.from(b).toString('base64');

async function open(page: Page, bytes: Uint8Array, name: string): Promise<string> {
  await drop(page, [{ name, b64: b64(bytes) }]);
  // The new tab first: with a document already open, its page preview is visible at once
  // and the active id could still be the earlier document's (the import then went to
  // target.pdf while the save read source.pdf: "nothing to save").
  await expect
    .poll(async () => {
      const s = (await cap(page, 'open', 'state')) as {
        active: string | null;
        activeId: string | null;
        engineActive: string | null;
      };
      return s.active === name && s.engineActive === s.activeId;
    })
    .toBe(true);
  await expect(page.locator('[data-page="0"] img.page-preview').first()).toBeVisible();
  const id = (await cap(page, 'view', 'activeDocId')) as string;
  await expect.poll(() => cap(page, 'annotate', 'list', id)).not.toBeNull();
  return id;
}

/** The next showOpenFilePicker call returns this file. */
async function stubPicker(page: Page, name: string, bytes: Uint8Array, type: string) {
  await page.evaluate(
    ([n, data, mime]) => {
      const w = window as unknown as { showOpenFilePicker: () => Promise<unknown[]> };
      w.showOpenFilePicker = () => {
        const bin = atob(data);
        const file = new File([Uint8Array.from(bin, (c) => c.charCodeAt(0))], n, { type: mime });
        return Promise.resolve([{ kind: 'file', name: n, getFile: () => Promise.resolve(file) }]);
      };
    },
    [name, b64(bytes), type] as const,
  );
}

const bar = (page: Page) => page.getByRole('toolbar', { name: 'Comment commands' });

const synced = async (page: Page, id: string, count?: number) =>
  expect
    .poll(async () => {
      const all = ((await cap(page, 'annotate', 'list', id)) as { commit?: string }[] | null) ?? [];
      return (
        all.length > 0 &&
        (count === undefined || all.length === count) &&
        all.every((a) => a.commit === 'synced')
      );
    })
    .toBe(true);

async function saveBytes(page: Page, id: string, base: Uint8Array): Promise<Buffer> {
  const s = (await cap(page, 'save', 'verifiedSave', id)) as { mode: string; tail: string };
  expect(s.mode).toBe('narrow');
  return Buffer.concat([Buffer.from(base), Buffer.from(s.tail, 'base64')]);
}

/** Comment → Export Comments → JSON, as the user does it; the file's bytes. */
async function exportJson(page: Page): Promise<Buffer> {
  await stubSavePicker(page);
  await page.getByRole('tab', { name: 'Comment' }).click();
  await bar(page).getByRole('button', { name: 'Export Comments (CSV / XLSX / JSON)' }).click();
  const exp = page.getByRole('dialog', { name: 'Export Annotations' });
  await exp.getByLabel('JSON (.json) — can be imported again').check();
  await exp.getByRole('button', { name: 'Export' }).click();
  await expect(exp).toBeHidden();
  const f = (await cap(page, 'annotate', 'lastAnnotationExport')) as { b64: string } | null;
  if (!f) throw new Error('no export');
  return Buffer.from(f.b64, 'base64');
}

/** Comment → Import Comments with a JSON file; the dialog's preview text. */
async function importJson(page: Page, json: Uint8Array): Promise<string> {
  await stubPicker(page, 'source (annotations).json', json, 'application/json');
  await page.getByRole('tab', { name: 'Comment' }).click();
  await bar(page).getByRole('button', { name: 'Import Comments' }).click();
  const dialog = page.getByRole('dialog', { name: 'Import Comments' });
  await dialog.getByRole('button', { name: 'Choose PDF or JSON…' }).click();
  const status = dialog.getByRole('status');
  await expect(status).toContainText(/will be imported|Nothing to import/u);
  const text = (await status.textContent()) ?? '';
  await dialog.getByRole('button', { name: 'Import', exact: true }).click();
  await expect(dialog).toBeHidden();
  // Said once everything is in: the markups, then their layers, authors and scales (v3).
  await expect(page.getByText(/comments? imported\./u)).toBeAttached();
  return text;
}

/** A value as a short line (a failure names what differs). */
const short = (v: unknown): string =>
  ((JSON.stringify(v) as string | undefined) ?? 'undefined').slice(0, 160);

/** Exports `original`'s comments, imports them into it without comments, saves; the differences. */
async function roundTrip(
  page: Page,
  original: Uint8Array,
  strip: (b: Uint8Array) => Buffer = stripAnnotations,
  between?: (source: string, target: string) => Promise<void>,
) {
  const source = await open(page, original, 'source.pdf');
  const json = await exportJson(page);
  const stripped = strip(original);
  const id = await open(page, stripped, 'target.pdf');
  const preview = await importJson(page, json);
  expect(preview).not.toContain('Skipped');
  await synced(page, id);
  await between?.(source, id);
  await cap(page, 'layers', 'markup', id); // every layer change staged
  const saved = await saveBytes(page, id, stripped);

  const before = annotationsOf(original);
  const after = annotationsOf(saved);
  const lost: string[] = [];
  for (const a of before.values()) {
    const b = after.get(a.nm);
    const d = diffAnnot(a, b);
    // A markup on a layer: the app writes the layer its own way (its appearance
    // wrapped for PDFium, a nested layer as an /OCMD), so the layer's name is
    // compared, and the drawing by pixels below.
    const onLayer = b !== undefined && a.dict['/OC'] !== undefined;
    if (onLayer && layerName(a) !== layerName(b))
      lost.push(`${a.subtype} ${a.nm} layer ${short(layerName(a))} => ${short(layerName(b))}`);
    if (d === 'missing') lost.push(`${a.subtype} ${a.nm}: missing`);
    else
      for (const x of d.filter((k) => !onLayer || (k.key !== '/OC' && k.key !== '/AP')))
        lost.push(`${a.subtype} ${a.nm} ${x.key} ${short(x.before)} => ${short(x.after)}`);
  }
  const pixels: number[] = [];
  if (hasPdftoppm()) {
    const pb = renderPages(saved);
    renderPages(original).forEach((p, i) => pixels.push(pixelDiff(p, pb[i] ?? Buffer.alloc(0))));
  }
  return { json, before, after, lost, pixels, saved, id };
}

for (const fixture of [...FIXTURES, LAYERED]) {
  test(`JSON round trip keeps every comment exactly: ${fixture}`, async ({ page }) => {
    test.skip(!hasQpdf(), 'needs qpdf');
    await page.goto('/');
    const path = fixture === LAYERED ? fixture : `e2e/fixtures/self-made/${fixture}`;
    const r = await roundTrip(page, readFileSync(path));
    expect(r.after.size).toBe(r.before.size);
    expect(r.lost).toEqual([]);
    // A markup on a layer gets its appearance drawn again (wrapped for PDFium): a pixel may move.
    for (const p of r.pixels) expect(p).toBeLessThanOrEqual(fixture === LAYERED ? 1e-5 : 0);
  });
}

test('@smoke JSON round trip keeps every property set in the app; a v1 file still imports', async ({
  page,
}) => {
  test.skip(!hasQpdf(), 'needs qpdf');
  await page.goto('/');
  await cap(page, 'annotate', 'setProfile', 'Ana de Vries');
  const blank = simplePdf(1);
  const id = await open(page, blank, 'props.pdf');
  const rect = (x: number, y: number, w = 120, h = 60) => ({
    origin: { x, y },
    size: { width: w, height: h },
  });
  const make = (o: Record<string, unknown>) => cap(page, 'annotate', 'create', id, 0, o);
  // Square: dashed, multiply, 50 %, locked and read only, subject, fill.
  await make({
    type: 5,
    rect: rect(40, 40),
    color: '#ffff00',
    strokeColor: '#ff0000',
    strokeWidth: 3,
    strokeStyle: 2,
    strokeDashArray: [6, 3],
    opacity: 0.5,
    blendMode: 1,
    flags: ['print', 'locked', 'readOnly'],
    subject: 'Dashed square',
    contents: 'Locked and multiplied',
  });
  // Circle: cloudy, intensity 2.
  await make({
    type: 6,
    rect: rect(200, 40),
    color: 'transparent',
    strokeColor: '#00aa00',
    strokeWidth: 2,
    strokeStyle: 6,
    cloudyBorderIntensity: 2,
    contents: 'Cloudy',
  });
  // Line: open and closed arrows, dashed.
  await make({
    type: 4,
    rect: rect(40, 140, 200, 40),
    linePoints: { start: { x: 50, y: 150 }, end: { x: 230, y: 170 } },
    lineEndings: { start: 4, end: 5 },
    color: '#0000ff',
    strokeColor: '#0000ff',
    strokeWidth: 2,
    strokeStyle: 2,
    strokeDashArray: [4, 2],
    contents: 'Arrow line',
  });
  // Typewriter, Courier bold, right-aligned.
  await make({
    type: 3,
    intent: 'FreeTextTypeWriter',
    rect: rect(40, 220, 200, 24),
    contents: 'Typewriter text',
    fontFamily: 1,
    fontSize: 14,
    fontColor: '#000000',
    textAlign: 2,
    color: 'transparent',
  });
  // Text box: blue Times bold on a red border, filled, centred, bottom (ADR-024).
  await make({
    type: 3,
    rect: rect(40, 260, 220, 80),
    contents: 'Blue text on a red border',
    fontFamily: 9,
    fontSize: 12,
    fontColor: '#0000ff',
    strokeColor: '#ff0000',
    strokeWidth: 2,
    color: '#ffffcc',
    textAlign: 1,
    verticalAlign: 2,
  });
  // Sticky note, orange, no zoom / no rotate.
  await make({
    type: 1,
    rect: rect(300, 40, 20, 20),
    color: '#ffa500',
    contents: 'A note',
    flags: ['noZoom', 'noRotate'],
  });
  await synced(page, id, 6);
  const original = await saveBytes(page, id, blank);
  await page.goto('/');
  const r = await roundTrip(page, original);
  expect(r.before.size).toBe(6);
  expect(r.after.size).toBe(6);
  expect(r.lost).toEqual([]);
  for (const p of r.pixels) expect(p).toBe(0);

  // The same comments as JSON v1 (no comments PDF): re-created, still imported.
  const v3 = JSON.parse(r.json.toString('utf8')) as Record<string, unknown>;
  expect(v3.version).toBe(3);
  expect(typeof v3.pdf).toBe('string');
  const v3only = new Set(['pdf', 'pdfPages', 'layers', 'scales']);
  const v1 = Object.fromEntries(Object.entries(v3).filter(([k]) => !v3only.has(k)));
  for (const a of v1.annotations as Record<string, unknown>[]) delete a.triya;
  v1.version = 1;
  const target = await open(page, stripAnnotations(original), 'v1.pdf');
  const preview = await importJson(page, Buffer.from(JSON.stringify(v1)));
  expect(preview).toContain('6 comments will be imported');
  await synced(page, target, 6);
});

interface Entry {
  id: string;
  page: number;
  tool: string;
  label: string;
  value: number | null;
  unit: unknown;
  group: string;
  n: number;
}

/** The measurements as the pane reads them; values to 7 significant digits (coordinates move by a rounding step). */
const entries = async (page: Page, id: string) =>
  ((await cap(page, 'annotate', 'measureEntries', id)) as Entry[])
    .map((e) => ({ ...e, value: e.value === null ? null : Number(e.value.toPrecision(7)) }))
    .sort((a, b) => (a.id < b.id ? -1 : 1));

test('JSON v3 round trip: every measuring tool, Triya data, original authors, layers and scales', async ({
  page,
}) => {
  test.skip(!hasQpdf(), 'needs qpdf');
  test.setTimeout(240_000);
  await page.goto('/');
  await cap(page, 'annotate', 'setProfile', 'Ana de Vries');
  // The M14 owner pack: Count groups, Length, Polylength, Perimeter, Area, a Volume with
  // its depth and two cutouts, Angle, Radius (arc and circle), Diameter, the summary table.
  const pack = readFileSync('e2e/fixtures/self-made/m14-interop/measure-owner-pack__ctrl-s.pdf');
  const id = await open(page, pack, 'layered.pdf');
  // A comment by Ana goes on "Markups" (automatic layers); relabelled Bo, it stays Ana's.
  const note = (await cap(page, 'annotate', 'create', id, 0, {
    type: 5,
    rect: { origin: { x: 60, y: 60 }, size: { width: 120, height: 50 } },
    strokeColor: '#ff0000',
    strokeWidth: 2,
    color: 'transparent',
    contents: 'Check the slab depth',
  })) as string;
  await synced(page, id);
  await cap(page, 'annotate', 'update', id, 0, note, { author: 'Bo Lindqvist' });
  const onPage1 = (await entries(page, id)).filter((e) => e.page === 0).map((e) => e.id);
  expect(onPage1.length).toBeGreaterThan(5);
  const layer = (c: Record<string, unknown>) => cap(page, 'layers', 'command', id, c);
  await layer({ kind: 'new', name: 'Site' });
  await layer({ kind: 'new', name: 'Quantities', parent: 'Site' });
  await layer({ kind: 'move', name: 'Quantities', ids: onPage1 });
  await layer({ kind: 'lock', name: 'Quantities' });
  await layer({ kind: 'print', name: 'Markups', usage: 'never' });
  await synced(page, id);
  const original = await saveBytes(page, id, pack);
  const sourceEntries = await entries(page, id);
  await page.goto('/');

  const r = await roundTrip(page, original, stripMarkupsAndData, async (source, target) => {
    // Every measurement is the same measurement again (the pane's totals add these up).
    const want = await entries(page, source);
    expect(want).toEqual(sourceEntries);
    await expect.poll(() => entries(page, target)).toEqual(want);
    // Original authors and layers, then Undo and Redo of the import as one step.
    expect(await cap(page, 'collab', 'author', target, note)).toBe('Ana de Vries');
    const layers = (await cap(page, 'layers', 'markup', target)) as { on: Record<string, string> };
    expect(layers.on[note]).toBe('Markups');
    for (const m of onPage1) expect(layers.on[m]).toBe('Quantities');
    await cap(page, 'annotate', 'undo', target);
    await expect.poll(async () => (await entries(page, target)).length).toBe(0);
    await expect.poll(() => cap(page, 'annotate', 'canRedo', target)).toBe(true);
    await cap(page, 'annotate', 'redo', target);
    await expect.poll(() => entries(page, target)).toEqual(want);
    await synced(page, target);
  });
  expect(r.after.size).toBe(r.before.size);
  expect(r.lost).toEqual([]);
  for (const p of r.pixels) expect(p).toBe(0);

  // Triya data and scales, key by key; the layers as a reader sees them.
  const before = pageDataOf(original);
  const after = pageDataOf(r.saved);
  expect(after.map((p) => [p.items, p.vp])).toEqual(before.map((p) => [p.items, p.vp]));
  // Authors: the file's own come back; every other imported markup records its /T.
  for (const [i, p] of before.entries()) {
    const got = (after[i]?.authors ?? {}) as Record<string, unknown>;
    for (const [nm, name] of Object.entries((p.authors ?? {}) as Record<string, unknown>))
      expect(got[nm], nm).toEqual(name);
  }
  expect(markupLayersOf(r.saved)).toEqual(markupLayersOf(original));

  // A v2 file of the same markups still imports (without what v3 adds).
  const v2 = JSON.parse(r.json.toString('utf8')) as Record<string, unknown>;
  expect(v2.version).toBe(3);
  v2.version = 2;
  delete v2.layers;
  delete v2.scales;
  const target = await open(page, stripMarkupsAndData(original), 'v2.pdf');
  const preview = await importJson(page, Buffer.from(JSON.stringify(v2)));
  expect(preview).toContain('will be imported');
  await synced(page, target);
});
