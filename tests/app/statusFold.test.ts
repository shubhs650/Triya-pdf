import { describe, expect, it } from 'vitest';
import { foldSaves, nextFold } from '../../src/app/statusFold';

// The status bar's fold (M13-04, D-70): view modes fold into a menu before any
// status toggle loses its words; it unfolds once the wider level fits again, with
// the parts the bar has now.

describe('nextFold', () => {
  it('stays unfolded while everything fits', () => {
    expect(nextFold(0, 500, 480, [])).toBe(0);
    expect(nextFold(0, 500, 500, [])).toBe(0);
  });

  it('folds the view modes first, then the words, one level at a time', () => {
    expect(nextFold(0, 400, 480, [])).toBe(1);
    expect(nextFold(1, 400, 420, [undefined, 60])).toBe(2);
    expect(nextFold(1, 430, 420, [undefined, 60])).toBe(1);
  });

  it('never folds past the words', () => {
    expect(nextFold(2, 100, 300, [undefined, 60, 120])).toBe(2);
  });

  it('unfolds when the level below would fit the room it has now', () => {
    expect(nextFold(2, 425, 300, [undefined, 60, 120])).toBe(1);
    expect(nextFold(1, 480, 420, [undefined, 60])).toBe(0);
    expect(nextFold(1, 479, 420, [undefined, 60])).toBe(1);
  });

  it('unfolds once a part that made it fold is gone, at the same room', () => {
    // Folded while a save's words were shown (480 + 90 > 520) …
    expect(nextFold(0, 520, 570, [])).toBe(1);
    // … the words are gone: 420 + 60 fits again.
    expect(nextFold(1, 520, 420, [undefined, 60])).toBe(0);
  });

  it('a level not measured yet is left alone', () => {
    expect(nextFold(1, 2000, 420, [])).toBe(1);
  });
});

describe('foldSaves', () => {
  it('is what each fold saves, from the parts it changes alone', () => {
    expect(
      foldSaves({
        modes: 110,
        menu: 32,
        toggles: [
          { words: 120, icon: 32 },
          { words: 150, icon: 32 },
        ],
      }),
    ).toEqual([undefined, 78, 206]);
  });

  it('is unknown while a part was never seen', () => {
    expect(foldSaves({ modes: 110, toggles: [{ words: 120 }] })).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('counts a toggle not yet seen without its words as no saving', () => {
    expect(
      foldSaves({ menu: 32, modes: 110, toggles: [{ words: 120, icon: 32 }, { words: 150 }] }),
    ).toEqual([undefined, 78, 88]);
  });
});
