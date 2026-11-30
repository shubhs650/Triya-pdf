// What a change to a page's imports keeps of its page marks (M15-11; spike
// S36 keep.ts). Imports and page marks share the page's Front stream, which
// every change writes again: an import, a move or a delete draws the marks as
// they are, line for line, with the fonts, images and states they name
// (M15-12 writes each mark as one line `/OC /TrL<n> BDC q … Q EMC`).
import { PdfRef, isDict, type PdfDict } from '../../../model/pdf/objects';
import { latin1 } from '../../render/save/bytes';
import { readTriya, resName, type MarkDrawing } from './content';
import type { Edit } from './edit';

/** The page's page marks as drawn now. */
export async function keepMarks(e: Edit, page: PdfDict): Promise<MarkDrawing[]> {
  const t = await readTriya(e, page);
  if (!t.marks.length || !t.front) return [];
  const data = await e.data(t.front);
  if (!data) return [];
  const lines = latin1(data).split('\n');
  const res = await e.resolve(page.get('Resources'));
  const lookup = async (key: string, prefix: string): Promise<Map<string, PdfRef>> => {
    const d = isDict(res) ? await e.resolve(res.get(key)) : undefined;
    const out = new Map<string, PdfRef>();
    if (isDict(d))
      for (const [k, v] of d) if (k.startsWith(prefix) && v instanceof PdfRef) out.set(k, v);
    return out;
  };
  const fonts = await lookup('Font', 'TrF');
  const images = await lookup('XObject', 'TrI');
  const states = await lookup('ExtGState', 'TrG');
  const out: MarkDrawing[] = [];
  for (const m of t.marks) {
    const tag = `/OC /${resName('L', m.layer)} BDC q `;
    const line = lines.find((l) => l.startsWith(tag));
    if (!line?.endsWith(' Q EMC')) continue;
    const ops = line.slice(tag.length, line.length - ' Q EMC'.length);
    const used = (mp: Map<string, PdfRef>) =>
      [...mp].filter(([k]) => ops.includes(`/${k} `)).map(([, v]) => v);
    out.push({
      id: m.id,
      layer: m.layer,
      kind: m.kind,
      ops,
      fonts: used(fonts),
      images: used(images),
      states: used(states),
    });
  }
  return out;
}
