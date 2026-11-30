// Our own layers in a document's /OCProperties (M15-12 page marks, M15-11
// imports; ADR-036 Amendment 2 decisions 4 and 5), keeping every group, order
// entry and state that is there already (the drawing's own layers, markup
// layers).
//
// Print only and screen only (S36 finding 1): PDFium applies a group's /Usage
// before /D, so a /View /ViewState written there would win over the layer
// switch. Screen only is /Print /PrintState /OFF only (on screen the group
// follows /D and stays switchable); print only is /Print ON with /View OFF
// (never on screen). Both get /AS entries in /D, never /View /ViewState /ON.
import {
  D,
  N,
  PdfRef,
  PdfString,
  isDict,
  nameOf,
  type PdfDict,
  type PdfValue,
} from '../../../model/pdf/objects';
import type { MarkUsage } from '../../../model/pageMarks';
import { catalog, dictCopy, type Edit } from './edit';

/** A group's dictionary with `usage` (other keys of `base` kept). */
export function groupDict(name: string, usage: MarkUsage, base?: PdfDict): PdfDict {
  const d: PdfDict = new Map(base ?? []);
  d.set('Type', N('OCG'));
  if (!d.has('Name')) d.set('Name', PdfString.of(name));
  if (usage === 'screen') d.set('Usage', D({ Print: D({ PrintState: N('OFF') }) }));
  else if (usage === 'print')
    d.set('Usage', D({ Print: D({ PrintState: N('ON') }), View: D({ ViewState: N('OFF') }) }));
  else d.delete('Usage');
  return d;
}

const arrayOf = async (e: Edit, v: PdfValue | undefined): Promise<PdfValue[]> => {
  const a = await e.resolve(v);
  return Array.isArray(a) ? [...a] : [];
};

const isOurs = (v: PdfValue, nums: ReadonlySet<number>): boolean =>
  v instanceof PdfRef && nums.has(v.num);

/** /Order without `nums` at any depth; a heading (a label first) left with no group goes too. */
function orderWithout(order: readonly PdfValue[], nums: ReadonlySet<number>): PdfValue[] {
  const out: PdfValue[] = [];
  for (const v of order) {
    if (isOurs(v, nums)) continue;
    if (Array.isArray(v)) {
      const inner = orderWithout(v, nums);
      const hasGroup = inner.some((x) => x instanceof PdfRef || Array.isArray(x));
      if (hasGroup) out.push(inner);
      continue;
    }
    out.push(v);
  }
  return out;
}

export interface OurGroup {
  ref: PdfRef;
  usage: MarkUsage;
}

/**
 * Our layers as `groups` say, under one heading `heading` at the end of /D
 * /Order: new ones are added (shown), every one's usage and /AS entries are
 * written again, and `removed` go from /OCGs, /Order, /ON, /OFF, /Locked and
 * /AS. Writes the object that holds /OCProperties (itself when indirect, else
 * the catalog through the edit, so other catalog changes compose).
 */
export async function setGroups(
  e: Edit,
  groups: readonly OurGroup[],
  removed: readonly number[],
  heading: string,
): Promise<void> {
  const cat = await catalog(e);
  const ocpVal = cat.dict.get('OCProperties');
  if (!groups.length && !isDict(await e.resolve(ocpVal))) return;
  const ocp = await dictCopy(e, ocpVal);
  const all = new Set([...groups.map((g) => g.ref.num), ...removed]);
  const gone = new Set(removed);
  const ocgsBefore = await arrayOf(e, ocp.get('OCGs'));
  const had = new Set(ocgsBefore.filter((v): v is PdfRef => v instanceof PdfRef).map((v) => v.num));
  const ocgs = ocgsBefore.filter((v) => !isOurs(v, gone));
  for (const g of groups) if (!had.has(g.ref.num)) ocgs.push(g.ref);
  if (ocgs.length === 0) {
    // Only our layers were there, and they are all gone.
    cat.dict.delete('OCProperties');
    e.put(cat.ref.num, cat.dict);
    return;
  }
  ocp.set('OCGs', ocgs);
  const dVal = ocp.get('D');
  const d = await dictCopy(e, dVal);
  if (!d.has('Name')) d.set('Name', PdfString.of('Default'));
  // A file with layers but no /Order lists its groups in /OCGs order: keep them listed.
  let order = await arrayOf(e, d.get('Order'));
  if (!d.has('Order')) order = ocgsBefore.filter((v) => !isOurs(v, all));
  order = orderWithout(order, all);
  if (groups.length) order.push([PdfString.of(heading), ...groups.map((g) => g.ref)]);
  d.set('Order', order);
  const baseOff = nameOf(d.get('BaseState')) === 'OFF';
  for (const key of ['ON', 'OFF', 'Locked']) {
    const list = (await arrayOf(e, d.get(key))).filter((v) => !isOurs(v, gone));
    if (key === (baseOff ? 'ON' : 'OFF') && baseOff)
      for (const g of groups) if (!had.has(g.ref.num)) list.push(g.ref);
    if (list.length) d.set(key, list);
    else d.delete(key);
  }
  // /AS: ours written again from their usage.
  const as: PdfValue[] = [];
  for (const u of await arrayOf(e, d.get('AS'))) {
    const v = await e.resolve(u);
    if (!isDict(v)) continue;
    const list = (await arrayOf(e, v.get('OCGs'))).filter((x) => !isOurs(x, all));
    if (list.length) as.push(new Map([...v, ['OCGs', list]]));
  }
  const printUse = groups.filter((g) => g.usage !== 'both').map((g) => g.ref);
  const viewUse = groups.filter((g) => g.usage === 'print').map((g) => g.ref);
  if (viewUse.length) as.push(D({ Event: N('View'), OCGs: viewUse, Category: [N('View')] }));
  if (printUse.length) as.push(D({ Event: N('Print'), OCGs: printUse, Category: [N('Print')] }));
  if (as.length) d.set('AS', as);
  else d.delete('AS');
  if (dVal instanceof PdfRef) e.put(dVal.num, d);
  else ocp.set('D', d);
  if (ocpVal instanceof PdfRef) e.put(ocpVal.num, ocp);
  else {
    cat.dict.set('OCProperties', ocp);
    e.put(cat.ref.num, cat.dict);
  }
}
