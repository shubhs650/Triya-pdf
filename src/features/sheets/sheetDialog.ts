// Organize › Sheet Names (M15-10, D-86, ADR-036): the sheet table's draft and
// what the dialog does. Rows are edited in place; a number range fills a
// prefix and consecutive numbers; Read from Title Block draws a box round the
// number (and one round the title) on one sheet, and the Work worker reads
// that box on every page into the table, marked for review. Pages whose box
// holds no text (a scan) can be recognized there with the existing OCR.
// Nothing changes in the document until Apply: one undo step (capability
// assemble, rule 9) that writes /PageLabels and the titles.
import { createStore, useStore } from 'zustand';
import { recordError } from '../../app/diagnostics';
import { appStore } from '../../app/store/appStore';
import { documentStore } from '../../app/store/documentStore';
import { isAbortError } from '../../engine/errors';
import { msg, t, type MessageKey } from '../../i18n';
import { OCR_DPI, type OcrLine } from '../../model/ocr/types';
import {
  boxOnPage,
  cleanSheet,
  cleanText,
  MAX_NUMBER,
  MAX_TITLE,
  numberRange,
  type PageBox,
  type SheetName,
  type Size,
} from '../../model/sheetNames';
import { announceTransfer } from '../annotate/transfer/transferAnnounce';
import { resolveScope } from '../extract/scope';
import { ocrClient, ocrStore } from '../ocr/ocrJob';
import { runBusy, runTransfer, showPagesError, syncLive, transferBlocked } from '../pages/pageOps';
import { selectionOf } from '../pages/selection';
import { workClient } from '../view/host';
import { currentSheets } from './sheetStore';

export interface Row extends SheetName {
  /** Read from the title block or recognized: to be checked before applying. */
  review: boolean;
}

/** A page whose box held no text: where its boxes lie, for OCR. */
interface EmptyPage {
  page: number;
  numberBox: PageBox | null;
  titleBox: PageBox | null;
}

export type RangeErrorKey = 'start' | 'empty' | 'syntax' | 'outOfRange' | 'noSelection';

interface SheetDialogState {
  /** The document the table is for (null: closed). */
  docId: string | null;
  /** The dialog shows (false while a box is drawn on the page). */
  open: boolean;
  /** The draft, one row per page (null while the names are read). */
  rows: Row[] | null;
  /** Drawing a box on the page: round the number, then round the title. */
  drawing: 'number' | 'title' | null;
  /** The number box drawn, its page and that page's size. */
  numberBox: { page: number; box: PageBox; from: Size } | null;
  /** Pages whose box held no text after the last read. */
  empty: EmptyPage[];
  /** The last read: how many rows it filled. */
  read: { filled: number; recognized: boolean } | null;
  error: MessageKey | null;
}

const CLOSED: SheetDialogState = {
  docId: null,
  open: false,
  rows: null,
  drawing: null,
  numberBox: null,
  empty: [],
  read: null,
  error: null,
};

export const sheetDialogStore = createStore<SheetDialogState>()(() => CLOSED);

export function useSheetDialog<T>(selector: (s: SheetDialogState) => T): T {
  return useStore(sheetDialogStore, selector);
}

/** Why the table can't be applied now (null: it can); the permission is checked by `requires`. */
export const sheetsBlocked = (docId: string): MessageKey | null =>
  transferBlocked(docId, 'assemble', msg('sheets.restricted'));

/** Opens the table with the document's names as they are now. */
export async function openSheetNames(docId: string): Promise<void> {
  if (!documentStore.getState().docs[docId]) return;
  sheetDialogStore.setState({ ...CLOSED, docId, open: true });
  try {
    const names = await currentSheets(docId);
    if (sheetDialogStore.getState().docId !== docId) return;
    sheetDialogStore.setState({ rows: names.map((n) => ({ ...n, review: false })) });
  } catch (err) {
    if (!isAbortError(err)) recordError('sheets.read', err);
    const count = documentStore.getState().docs[docId]?.meta.pageCount ?? 0;
    sheetDialogStore.setState({
      rows: Array.from({ length: count }, () => ({ number: '', title: '', review: false })),
      error: msg('sheets.readFailed'),
    });
  }
}

export function closeSheetNames(): void {
  if (appStore.getState().tool === 'sheetBox') appStore.getState().setTool('select');
  sheetDialogStore.setState(CLOSED);
}

