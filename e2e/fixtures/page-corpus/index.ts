// The page corpus loader (M15-02, spike S36, D-82, D-86): the manifest and the
// files' paths. Import as layer, Page Marks and Sheet names tests read them here.

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { PageFile } from './sheets.ts';

export type { Box, LayerInfo, PageFile, PageInfo } from './sheets.ts';
export { LABELS_05, LABELS_10, bigSet, logoPixels, titleBoxes } from './sheets.ts';

export const PAGES_DIR = fileURLToPath(
  new URL('../../../Synthetic PDF Corpus/pages/', import.meta.url),
);

export interface PagesManifest {
  version: 1;
  generator: string;
  files: Omit<PageFile, 'bytes'>[];
}

export function manifestOf(files: readonly PageFile[]): PagesManifest {
  return {
    version: 1,
    generator: 'e2e/fixtures/page-corpus (M15-02)',
    files: files.map((f) => {
      const rest: Partial<PageFile> = { ...f };
      delete rest.bytes;
      return rest as Omit<PageFile, 'bytes'>;
    }),
  };
}

export function pagesManifest(): PagesManifest {
  return JSON.parse(readFileSync(join(PAGES_DIR, 'PAGES_MANIFEST.json'), 'utf8')) as PagesManifest;
}

export const pagePath = (file: string): string => join(PAGES_DIR, file);
export const pageBytes = (file: string): Uint8Array => new Uint8Array(readFileSync(pagePath(file)));
