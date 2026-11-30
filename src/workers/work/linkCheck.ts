// Check links (M15-06, D-83): every link annotation of the document's current
// state (original + saved tail + live section), read by our own object layer,
// so a named destination that is not in the file can be named, and a link
// that runs a script or opens another file is told apart from one that does
// nothing. Nothing is followed and nothing is changed.
import {
  isDict,
  nameOf,
  PdfName,
  PdfRef,
  PdfString,
  type PdfDict,
  type PdfValue,
} from '../../model/pdf/objects';
import type { PdfReader } from '../../model/pdf/reader';
import { stableAnnotId } from '../shared/annotId';
import { DestResolver } from './outline';
import type { JobSlice } from './scheduler';

export type LinkProblemKind = 'missing-page' | 'missing-destination' | 'no-action';

export interface LinkProblem {
  page: number;
  /** The annotation's id as the plugin knows it (/NM, else its stable id). */
  id: string;
  problem: LinkProblemKind;
  /** The named destination that is not in the file. */
  name?: string;
}

export interface LinkCheck {
  /** Links checked. */
  links: number;
  problems: LinkProblem[];
  /** Links to another file or program: shown, never checked (the file is not here). */
  outside: number;
}

type Verdict = { problem: LinkProblemKind; name?: string } | 'ok' | 'outside';

/** A destination value (array, name, string): fine, a page that is not there, or a name that is not. */
async function destVerdict(dests: DestResolver, v: PdfValue | undefined): Promise<Verdict> {
  const named = v instanceof PdfName ? v.name : v instanceof PdfString ? v.text() : null;
  const d = await dests.destination(v);
  if (!d)
    return named !== null
      ? { problem: 'missing-destination', name: named }
      : { problem: 'missing-page' };
  return d.pageIndex < 0 ? { problem: 'missing-page' } : 'ok';
}

async function verdictOf(reader: PdfReader, dests: DestResolver, link: PdfDict): Promise<Verdict> {
  if (link.has('Dest')) return destVerdict(dests, link.get('Dest'));
  const a = await reader.resolve(link.get('A'));
  if (!isDict(a)) return { problem: 'no-action' };
  switch (nameOf(a.get('S'))) {
    case 'GoTo':
      return destVerdict(dests, await reader.resolve(a.get('D')));
    case 'GoToR':
    case 'Launch':
    case 'GoToE':
      return 'outside';
    default:
      // A web address, a script (never run) or another action: nothing to check here.
      return 'ok';
  }
}

const idOf = (d: PdfDict, ref: PdfValue, page: number, index: number): string => {
  const nm = d.get('NM');
  if (nm instanceof PdfString && nm.text()) return nm.text();
  return stableAnnotId(ref instanceof PdfRef ? ref.num : 0, page, index);
};

export async function checkLinks(
  reader: PdfReader,
  slice: JobSlice,
  progress: (p: { done: number; total: number }) => void,
): Promise<LinkCheck> {
  const dests = new DestResolver(reader);
  const pages = await reader.pages();
  const out: LinkCheck = { links: 0, problems: [], outside: 0 };
  for (const [page, p] of pages.entries()) {
    await slice.checkpoint();
    const annots = await reader.resolve(p.dict.get('Annots'));
    if (Array.isArray(annots))
      for (const [index, ref] of annots.entries()) {
        const d = await reader.resolve(ref);
        if (!isDict(d) || nameOf(d.get('Subtype')) !== 'Link') continue;
        out.links++;
        const v = await verdictOf(reader, dests, d);
        if (v === 'outside') out.outside++;
        else if (v !== 'ok') out.problems.push({ page, id: idOf(d, ref, page, index), ...v });
      }
    progress({ done: page + 1, total: pages.length });
  }
  return out;
}
