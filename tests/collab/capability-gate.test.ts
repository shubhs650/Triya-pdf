import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

// M15-04 (D-88, ADR-036): the UI asks one gate, the document's capability
// switches (src/app/store/capabilities.ts, `requires` on commands), never the
// permission flags directly. The workers enforce the flags themselves, and the
// Security info shows them as they are.
const ALLOWED = ['src/model/', 'src/workers/', 'src/features/protect/SecurityInfo.tsx'];

function sources(dir: string): string[] {
  const out: string[] = [];
  for (const name of readdirSync(dir)) {
    const path = join(dir, name);
    if (statSync(path).isDirectory()) out.push(...sources(path));
    else if (/\.(ts|tsx)$/.test(name)) out.push(path.replace(/\\/g, '/'));
  }
  return out;
}

describe('one capability gate in the UI (D-88)', () => {
  it('no UI code checks the permission flags itself', () => {
    const hits = sources('src')
      .filter((f) => !ALLOWED.some((a) => f.startsWith(a)))
      .filter((f) => /\ballows\(/.test(readFileSync(f, 'utf8')));
    expect(hits).toEqual([]);
  });
});
