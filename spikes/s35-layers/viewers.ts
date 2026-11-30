// Spike S35 (M15-01, D-80, D-81): one page as each engine draws it, so the
// spike can ask "is this layer's ink there?" in every viewer it can run here.
//
//   PDFium   the app's engine (and the Chrome/Edge viewer's): FPDF_RenderPageBitmap,
//            with or without FPDF_ANNOT, on screen or with FPDF_PRINTING (the
//            app's print path, src/workers/work/print.ts)
//   pdf.js   4.10.38 (Firefox's viewer), run in Chromium from PDFJS_DIR, with its
//            own layer switches (optional content config) and print intent
//   Poppler  pdftoppm (screen only: it has no print intent)
//
// Each render returns straight RGBA rows. A probe asks whether a pixel holds
// ink (not near white).
/* eslint-disable @typescript-eslint/non-nullable-type-assertion-style -- spike code: test pages known to exist */
import { spawn, spawnSync, type ChildProcess } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Browser, Page } from 'playwright';
import { chromium } from 'playwright';
import { docPtrOf, rawCall } from '../../src/workers/render/pdfium.ts';
import type { Engine } from '../s34-measure-markups/engine.ts';

export interface Raster {
  width: number;
  height: number;
  /** Pixels per point. */
  scale: number;
  rgba: Uint8Array;
}

export const FPDF_ANNOT = 0x01;
export const FPDF_PRINTING = 0x800;

let seq = 0;

/** PDFium: the page as FPDF_RenderPageBitmap draws it with `flags`. */
export async function pdfiumRaster(
  e: Engine,
  bytes: Uint8Array,
  pageIndex: number,
  scale: number,
  flags: number,
  password = '',
): Promise<Raster> {
  const id = `s35-r${String(++seq)}`;
  await e.native
    .openDocumentBuffer({ id, content: bytes.slice().buffer }, { password })
    .toPromise();
  try {
    return pdfiumRasterOpen(e, id, pageIndex, scale, flags);
  } finally {
    await e.native.closeDocument({ id } as never).toPromise();
  }
}

/** PDFium: a page of a document already open in the engine. */
export function pdfiumRasterOpen(
  e: Engine,
  docId: string,
  pageIndex: number,
  scale: number,
  flags: number,
): Raster {
  const page = rawCall(e.mod, 'FPDF_LoadPage', docPtrOf(e.native, docId), pageIndex);
  const w = Math.round(rawCall(e.mod, 'FPDF_GetPageWidthF', page) * scale);
  const h = Math.round(rawCall(e.mod, 'FPDF_GetPageHeightF', page) * scale);
  const bmp = rawCall(e.mod, 'FPDFBitmap_Create', w, h, 0);
  rawCall(e.mod, 'FPDFBitmap_FillRect', bmp, 0, 0, w, h, 0xffffffff);
  // 0x10: RGBA byte order.
  rawCall(e.mod, 'FPDF_RenderPageBitmap', bmp, page, 0, 0, w, h, 0, flags | 0x10);
  const buf = rawCall(e.mod, 'FPDFBitmap_GetBuffer', bmp);
  const stride = rawCall(e.mod, 'FPDFBitmap_GetStride', bmp);
  const heap = (e.mod.pdfium as unknown as { HEAPU8: Uint8Array }).HEAPU8;
  const rgba = new Uint8Array(w * h * 4);
  for (let y = 0; y < h; y++)
    rgba.set(heap.subarray(buf + y * stride, buf + y * stride + w * 4), y * w * 4);
  for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  rawCall(e.mod, 'FPDFBitmap_Destroy', bmp);
  rawCall(e.mod, 'FPDF_ClosePage', page);
  return { width: w, height: h, scale, rgba };
}

// ------------------------------------------------------------------ Poppler

let poppler: boolean | undefined;
export const hasPoppler = (): boolean => (poppler ??= spawnSync('pdftoppm', ['-v']).status === 0);

export function popplerVersion(): string {
  const r = spawnSync('pdftoppm', ['-v'], { encoding: 'utf8' });
  return /version ([\d.]+)/.exec(`${r.stdout}${r.stderr}`)?.[1] ?? '?';
}

