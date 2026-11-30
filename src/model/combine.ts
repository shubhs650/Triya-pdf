// Combine Files (M15-09, D-84, ADR-036 decision 5): the rules the dialog and
// the Work worker share. Pure.
//
// - Options: keep or drop bookmarks (one per file, with the file's own
//   bookmarks under it), comments (every markup, measurements too) and form
//   fields. Links always stay.
// - Form fields: a top-level field name that an earlier file already uses is
//   renamed `name` → `name_2` (then `_3`, …), so the two fields stay apart
//   (fields with one name share one value). The dialog lists the renames
//   before the files are combined.

export interface CombineOptions {
  /** One bookmark per file, with the file's own bookmarks under it. */
  bookmarks: boolean;
  /** Comments and measurements (every markup but links and form fields). */
  comments: boolean;
  /** Form fields (their widgets and the field tree). */
  fields: boolean;
}

export const COMBINE_DEFAULTS: CombineOptions = { bookmarks: true, comments: true, fields: true };

/** At most this many sources in one combine. */
export const COMBINE_MAX_SOURCES = 500;

export interface FieldRename {
  /** The part (0-based, in the combined order). */
  part: number;
  from: string;
  to: string;
}

/**
 * The renames that keep each part's top-level field names apart from every
 * earlier part's (`names[i]`: part i's top-level field names, in order).
 * Names repeated inside one part are that file's own and stay as they are; a
 * new name is free in the earlier parts and in this part.
 */
export function fieldRenames(names: readonly (readonly string[])[]): FieldRename[] {
  const taken = new Set<string>();
  const out: FieldRename[] = [];
  names.forEach((list, part) => {
    const own = new Set(list);
    const renamed = new Map<string, string>();
    for (const name of own) {
      if (name === '' || !taken.has(name)) continue;
      let k = 2;
      while (taken.has(`${name}_${String(k)}`) || own.has(`${name}_${String(k)}`)) k++;
      const to = `${name}_${String(k)}`;
      renamed.set(name, to);
      out.push({ part, from: name, to });
    }
    for (const name of own) taken.add(renamed.get(name) ?? name);
  });
  return out;
}

/** A file's name without its extension (a bookmark title, a layer heading). */
export const baseName = (name: string): string =>
  name.replace(/\.(pdf|jpe?g|png)$/iu, '').trim() || name;
