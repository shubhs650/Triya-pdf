// M15-06 (D-83): the link readback and writer installed in both workers, on
// real PDFium and the layer corpus's link sheet (every kind of link, 15 of
// them, in five border and highlight styles).
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { PdfiumNative } from '@embedpdf/engines/pdfium';
import {
  PdfActionType,
  PdfAnnotationBorderStyle,
  PdfAnnotationSubtype,
  PdfZoomMode,
  type PdfAnnotationObject,
  type PdfDocumentObject,
  type PdfLinkTarget,
} from '@embedpdf/models';
import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import { beforeAll, describe, expect, it } from 'vitest';
import type { RemoteGotoAction, TriyaLink } from '../../src/model/links/linkTypes';
import { installLinkTargets } from '../../src/workers/render/linkTargets';

const require = createRequire(import.meta.url);
const CORPUS = 'Synthetic PDF Corpus/layers/04_offpage_markups_and_links.pdf';
let mod: WrappedPdfiumModule;
let native: PdfiumNative;
const staged = new Map<string, string>();

beforeAll(async () => {
  mod = await init({ wasmBinary: readFileSync(require.resolve('@embedpdf/pdfium/pdfium.wasm')) });
  native = new PdfiumNative(mod, { fontFallback: null });
  installLinkTargets(mod, native, (_doc, page, id, key) =>
    staged.get(`${String(page)}/${id}/${key}`),
  );
}, 60_000);

let seq = 0;
async function open(bytes: Uint8Array): Promise<PdfDocumentObject> {
  return native
    .openDocumentBuffer({ id: `links-${String(++seq)}`, content: bytes.slice().buffer })
    .toPromise();
}

function pageOf(doc: PdfDocumentObject, i = 0) {
  const p = doc.pages[i];
  if (!p) throw new Error(`no page ${String(i)}`);
  return p;
}

async function links(doc: PdfDocumentObject, page = 0): Promise<Map<string, TriyaLink>> {
  const all = (await native
    .getPageAnnotations(doc, pageOf(doc, page))
    .toPromise()) as PdfAnnotationObject[];
  return new Map(
    all.filter((a) => a.type === PdfAnnotationSubtype.LINK).map((a) => [a.id, a as TriyaLink]),
  );
}

describe('reading', () => {
  it('reads a link to another PDF as that file and its page, never a page of this one', async () => {
    const doc = await open(readFileSync(CORPUS));
    const l = await links(doc);
    expect(l.get('lc04-link-09')?.target).toEqual({
      type: 'action',
      action: {
        type: PdfActionType.RemoteGoto,
        destination: { pageIndex: 0, zoom: { mode: PdfZoomMode.FitPage }, view: [] },
        file: '01_cad_plan_8_layers.pdf',
      },
    });
    expect(l.get('lc04-link-10')?.target).toMatchObject({
      action: { type: PdfActionType.RemoteGoto, file: 'missing_sheet_M-201.pdf' },
    });
    // The others as the engine reads them.
    expect(l.get('lc04-link-07')?.target).toEqual({
      type: 'action',
      action: { type: PdfActionType.URI, uri: 'https://example.com/standards/layers' },
    });
    expect(l.get('lc04-link-11')?.target).toMatchObject({
      action: { type: PdfActionType.LaunchAppOrOpenFile, path: '01_cad_plan_8_layers.pdf' },
    });
    await native.closeDocument(doc).toPromise();
  });

  it('reads the highlight mode, a named destination and a /Border width', async () => {
    const doc = await open(readFileSync(CORPUS));
    const l = await links(doc);
    expect(['01', '02', '03', '04'].map((n) => l.get(`lc04-link-${n}`)?.highlight)).toEqual([
      'I',
      'O',
      'P',
      'N',
    ]);
    expect(l.get('lc04-link-05')?.destName).toBe('plan-room-1');
    expect(l.get('lc04-link-06')?.destName).toBe('DetailA');
    expect(l.get('lc04-link-13')).toMatchObject({ destName: 'no-such-destination' });
    expect(l.get('lc04-link-13')?.target).toBeUndefined();
    expect(l.get('lc04-link-01')?.destName).toBeUndefined();
    // /Border [0 0 1] is a 1 pt solid border; [0 0 0] none; /BS wins where there is one.
    expect(l.get('lc04-link-01')).toMatchObject({
      strokeWidth: 1,
      strokeStyle: PdfAnnotationBorderStyle.SOLID,
    });
    expect(l.get('lc04-link-04')).toMatchObject({ strokeWidth: 0 });
    expect(l.get('lc04-link-02')).toMatchObject({
      strokeWidth: 1,
      strokeStyle: PdfAnnotationBorderStyle.DASHED,
    });
    await native.closeDocument(doc).toPromise();
  });

  it('reads a highlight staged since the file was read in place of the file’s', async () => {
    const doc = await open(readFileSync(CORPUS));
    staged.set('0/lc04-link-01/H', 'P');
    try {
      expect((await links(doc)).get('lc04-link-01')?.highlight).toBe('P');
    } finally {
      staged.clear();
    }
    await native.closeDocument(doc).toPromise();
  });
});