/** Poppler: `pdftoppm` at `scale` (points → pixels), annotations shown or hidden. */
export function popplerRaster(
  bytes: Uint8Array,
  pageIndex: number,
  scale: number,
  annots: boolean,
  password = '',
): Raster {
  const dir = mkdtempSync(join(tmpdir(), 's35-pop-'));
  const file = join(dir, 'in.pdf');
  writeFileSync(file, bytes);
  const args = ['-r', String(scale * 72), '-f', String(pageIndex + 1), '-l', String(pageIndex + 1)];
  if (!annots) args.push('-hide-annotations');
  if (password) args.push('-upw', password);
  const r = spawnSync('pdftoppm', [...args, file, join(dir, 'out')]);
  if (r.status !== 0) throw new Error(`pdftoppm failed: ${String(r.stderr)}`);
  const out = readdirSync(dir).find((f) => f.endsWith('.ppm'));
  if (!out) throw new Error('pdftoppm wrote nothing');
  return { ...readPpm(readFileSync(join(dir, out))), scale };
}

function readPpm(b: Buffer): { width: number; height: number; rgba: Uint8Array } {
  let at = 0;
  const token = (): string => {
    while (b[at] === 0x20 || b[at] === 0x0a || b[at] === 0x0d || b[at] === 0x09) at++;
    const s = at;
    while (b[at] !== 0x20 && b[at] !== 0x0a && b[at] !== 0x0d && b[at] !== 0x09) at++;
    return b.subarray(s, at).toString('latin1');
  };
  if (token() !== 'P6') throw new Error('not a P6 PPM');
  const width = Number(token());
  const height = Number(token());
  token();
  at++;
  const rgba = new Uint8Array(width * height * 4);
  for (let i = 0, j = at; i < width * height; i++, j += 3) {
    rgba[i * 4] = b[j] as number;
    rgba[i * 4 + 1] = b[j + 1] as number;
    rgba[i * 4 + 2] = b[j + 2] as number;
    rgba[i * 4 + 3] = 255;
  }
  return { width, height, rgba };
}

// ------------------------------------------------------------------ pdf.js

export interface PdfjsOpts {
  intent: 'display' | 'print';
  annots: boolean;
  /** Layers (object numbers) to hide with pdf.js's own switches. */
  hide?: readonly number[];
  password?: string;
}

export class Pdfjs {
  readonly version: string;
  private readonly dir: string;
  private readonly server: ChildProcess;
  private readonly browser: Browser;
  private readonly page: Page;

  private constructor(
    dir: string,
    version: string,
    server: ChildProcess,
    browser: Browser,
    page: Page,
  ) {
    this.dir = dir;
    this.version = version;
    this.server = server;
    this.browser = browser;
    this.page = page;
  }

  /** pdf.js from `$PDFJS_DIR/node_modules/pdfjs-dist`, or null when it is not there. */
  static async start(port = 4335): Promise<Pdfjs | null> {
    const dir = process.env.PDFJS_DIR;
    if (!dir || !existsSync(join(dir, 'node_modules/pdfjs-dist/build/pdf.mjs'))) return null;
    const version = (
      JSON.parse(readFileSync(join(dir, 'node_modules/pdfjs-dist/package.json'), 'utf8')) as {
        version: string;
      }
    ).version;
    writeFileSync(
      join(dir, 's35.html'),
      `<!doctype html><canvas id="c"></canvas><script type="module">
import * as pdfjs from './node_modules/pdfjs-dist/build/pdf.mjs';
pdfjs.GlobalWorkerOptions.workerSrc = './node_modules/pdfjs-dist/build/pdf.worker.mjs';
window.renderPdf = async (url, pageNo, scale, opts) => {
  const doc = await pdfjs.getDocument({ url, password: opts.password || undefined, standardFontDataUrl: './node_modules/pdfjs-dist/standard_fonts/' }).promise;
  const page = await doc.getPage(pageNo);
  const vp = page.getViewport({ scale });
  const c = document.getElementById('c');
  c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const ctx = c.getContext('2d', { willReadFrequently: true });
  ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, c.width, c.height);
  const config = await doc.getOptionalContentConfig({ intent: opts.intent });
  const groups = [];
  const all = config.getGroups() || {};
  for (const id of Object.keys(all)) groups.push({ id, name: all[id].name, visible: config.isVisible({ type: 'OCG', id }) });
  for (const n of opts.hide || []) config.setVisibility(n + 'R', false);
  await page.render({ canvasContext: ctx, viewport: vp, intent: opts.intent,
    annotationMode: opts.annots ? pdfjs.AnnotationMode.ENABLE : pdfjs.AnnotationMode.DISABLE,
    optionalContentConfigPromise: Promise.resolve(config) }).promise;
  const d = ctx.getImageData(0, 0, c.width, c.height).data;
  let s = ''; for (let i = 0; i < d.length; i += 0x8000) s += String.fromCharCode(...d.subarray(i, i + 0x8000));
  await doc.destroy();
  return { w: c.width, h: c.height, rgba: btoa(s), groups };
};
window.ready = true;
</script>`,
    );
    const server = spawn('python3', ['-m', 'http.server', String(port), '--bind', '127.0.0.1'], {
      cwd: dir,
      stdio: 'ignore',
    });
    await new Promise((r) => setTimeout(r, 800));
    const browser = await chromium.launch({
      executablePath: process.env.PW_CHROMIUM_EXECUTABLE ?? '/opt/pw-browsers/chromium',
    });
    const page = await browser.newPage();
    await page.goto(`http://127.0.0.1:${String(port)}/s35.html`);
    await page.waitForFunction(() => (window as unknown as { ready?: boolean }).ready === true);
    return new Pdfjs(dir, version, server, browser, page);
  }

