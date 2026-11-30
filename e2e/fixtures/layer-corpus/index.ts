// The layer corpus loader (M15-01, spike S35): the manifest of every file's
// layers, probes, markups and links, and the files' paths and bytes. Every
// M15 layer, link and off-page test reads its files here. The 500-page
// contract and the large drawing are built at test time into the OS temp
// folder (never committed).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { bigLayeredDrawing, layeredContract, type LayerFile } from './files.ts';

export type { LayerFile, LinkItem, ManifestLayer, MarkupItem, UserPt } from './files.ts';
export type { Probe } from './drawing.ts';
export { LAYER_PASSWORDS } from './files.ts';

export const LAYERS_DIR = fileURLToPath(
  new URL('../../../Synthetic PDF Corpus/layers/', import.meta.url),
);

export type ManifestFile = Omit<LayerFile, 'bytes'> & { size: number };

export interface LayersManifest {
  version: 1;
  generator: string;
  files: ManifestFile[];
  atTestTime: { file: string; title: string; how: string }[];
}

export const AT_TEST_TIME = [
  {
    file: '06_layered_contract_500_pages.pdf',
    title:
      '500-page layered contract (Body text, Redlines, Signature blocks, a never-print Draft watermark)',
    how: 'layeredContractPath() in e2e/fixtures/layer-corpus/index.ts',
  },
  {
    file: '07_large_layered_drawing_60mb.pdf',
    title:
      'A0 drawing, about 60 MB: the 12-layer plan, a Survey raster layer and a dense Services layer',
    how: 'bigDrawingPath() in e2e/fixtures/layer-corpus/index.ts',
  },
];

export function manifestOf(files: readonly LayerFile[]): LayersManifest {
  return {
    version: 1,
    generator: 'e2e/fixtures/layer-corpus (M15-01)',
    files: files.map(({ bytes, ...f }) => ({ ...f, size: bytes.length })),
    atTestTime: AT_TEST_TIME,
  };
}

export function layersManifest(): LayersManifest {
  return JSON.parse(
    readFileSync(join(LAYERS_DIR, 'LAYERS_MANIFEST.json'), 'utf8'),
  ) as LayersManifest;
}

export function layerFile(file: string): ManifestFile {
  const f = layersManifest().files.find((x) => x.file === file);
  if (!f) throw new Error(`no layer corpus file ${file}`);
  return f;
}

export const layerFilePath = (file: string): string => join(LAYERS_DIR, file);

export const layerFileBytes = (file: string): Uint8Array =>
  new Uint8Array(readFileSync(layerFilePath(file)));

const TEMP = join(tmpdir(), 'triya-layer-corpus');

function atTestTime(file: string, make: () => Uint8Array): string {
  const path = join(TEMP, file);
  if (!existsSync(path)) {
    mkdirSync(TEMP, { recursive: true });
    writeFileSync(path, make());
  }
  return path;
}

/** The 500-page layered contract (06), built once per machine into the temp folder. */
export const layeredContractPath = (): string =>
  atTestTime(AT_TEST_TIME[0]?.file ?? '06.pdf', () => layeredContract(500).bytes);

/** The large layered drawing (07, about 60 MB), built once per machine into the temp folder. */
export const bigDrawingPath = (): string =>
  atTestTime(AT_TEST_TIME[1]?.file ?? '07.pdf', () => bigLayeredDrawing(60).bytes);
