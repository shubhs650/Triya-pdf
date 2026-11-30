// Rebuilds the page corpus (M15-02, spike S36, D-82, D-86):
//   npm run corpus:pages            write the PDFs, PAGES_MANIFEST.json and README.md
//   npm run corpus:pages -- --check exit 1 if a committed file is stale
// Output: `Synthetic PDF Corpus/pages/`. Self-made (rule 13).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { format } from 'prettier';
import { PAGES_DIR, manifestOf } from './index.ts';
import { pageFiles } from './sheets.ts';

const check = process.argv.includes('--check');
const stale: string[] = [];
const files = await pageFiles();

const put = async (name: string, data: Uint8Array | string): Promise<void> => {
  const path = join(PAGES_DIR, name);
  let bytes = data;
  if (typeof data === 'string') {
    const parser = name.endsWith('.json') ? 'json' : 'markdown';
    bytes = await format(data, { parser, singleQuote: true, printWidth: 100, endOfLine: 'lf' });
  }
  const buf = Buffer.from(bytes);
  if (check) {
    if (!existsSync(path) || !Buffer.from(readFileSync(path)).equals(buf)) stale.push(path);
  } else {
    mkdirSync(PAGES_DIR, { recursive: true });
    writeFileSync(path, buf);
  }
};

for (const f of files) {
  await put(f.file, f.bytes);
  console.log(
    `${f.file}: ${(f.bytes.length / 1e3).toFixed(0)} kB, ${String(f.pages.length)} pages`,
  );
}
await put('PAGES_MANIFEST.json', JSON.stringify(manifestOf(files)));

const readme = [
  '# Page corpus (self-made)',
  '',
  'Targets and sources for Import as layer, Page Marks and Sheet names (M15, D-82, D-86). Built by `e2e/fixtures/page-corpus/` (spike S36, M15-02; files 07–10 for sheet names, M15-10); rebuild with `npm run corpus:pages`, never edit by hand. Tests read them through `e2e/fixtures/page-corpus/index.ts`. A 500-page set is made at test time (`bigSet`), not committed.',
  '',
  "`PAGES_MANIFEST.json` lists each page (media box, crop box, turn, the drawing number in its title block, its page label and sheet title, where Read from Title Block's boxes go, whether it is a scan) and each layer (name, default state, parent in the layer list, what it draws).",
  '',
  'The owner packs of spike S36 are in [`interop/`](interop/).',
  '',
  ...files.flatMap((f) => [
    `## ${f.file}`,
    '',
    `${f.title}. ${f.purpose}`,
    '',
    ...(f.layers.length
      ? [
          '| Layer | Default | Under | Draws |',
          '| :-- | :-- | :-- | :-- |',
          ...f.layers.map(
            (l) => `| ${l.name} | ${l.on ? 'on' : 'off'} | ${l.parent ?? ''} | ${l.draws} |`,
          ),
          '',
        ]
      : []),
  ]),
].join('\n');
await put('README.md', readme);

if (check) {
  if (stale.length) {
    console.error(`Stale page corpus files (run npm run corpus:pages):\n${stale.join('\n')}`);
    process.exit(1);
  }
  console.log('Page corpus is up to date.');
}
