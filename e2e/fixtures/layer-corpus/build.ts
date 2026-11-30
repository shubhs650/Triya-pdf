// Rebuilds the layer corpus (M15-01, spike S35, D-89):
//   npm run corpus:layers            write the PDFs, LAYERS_MANIFEST.json and README.md
//   npm run corpus:layers -- --check exit 1 if a committed file is stale
// Output: `Synthetic PDF Corpus/layers/`. Self-made files (rule 13).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { format } from 'prettier';
import { AT_TEST_TIME, LAYERS_DIR, manifestOf } from './index.ts';
import { layerFiles } from './files.ts';

const check = process.argv.includes('--check');
const stale: string[] = [];
const files = await layerFiles();

const put = async (name: string, data: Uint8Array | string): Promise<void> => {
  const path = join(LAYERS_DIR, name);
  let bytes = data;
  if (typeof data === 'string') {
    const parser = name.endsWith('.json') ? 'json' : 'markdown';
    bytes = await format(data, { parser, singleQuote: true, printWidth: 100, endOfLine: 'lf' });
  }
  const buf = Buffer.from(bytes);
  if (check) {
    if (!existsSync(path) || !Buffer.from(readFileSync(path)).equals(buf)) stale.push(path);
  } else {
    mkdirSync(LAYERS_DIR, { recursive: true });
    writeFileSync(path, buf);
  }
};

for (const f of files) {
  await put(f.file, f.bytes);
  console.log(
    `${f.file}: ${(f.bytes.length / 1e3).toFixed(0)} kB, ${String(f.layers.length)} layers, ${String(f.markups.length)} markups, ${String(f.links.length)} links`,
  );
}
await put('LAYERS_MANIFEST.json', JSON.stringify(manifestOf(files)));

const flag = (l: { print?: string; locked?: boolean; on: boolean }): string =>
  [
    l.on ? 'on' : 'off',
    l.print === 'never' ? 'never printed' : l.print === 'only' ? 'print only' : '',
    l.locked ? 'locked' : '',
  ]
    .filter(Boolean)
    .join(', ');
const readme = [
  '# Layer corpus (self-made)',
  '',
  'Synthetic files for the M15 layer, link and off-page work (D-80, D-81, D-83, D-85, D-89). Built by `e2e/fixtures/layer-corpus/` (spike S35, M15-01); rebuild with `npm run corpus:layers`, never edit by hand. Tests read them through `e2e/fixtures/layer-corpus/index.ts`.',
  '',
  "`LAYERS_MANIFEST.json` lists, for every file, its layers (name, object number, default state, print usage, lock, parent or heading, what each draws), one probe per layer (a point in user space, origin bottom-left, inside the layer's legend swatch, inked only while the layer is shown), its markups (the layer each sits on, and whether it lies outside the page) and its links (kind, target and what Check links should report). The interop pack of spike S35 is in `interop/`.",
  '',
  ...files.flatMap((f) => [
    `## ${f.file}`,
    '',
    `${f.title}. ${f.note}${f.password ? ` Passwords: open \`${f.password.user}\`, owner \`${f.password.owner}\`.` : ''}`,
    '',
    ...(f.layers.length
      ? [
          '| Layer | Object | Default | Under | Draws |',
          '| :-- | --: | :-- | :-- | :-- |',
          ...f.layers.map(
            (l) =>
              `| ${l.name} | ${String(l.id)} | ${flag(l)} | ${l.parent ?? (l.heading ? `heading "${l.heading}"` : '')} | ${l.draws} |`,
          ),
          '',
        ]
      : []),
    ...(f.markups.length
      ? [
          '| Markup | Subtype | Layer | Place | Note |',
          '| :-- | :-- | :-- | :-- | :-- |',
          ...f.markups.map(
            (m) =>
              `| ${m.nm} | ${m.subtype} | ${m.layer ?? 'none'} | ${m.place ?? 'on'} | ${m.note} |`,
          ),
          '',
        ]
      : []),
    ...(f.links.length
      ? [
          '| Link | Page | Kind | Target | Check links |',
          '| :-- | --: | :-- | :-- | :-- |',
          ...f.links.map(
            (l) =>
              `| ${l.nm} | ${String(l.page + 1)} | ${l.kind} | ${l.target === null ? '' : String(l.target)} | ${l.check} |`,
          ),
          '',
        ]
      : []),
  ]),
  '## Made at test time (never committed)',
  '',
  ...AT_TEST_TIME.map((t) => `- **${t.file}**: ${t.title}. ${t.how}.`),
  '',
].join('\n');
await put('README.md', readme);

if (check) {
  if (stale.length) {
    console.error(`Stale layer corpus files (run npm run corpus:layers):\n${stale.join('\n')}`);
    process.exit(1);
  }
  console.log('Layer corpus is up to date.');
}
