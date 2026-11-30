// Spike S36 (M15-02, D-81, D-82, D-86): new optional content groups joined to
// a document's /OCProperties, keeping every group, order entry and state that
// is there already (a drawing's own layers, M15-01's markup layers).
//
// Print only / screen only (page marks): the group carries /Usage << /Print
// << /PrintState … >> /View << /ViewState … >> >> and the default
// configuration gets /AS entries for the View and Print events naming it, the
// way ISO 32000-1 §8.11.4.4 asks for usage to be applied automatically. A
// viewer without /AS support shows the group as /D says (on).
import {
  D,
  N,
  PdfRef,
  PdfString,
  isDict,
  nameOf,
  type PdfDict,
  type PdfValue,
} from '../../src/model/pdf/objects.ts';
import { catalog, dictCopy, type Edit } from './edit.ts';

export type Usage = 'both' | 'print' | 'screen';

export interface NewGroup {
  ref: PdfRef;
  /** Shown in the default configuration (/D). */
  on: boolean;
  usage?: Usage;
  /** Locked in the default configuration (/D /Locked). */
  locked?: boolean;
}

/**
 * An optional content group dictionary. Usage (S36 finding): PDFium reads a
 * group's /Usage before /D, so a /View /ViewState written there wins over the
 * layer switch on screen in Chrome, Edge and the app. Screen only therefore
 * writes only /Print /PrintState /OFF (on screen the group follows /D and stays
 * switchable); print only writes /Print ON and /View OFF (never on screen).
 */
export function groupDict(name: string, usage: Usage = 'both'): PdfDict {
  const d: PdfDict = D({ Type: N('OCG'), Name: PdfString.of(name) });
  if (usage === 'screen') d.set('Usage', D({ Print: D({ PrintState: N('OFF') }) }));
  if (usage === 'print')
    d.set('Usage', D({ Print: D({ PrintState: N('ON') }), View: D({ ViewState: N('OFF') }) }));
  return d;
}

const arrayOf = async (e: Edit, v: PdfValue | undefined): Promise<PdfValue[]> => {
  const a = await e.resolve(v);
  return Array.isArray(a) ? [...a] : [];
};

/**
 * Adds `groups` to the document's optional content, and `order` (refs, nested
 * arrays and label strings, as /Order holds them) to the end of /D /Order.
 * Writes the object that holds /OCProperties: itself when indirect, else the
 * catalog (through the edit, so other catalog changes in it compose).
 */
export async function addGroups(
  e: Edit,
  groups: readonly NewGroup[],
  order: readonly PdfValue[],
): Promise<void> {
  const cat = await catalog(e);
  const ocpVal = cat.dict.get('OCProperties');
  const ocp = await dictCopy(e, ocpVal);
  const ocgs = await arrayOf(e, ocp.get('OCGs'));
  ocgs.push(...groups.map((g) => g.ref));
  ocp.set('OCGs', ocgs);
  const dVal = ocp.get('D');
  const d = await dictCopy(e, dVal);
  if (!d.has('Name')) d.set('Name', PdfString.of('Default'));
  const ord = await arrayOf(e, d.get('Order'));
  // A file with layers but no /Order lists its groups in /OCGs order: keep them listed.
  if (ord.length === 0 && ocgs.length > groups.length)
    ord.push(...ocgs.slice(0, ocgs.length - groups.length));
  ord.push(...order);
  d.set('Order', ord);
  const baseOff = nameOf(d.get('BaseState')) === 'OFF';
  const listKey = baseOff ? 'ON' : 'OFF';
  const list = await arrayOf(e, d.get(listKey));
  for (const g of groups) if (g.on === baseOff) list.push(g.ref);
  if (list.length) d.set(listKey, list);
  const locked = groups.filter((g) => g.locked).map((g) => g.ref);
  if (locked.length) d.set('Locked', [...(await arrayOf(e, d.get('Locked'))), ...locked]);
  const usage = groups.filter((g) => g.usage && g.usage !== 'both').map((g) => g.ref);
  if (usage.length) {
    const as = await arrayOf(e, d.get('AS'));
    const view = groups.filter((g) => g.usage === 'print').map((g) => g.ref);
    if (view.length) as.push(D({ Event: N('View'), OCGs: view, Category: [N('View')] }));
    as.push(D({ Event: N('Print'), OCGs: usage, Category: [N('Print')] }));
    d.set('AS', as);
  }
  if (dVal instanceof PdfRef) e.put(dVal.num, d);
  else ocp.set('D', d);
  if (ocpVal instanceof PdfRef) e.put(ocpVal.num, ocp);
  else {
    cat.dict.set('OCProperties', ocp);
    e.put(cat.ref.num, cat.dict);
  }
}

/** Each group's object number → its source /Order structure, for the sub-layers of an import. */
export async function sourceOrder(
  readOf: (v: PdfValue | undefined) => Promise<PdfValue | undefined>,
  catalogDict: PdfDict,
): Promise<{ order: PdfValue[]; off: Set<number>; all: number[] }> {
  const ocp = await readOf(catalogDict.get('OCProperties'));
  if (!isDict(ocp)) return { order: [], off: new Set(), all: [] };
  const d = await readOf(ocp.get('D'));
  const order = isDict(d) ? await readOf(d.get('Order')) : undefined;
  const ocgs = await readOf(ocp.get('OCGs'));
  const all = (Array.isArray(ocgs) ? ocgs : [])
    .filter((x): x is PdfRef => x instanceof PdfRef)
    .map((x) => x.num);
  const nums = async (k: string): Promise<Set<number>> => {
    const v = isDict(d) ? await readOf(d.get(k)) : undefined;
    return new Set(
      (Array.isArray(v) ? v : []).filter((x): x is PdfRef => x instanceof PdfRef).map((x) => x.num),
    );
  };
  const baseOff = isDict(d) && nameOf(d.get('BaseState')) === 'OFF';
  const on = await nums('ON');
  const offList = await nums('OFF');
  const off = new Set(all.filter((n) => (baseOff ? !on.has(n) : offList.has(n))));
  return { order: Array.isArray(order) ? order : [], off, all };
}

/**
 * The source's /Order with its groups mapped to their copies (groups the
 * import does not use are left out, empty nested lists dropped), then any
 * copied group the order did not list.
 */
export function mapOrder(
  order: readonly PdfValue[],
  map: ReadonlyMap<number, number>,
  all: readonly number[],
): PdfValue[] {
  const seen = new Set<number>();
  const walk = (a: readonly PdfValue[]): PdfValue[] => {
    const out: PdfValue[] = [];
    for (const x of a) {
      if (x instanceof PdfRef) {
        const m = map.get(x.num);
        if (m !== undefined) {
          out.push(new PdfRef(m));
          seen.add(x.num);
        }
      } else if (Array.isArray(x)) {
        const inner = walk(x);
        if (inner.some((v) => v instanceof PdfRef || Array.isArray(v))) out.push(inner);
      } else if (x instanceof PdfString) out.push(x);
    }
    return out;
  };
  const out = walk(order);
  for (const n of all) {
    const m = map.get(n);
    if (m !== undefined && !seen.has(n)) out.push(new PdfRef(m));
  }
  for (const [src, m] of map) if (!seen.has(src) && !all.includes(src)) out.push(new PdfRef(m));
  return out;
}
