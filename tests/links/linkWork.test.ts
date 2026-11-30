// M15-06 (D-83): the Work worker's link jobs on the layer corpus's link sheet.
// Check links says what the corpus manifest says for each link; the address
// finder gives each plain web and email address on the sheet one box.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { inflateSync } from 'node:zlib';
import { PdfiumNative } from '@embedpdf/engines/pdfium';
import { init, type WrappedPdfiumModule } from '@embedpdf/pdfium';
import { beforeAll, describe, expect, it } from 'vitest';
import { PdfReader } from '../../src/model/pdf/reader';
import { checkLinks } from '../../src/workers/work/linkCheck';
import { linkAddresses } from '../../src/workers/work/linkAddresses';
import { SearchEngine } from '../../src/workers/work/search';

const require = createRequire(import.meta.url);
const DIR = 'Synthetic PDF Corpus/layers';
const FILE = `${DIR}/04_offpage_markups_and_links.pdf`;
const slice = { checkpoint: () => Promise.resolve(), signal: new AbortController().signal };
const inflate = (b: Uint8Array): Promise<Uint8Array> => Promise.resolve(inflateSync(b));

interface ManifestLink {
  nm: string;
  page: number;
  check: string;
  target: string | number | null;
}
const manifest = JSON.parse(readFileSync(`${DIR}/LAYERS_MANIFEST.json`, 'utf8')) as {
  files: { file: string; links: ManifestLink[]; addresses: string[] }[];
};
const entry = manifest.files.find((f) => f.file === '04_offpage_markups_and_links.pdf');

describe('Check links', () => {
  it('reports what the corpus manifest expects for every link', async () => {
    if (!entry) throw new Error('manifest entry missing');
    const progress: number[] = [];
    const r = await checkLinks(await PdfReader.open(readFileSync(FILE), inflate), slice, (p) =>
      progress.push(p.done),
    );
    expect(progress).toEqual([1, 2, 3]);
    expect(r.links).toBe(entry.links.length);
    const problems = entry.links
      .filter((l) => ['missing-page', 'missing-destination', 'no-action'].includes(l.check))
      .map((l) => ({
        page: l.page,
        id: l.nm,
        problem: l.check,
        ...(l.check === 'missing-destination' ? { name: String(l.target) } : {}),
      }));
    expect(r.problems).toEqual(problems);
    expect(r.outside).toBe(entry.links.filter((l) => l.check === 'outside-file').length);
  });

  it('finds no problem in a file without links', async () => {
    const r = await checkLinks(
      await PdfReader.open(readFileSync(`${DIR}/01_cad_plan_8_layers.pdf`), inflate),
      slice,
      () => undefined,
    );
    expect(r).toEqual({ links: 0, problems: [], outside: 0 });
  });
});

describe('addresses for auto-link', () => {
  let mod: WrappedPdfiumModule;
  let native: PdfiumNative;
  beforeAll(async () => {
    mod = await init({ wasmBinary: readFileSync(require.resolve('@embedpdf/pdfium/pdfium.wasm')) });
    native = new PdfiumNative(mod, { fontFallback: null });
  }, 60_000);

  it('finds the plain addresses on the sheet with one box each, besides the link labels', async () => {
    if (!entry) throw new Error('manifest entry missing');
    const doc = await native
      .openDocumentBuffer(
        { id: 'addr', content: new Uint8Array(readFileSync(FILE)).buffer },
        { normalizeRotation: true },
      )
      .toPromise();
    const search = new SearchEngine(
      () => mod,
      () => native,
    );
    const pages = await linkAddresses(search, 'addr', doc, slice, () => undefined);
    await native.closeDocument(doc).toPromise();
    const first = pages.find((p) => p.page === 0)?.items ?? [];
    const uris = first.map((i) => i.uri);
    // The plain addresses (the manifest's), plus the two written in link labels.
    for (const a of entry.addresses)
      expect(uris).toContain(
        a.includes('@') ? `mailto:${a}` : a.startsWith('www.') ? `https://${a}` : a,
      );
    expect(uris).toContain('https://example.com/standards/layers');
    expect(uris).toContain('mailto:reviews@example.com');
    for (const i of first) {
      expect(i.rect.width).toBeGreaterThan(20);
      expect(i.rect.height).toBeGreaterThan(4);
      expect(i.rect.height).toBeLessThan(20);
      expect(i.rect.y).toBeGreaterThan(0);
    }
    expect(pages.every((p) => p.page === 0)).toBe(true);
  });
});