/** A row edited by hand: it no longer needs checking. */
export function setRow(page: number, patch: Partial<SheetName>): void {
  sheetDialogStore.setState((s) => {
    if (!s.rows?.[page]) return s;
    const rows = s.rows.slice();
    const row = rows[page];
    if (!row) return s;
    rows[page] = { ...row, ...patch, review: false };
    return { rows };
  });
}

/** Every number and title cleared (Apply then removes the page labels and titles). */
export function clearAll(): void {
  sheetDialogStore.setState((s) =>
    s.rows ? { rows: s.rows.map(() => ({ number: '', title: '', review: false })), empty: [] } : s,
  );
}

/**
 * Fill: `pagesText` ("2-6"; empty: the selected pages, else every page) get
 * `prefix` and numbers from `start`. Resolves the error to show, or null.
 */
export function fillRange(pagesText: string, prefix: string, start: string): RangeErrorKey | null {
  const { docId, rows } = sheetDialogStore.getState();
  if (!docId || !rows) return null;
  const selected = selectionOf(docId).selected;
  const r = resolveScope(
    pagesText.trim() === ''
      ? { kind: selected.length > 1 ? 'selection' : 'all', custom: '' }
      : { kind: 'custom', custom: pagesText },
    { pageCount: rows.length, current: 0, selection: selected },
  );
  if (!r.ok) return r.error;
  const numbers = numberRange(r.pages, cleanText(prefix, MAX_NUMBER), start);
  if (!numbers) return 'start';
  sheetDialogStore.setState((s) => ({
    rows: (s.rows ?? []).map((row, i) => {
      const n = numbers.get(i);
      return n === undefined ? row : { ...row, number: n, review: false };
    }),
  }));
  return null;
}

// ------------------------------------------------------------------ the title-block box

/** Read from Title Block: the dialog steps aside and the box tool comes on. */
export function startBox(): void {
  const { docId } = sheetDialogStore.getState();
  if (!docId) return;
  sheetDialogStore.setState({ open: false, drawing: 'number', numberBox: null, error: null });
  appStore.getState().setTool('sheetBox');
}

/** The box tool was left (Esc, another tool): back to the table. */
export function cancelBox(): void {
  const s = sheetDialogStore.getState();
  if (!s.docId || s.drawing === null) return;
  sheetDialogStore.setState({ drawing: null, numberBox: null, open: true });
  if (appStore.getState().tool === 'sheetBox') appStore.getState().setTool('select');
}

/** A box was drawn on `page` (`size`: that page's size in the viewer's page space). */
export function boxDrawn(docId: string, page: number, box: PageBox, size: Size): void {
  const s = sheetDialogStore.getState();
  if (s.docId !== docId) return;
  if (s.drawing === 'number') {
    sheetDialogStore.setState({ drawing: 'title', numberBox: { page, box, from: size } });
    return;
  }
  if (s.drawing === 'title' && s.numberBox) {
    // Both boxes are read as if drawn on the number's sheet (another sheet size: from its corner).
    void readBoxes(s.numberBox, boxOnPage(box, size, s.numberBox.from));
  }
}

/** No title box: read the numbers only. */
export function skipTitle(): void {
  const s = sheetDialogStore.getState();
  if (s.drawing === 'title' && s.numberBox) void readBoxes(s.numberBox, null);
}

/** Reads the boxes on every page into the table (the Work worker; progress and Cancel). */
async function readBoxes(
  number: { page: number; box: PageBox; from: Size },
  title: PageBox | null,
): Promise<void> {
  const { docId, rows } = sheetDialogStore.getState();
  if (!docId || !rows) return;
  sheetDialogStore.setState({ drawing: null });
  if (appStore.getState().tool === 'sheetBox') appStore.getState().setTool('select');
  const pages = rows.map((_, i) => i);
  try {
    const result = await runBusy(docId, msg('sheets.reading'), async (progress, onCancel) => {
      const controller = new AbortController();
      onCancel(() => {
        controller.abort();
      });
      await syncLive(docId);
      return workClient().run(
        'readSheetBoxes',
        { docId, pages, from: number.from, numberBox: number.box, titleBox: title },
        { signal: controller.signal, onProgress: progress },
      ).promise;
    });
    let filled = 0;
    const empty: EmptyPage[] = [];
    sheetDialogStore.setState((s) => {
      const next = (s.rows ?? []).slice();
      for (const p of result.pages) {
        const row = next[p.page];
        if (!row) continue;
        if (p.empty) {
          empty.push({ page: p.page, numberBox: p.numberBox, titleBox: p.titleBox });
          continue;
        }
        filled++;
        next[p.page] = {
          number: p.number || row.number,
          title: title ? p.title || row.title : row.title,
          review: true,
        };
      }
      return { rows: next, empty, read: { filled, recognized: false } };
    });
  } catch (err) {
    if (!isAbortError(err) && !(err as { code?: string }).code?.startsWith('cancelled')) {
      recordError('sheets.box', err);
      sheetDialogStore.setState({ error: msg('sheets.boxFailed') });
    }
  } finally {
    sheetDialogStore.setState({ open: true, numberBox: null });
  }
}