  /** The page as pdf.js draws it; also the layers pdf.js lists (id "12R", name, visible). */
  async raster(
    bytes: Uint8Array,
    pageIndex: number,
    scale: number,
    opts: PdfjsOpts,
  ): Promise<Raster & { groups: { id: string; name: string; visible: boolean }[] }> {
    const name = `s35-${String(++seq)}.pdf`;
    writeFileSync(join(this.dir, name), bytes);
    const r = await this.page.evaluate(
      ([u, n, s, o]) =>
        (
          window as unknown as {
            renderPdf: (
              u: string,
              n: number,
              s: number,
              o: PdfjsOpts,
            ) => Promise<{
              w: number;
              h: number;
              rgba: string;
              groups: { id: string; name: string; visible: boolean }[];
            }>;
          }
        ).renderPdf(u, n, s, o),
      [`./${name}`, pageIndex + 1, scale, opts] as [string, number, number, PdfjsOpts],
    );
    return {
      width: r.w,
      height: r.h,
      scale,
      rgba: Uint8Array.from(Buffer.from(r.rgba, 'base64')),
      groups: r.groups,
    };
  }

  async stop(): Promise<void> {
    await this.browser.close();
    this.server.kill();
  }
}

export function copyIntoPdfjs(file: string): void {
  const dir = process.env.PDFJS_DIR;
  if (dir) copyFileSync(file, join(dir, file.split('/').pop() ?? 'x.pdf'));
}

// ------------------------------------------------------------------ probes

/** The pixel at a user-space point (unrotated page, media box at the origin). */
export function pixelAt(
  r: Raster,
  x: number,
  y: number,
  pageHeight: number,
): [number, number, number] {
  const px = Math.min(r.width - 1, Math.max(0, Math.round(x * r.scale)));
  const py = Math.min(r.height - 1, Math.max(0, Math.round((pageHeight - y) * r.scale)));
  const o = (py * r.width + px) * 4;
  return [r.rgba[o] as number, r.rgba[o + 1] as number, r.rgba[o + 2] as number];
}

/** Ink: a pixel at least 40 levels from white in some channel. */
export const inked = (p: readonly number[]): boolean => p.some((c) => c < 215);

/**
 * How many pixels inside a user-space rectangle differ between two renders of
 * the same engine (with and without a markup, for instance).
 */
export function changedIn(
  a: Raster,
  b: Raster,
  rect: readonly [number, number, number, number],
  pageHeight: number,
  /** Boxes of other markups: their pixels are not counted (only this markup's own area). */
  others: readonly (readonly [number, number, number, number])[] = [],
): number {
  const inOther = (x: number, y: number): boolean => {
    const ux = x / a.scale;
    const uy = pageHeight - y / a.scale;
    return others.some((o) => ux >= o[0] - 1 && ux <= o[2] + 1 && uy >= o[1] - 1 && uy <= o[3] + 1);
  };
  const x0 = Math.max(0, Math.floor(rect[0] * a.scale));
  const x1 = Math.min(a.width - 1, Math.ceil(rect[2] * a.scale));
  const y0 = Math.max(0, Math.floor((pageHeight - rect[3]) * a.scale));
  const y1 = Math.min(a.height - 1, Math.ceil((pageHeight - rect[1]) * a.scale));
  let n = 0;
  for (let y = y0; y <= y1; y++)
    for (let x = x0; x <= x1; x++) {
      const o = (y * a.width + x) * 4;
      if (others.length && inOther(x, y)) continue;
      if (
        Math.abs((a.rgba[o] as number) - (b.rgba[o] as number)) +
          Math.abs((a.rgba[o + 1] as number) - (b.rgba[o + 1] as number)) +
          Math.abs((a.rgba[o + 2] as number) - (b.rgba[o + 2] as number)) >
        60
      )
        n++;
    }
  return n;
}
