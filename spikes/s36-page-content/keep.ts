// Spike S36 (M15-02): what a page change keeps of the page's other Triya
// content. An import must not drop the page marks, and a page-marks update
// must not drop the imports (both live in the same Front stream).
import { PdfRef, PdfStream, isDict, type PdfDict } from '../../src/model/pdf/objects.ts';
import type { Edit } from './edit.ts';
import { readTriya, type MarkDrawing } from './pageContent.ts';

/** The opacity states the page's Triya resources already use (opacity × 1000 → state). */
export async function statesOnPage(e: Edit, page: PdfDict): Promise<Map<number, PdfRef>> {
  const out = new Map<number, PdfRef>();
  const res = await e.resolve(page.get('Resources'));
  const gs = isDict(res) ? await e.resolve(res.get('ExtGState')) : undefined;
  if (!isDict(gs)) return out;
  for (const [k, v] of gs) {
    if (!/^TrG\d+$/u.test(k) || !(v instanceof PdfRef)) continue;
    const d = await e.get(v);
    const ca = isDict(d) ? d.get('ca') : undefined;
    if (typeof ca === 'number') out.set(Math.round(ca * 1000), v);
  }
  return out;
}

/**
 * The page's current page marks, drawn as they are (an import must not drop
 * them). The spike keeps them by re-reading the Front stream's mark lines.
 */
export async function keepMarks(e: Edit, page: PdfDict): Promise<MarkDrawing[]> {
  const t = await readTriya(e, page);
  if (!t.marks.length || !t.front) return [];
  const s = await e.get(t.front);
  if (!(s instanceof PdfStream)) return [];
  const text = new TextDecoder('latin1').decode(
    await e.r.decode(s).catch(async () => inflate(s.raw)),
  );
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
  return t.marks.map((m) => {
    const tag = `/OC /TrL${String(m.layer.num)} BDC q `;
    const line = text.split('\n').find((l) => l.startsWith(tag)) ?? '';
    const ops = line.slice(tag.length, line.length - ' Q EMC'.length);
    const used = (mp: Map<string, PdfRef>) =>
      [...mp].filter(([k]) => ops.includes(`/${k} `)).map(([, v]) => v);
    return {
      id: m.id,
      layer: m.layer,
      kind: m.kind,
      ops,
      fonts: used(fonts),
      images: used(images),
      states: used(states),
    };
  });
}

async function inflate(raw: Uint8Array): Promise<Uint8Array> {
  const { inflateSync } = await import('node:zlib');
  return new Uint8Array(inflateSync(raw));
}

/** The opacity state for each import opacity the page already draws with. */
export async function keepImports(
  e: Edit,
  page: PdfDict,
): Promise<(opacity: number) => PdfRef | null> {
  const gs = await statesOnPage(e, page);
  return (o) => (o >= 1 ? null : (gs.get(Math.round(o * 1000)) ?? null));
}