/** The words of OCR lines as one line of text. */
const linesText = (lines: readonly OcrLine[]): string =>
  lines.map((l) => l.words.map((w) => w.text).join(' ')).join(' ');

/**
 * Recognize Text There: OCR (the existing engine, the dialog's languages) in
 * the boxes of the pages that had no text, page by page with Cancel.
 */
export async function recognizeEmpty(): Promise<void> {
  const { docId, empty } = sheetDialogStore.getState();
  if (!docId || empty.length === 0) return;
  const ocr = ocrClient();
  const languages = ocrStore.getState().languages;
  const found = new Map<number, SheetName>();
  try {
    await runBusy(docId, msg('sheets.recognizing'), async (progress, onCancel) => {
      const controller = new AbortController();
      onCancel(() => {
        controller.abort();
      });
      const signal = controller.signal;
      await syncLive(docId);
      for (const [i, e] of empty.entries()) {
        progress({ done: i, total: empty.length });
        const read = async (box: PageBox | null, max: number): Promise<string> => {
          if (!box) return '';
          const raster = await workClient().run(
            'ocrRaster',
            { docId, pageIndex: e.page, dpi: OCR_DPI, force: true, region: box },
            { signal },
          ).promise;
          if (raster.width === 0) return '';
          const rec = await ocr.recognize(
            { width: raster.width, height: raster.height, data: raster.data, dpi: OCR_DPI },
            languages,
            { signal },
          );
          return cleanText(linesText(rec.lines), max);
        };
        const number = await read(e.numberBox, MAX_NUMBER);
        const title = await read(e.titleBox, MAX_TITLE);
        if (number || title) found.set(e.page, { number, title });
      }
      progress({ done: empty.length, total: empty.length });
    });
  } catch (err) {
    if (!isAbortError(err) && !(err as { code?: string }).code?.startsWith('cancelled')) {
      recordError('sheets.ocr', err);
      sheetDialogStore.setState({ error: msg('sheets.ocrFailed') });
    }
  } finally {
    ocr.stop();
  }
  sheetDialogStore.setState((s) => ({
    rows: (s.rows ?? []).map((row, i) => {
      const f = found.get(i);
      return f
        ? { number: f.number || row.number, title: f.title || row.title, review: true }
        : row;
    }),
    empty: s.empty.filter((e) => !found.has(e.page)),
    read: { filled: found.size, recognized: true },
  }));
}

// ------------------------------------------------------------------ Apply

/** Writes the table into the document as one undo step; closes the dialog when applied. */
export async function applySheetNames(): Promise<boolean> {
  const { docId, rows } = sheetDialogStore.getState();
  if (!docId || !rows) return false;
  const why = sheetsBlocked(docId);
  if (why) {
    showPagesError(why);
    return false;
  }
  const names = rows.map(cleanSheet);
  sheetDialogStore.setState({ open: false });
  let ok = false;
  try {
    ok = await runTransfer(
      docId,
      msg('sheets.applying'),
      async () => workClient().run('writeSheetNames', { docId, names }).promise,
      { capability: 'assemble', restricted: msg('sheets.restricted'), tag: 'sheets' },
    );
  } catch (err) {
    if (!isAbortError(err)) {
      recordError('sheets.apply', err);
      showPagesError(msg('sheets.applyFailed'));
    }
  }
  if (ok) {
    const count = names.filter((n) => n.number !== '').length;
    announceTransfer(docId, t('sheets.applied', { count }));
    sheetDialogStore.setState(CLOSED);
  } else sheetDialogStore.setState({ open: true });
  return ok;
}