describe('writing', () => {
  it('writes a link to another PDF, and reads it back after a save', async () => {
    const doc = await open(readFileSync(CORPUS));
    const l = (await links(doc)).get('lc04-link-07');
    if (!l) throw new Error('no link');
    const action: RemoteGotoAction = {
      type: PdfActionType.RemoteGoto,
      destination: { pageIndex: 3, zoom: { mode: PdfZoomMode.FitPage }, view: [] },
      file: 'Sheet M-201.pdf',
    };
    const target = { type: 'action', action } as PdfLinkTarget;
    await native.updatePageAnnotation(doc, pageOf(doc), { ...l, target }).toPromise();
    const bytes = new Uint8Array((await native.saveAsCopy(doc).toPromise()) as ArrayBuffer);
    await native.closeDocument(doc).toPromise();
    const text = Buffer.from(bytes).toString('latin1');
    expect(text).toMatch(/\/F\s*\(Sheet M-201\.pdf\)/);
    expect(text).toMatch(/\/S\s*\/GoToR/);
    const again = await open(bytes);
    expect((await links(again)).get('lc04-link-07')?.target).toEqual(target);
    await native.closeDocument(again).toPromise();
  });

  it('moves links whose target the engine cannot write, keeping their target', async () => {
    const doc = await open(readFileSync(CORPUS));
    const l = await links(doc);
    for (const id of ['lc04-link-12', 'lc04-link-14']) {
      const a = l.get(id);
      if (!a) throw new Error(id);
      const moved = { ...a.rect, origin: { x: a.rect.origin.x + 5, y: a.rect.origin.y } };
      await expect(
        native.updatePageAnnotation(doc, pageOf(doc), { ...a, rect: moved }).toPromise(),
      ).resolves.toBe(true);
    }
    const after = await links(doc);
    expect(after.get('lc04-link-12')?.target).toEqual({
      type: 'action',
      action: { type: PdfActionType.Unsupported },
    });
    expect(after.get('lc04-link-14')?.target).toMatchObject({ destination: { pageIndex: 7 } });
    await native.closeDocument(doc).toPromise();
  });

  it('keeps a /Border width as /BS when a link is edited', async () => {
    const doc = await open(readFileSync(CORPUS));
    const a = (await links(doc)).get('lc04-link-01');
    if (!a) throw new Error('no link');
    await native
      .updatePageAnnotation(doc, pageOf(doc), { ...a, strokeColor: '#ff0000' })
      .toPromise();
    expect((await links(doc)).get('lc04-link-01')).toMatchObject({
      strokeWidth: 1,
      strokeStyle: PdfAnnotationBorderStyle.SOLID,
      strokeColor: '#ff0000',
    });
    await native.closeDocument(doc).toPromise();
  });
});
