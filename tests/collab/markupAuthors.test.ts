// Original authors in Triya data (M15-04, D-88, ADR-036): kept in the page's
// /PieceInfo next to the measurements' entries, keyed by /NM, apart from /T.
import { describe, expect, it } from 'vitest';
import { entryToPdf, pageData, readItems } from '../../src/model/measureData';
import { readAuthors } from '../../src/model/markupAuthors';

const items = new Map([['m1', entryToPdf({ meta: { tool: 'length' }, fp: 'f' })]]);

describe('original authors in the page data', () => {
  it('are written next to the measurements and read back', () => {
    const authors = new Map([
      ['m1', 'Asha Rao'],
      ['c-2', 'Łukasz Żółw'],
    ]);
    const d = pageData(null, items, 'D:20261130000000Z', authors);
    expect(readItems(d.set.PieceInfo)).toEqual(items);
    expect(readAuthors(d.set.PieceInfo)).toEqual(authors);
  });

  it('a page with only authors keeps its Triya data', () => {
    const d = pageData(null, new Map(), 'D:1', new Map([['c', 'Ben']]));
    expect(readAuthors(d.set.PieceInfo).get('c')).toBe('Ben');
    expect(readItems(d.set.PieceInfo).size).toBe(0);
    expect(d.remove).toEqual([]);
  });

  it('writing measurements alone keeps no stale authors, and nothing left removes our entry', () => {
    const withAuthors = pageData(null, items, 'D:1', new Map([['m1', 'A']])).set.PieceInfo;
    expect(readAuthors(pageData(withAuthors, items, 'D:2').set.PieceInfo).size).toBe(0);
    expect(pageData(withAuthors, new Map(), 'D:2')).toEqual({ set: {}, remove: ['PieceInfo'] });
  });

  it("keeps keys of our own data this version does not write, and other applications' entries", () => {
    const file = {
      dict: {
        OtherApp: { dict: { Private: { text: 'theirs' } } },
        TriyaPDF: {
          dict: {
            Private: { dict: { V: 1, Content: { dict: { V: 1 } }, Items: { dict: {} } } },
          },
        },
      },
    };
    const d = pageData(file, new Map(), 'D:1', new Map([['c', 'Ben']]));
    const pi = d.set.PieceInfo as { dict: Record<string, { dict: Record<string, unknown> }> };
    expect(pi.dict.OtherApp).toEqual(file.dict.OtherApp);
    const priv = (pi.dict.TriyaPDF?.dict.Private as { dict: Record<string, unknown> }).dict;
    expect(priv.Content).toEqual({ dict: { V: 1 } });
    expect(readAuthors(d.set.PieceInfo).get('c')).toBe('Ben');
    // Kept data alone keeps the entry.
    expect(pageData(file, new Map(), 'D:1').remove).toEqual([]);
  });

  it('reads nothing from data of another version', () => {
    const pi = {
      dict: {
        TriyaPDF: {
          dict: { Private: { dict: { V: 2, Authors: { dict: { a: { text: 'x' } } } } } },
        },
      },
    };
    expect(readAuthors(pi).size).toBe(0);
    expect(readAuthors(null).size).toBe(0);
  });
});
