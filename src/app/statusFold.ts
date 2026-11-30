// The status bar's fold (M13-04, D-70): 0 = everything shown, 1 = the view modes
// folded into a menu, 2 = also the status toggles' words hidden (names stay). Pure.

export type Fold = 0 | 1 | 2;

/**
 * The next fold level for a bar whose parts take `need` at the `level` it shows now:
 * one more while that does not fit `room`, one less once the level below would fit.
 * `saves[level]` is the width folding into `level` saves, so the level below needs
 * `need + saves[level]` with the parts the bar has now: a part that has gone (a
 * finished save's words) no longer keeps the bar folded.
 */
export function nextFold(
  level: Fold,
  room: number,
  need: number,
  saves: readonly (number | undefined)[],
): Fold {
  if (need > room + 0.5 && level < 2) return (level + 1) as Fold;
  const saved = level > 0 ? saves[level] : undefined;
  if (saved !== undefined && need + saved <= room + 0.5) return (level - 1) as Fold;
  return level;
}

/** Widths of the parts a fold changes, each from when it was last shown. */
export interface FoldParts {
  /** The view-mode buttons (fold 0). */
  modes?: number | undefined;
  /** The one view-mode menu button (folds 1 and 2). */
  menu?: number | undefined;
  /** Each status toggle now in the bar: with its words (folds 0, 1), and without (2). */
  toggles: readonly { words?: number | undefined; icon?: number | undefined }[];
}

/**
 * What each fold level saves, from the parts it changes alone, so another part that
 * comes or goes at the same time can't skew it. Undefined while a part was never seen.
 * A toggle not yet seen without its words counts as no saving: at worst the bar
 * unfolds, measures it, and folds again once.
 */
export function foldSaves(parts: FoldParts): (number | undefined)[] {
  const one =
    parts.modes !== undefined && parts.menu !== undefined
      ? Math.max(0, parts.modes - parts.menu)
      : undefined;
  let two: number | undefined;
  for (const t of parts.toggles) {
    if (t.words === undefined || t.icon === undefined) continue;
    two = (two ?? 0) + Math.max(0, t.words - t.icon);
  }
  return [undefined, one, two];
}
