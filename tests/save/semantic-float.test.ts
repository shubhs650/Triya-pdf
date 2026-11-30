// The semantic save's number rule (M15-10, ADR-036 Amendment 2 decision 7):
// PDFium writes reals as float32, so a page box read back as 1190.55103 is
// the 1190.551 the file holds, and the page is not written again.
import { describe, expect, it } from 'vitest';
import { sameValue } from '../../src/workers/render/save/semantic';
import { D } from '../../src/model/pdf/objects';

describe('sameValue on reals', () => {
  it('treats a float32 round trip as equal', () => {
    expect(sameValue(1190.551, 1190.55103)).toBe(true);
    expect(sameValue(841.89, 841.890015)).toBe(true);
    expect(
      sameValue(
        D({ MediaBox: [0, 0, 1190.551, 841.89] }),
        D({ MediaBox: [0, 0, 1190.55103, 841.890015] }),
      ),
    ).toBe(true);
  });
  it('still tells different numbers apart', () => {
    expect(sameValue(1190.551, 1190.56)).toBe(false);
    expect(sameValue(0.5, 0.5001)).toBe(false);
    expect(sameValue(1, 2)).toBe(false);
  });
});
