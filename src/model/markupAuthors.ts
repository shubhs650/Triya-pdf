// Original authors of markups (M15-04, D-88, ADR-036): the person who made a
// markup, kept in Triya data apart from the editable /T (which anyone can
// change in the Properties pane, and other editors may rewrite). Set once,
// when Triya PDF first records a markup, and never changed by Triya PDF:
//
//   page /PieceInfo << /TriyaPDF << /Private << … /Authors << /<NM> (name) … >> >> >> >>
//
// next to the measurements' /Items (model/measureData.ts `pageData` writes both). The
// first record is the markup's /T at that moment: the profile name for a
// markup drawn here; the /T it came with for one pasted or imported; the /T
// read from the file for a markup another editor made, recorded on its first
// change here. A markup Triya PDF never touched has no entry, and its /T
// stands in for it.
// Pure; values are the wire form (PdfJson) the object layer stages.
import { APP_KEY, textOf } from './measureData';
import type { PdfJson } from './pdf/wire';

type Dict = Record<string, PdfJson>;

const dictOf = (j: PdfJson | undefined): Dict | null =>
  j && typeof j === 'object' && !Array.isArray(j) && 'dict' in j ? j.dict : null;

/** The page's original authors by /NM, as read. */
export function readAuthors(pieceInfo: PdfJson | undefined): Map<string, string> {
  const out = new Map<string, string>();
  const priv = dictOf(dictOf(dictOf(pieceInfo)?.[APP_KEY])?.['Private']);
  if (priv?.['V'] !== 1) return out;
  const authors = dictOf(priv['Authors']);
  if (!authors) return out;
  for (const [nm, v] of Object.entries(authors)) {
    const name = textOf(v);
    if (name !== undefined) out.set(nm, name);
  }
  return out;
}
