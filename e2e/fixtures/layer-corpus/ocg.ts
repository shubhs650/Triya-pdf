// Optional content ("layers") for the layer corpus (M15-01, spike S35, D-80,
// D-81): the groups, the default configuration and the marked content that
// puts page content on a layer. Written as CAD exporters write them (ISO
// 32000-1 §8.11): every group in /OCGs, the panel tree in /D /Order (a nested
// array follows the layer it belongs to; an array that starts with a string is
// a heading that is not a layer), /D /Locked for a locked switch, /Usage plus
// an automatic state (/AS) for print and view states.

import { pdfString, type PdfWriter } from '../comparison-corpus/pdf.ts';

export type Rgb = readonly [number, number, number];

export interface LayerSpec {
  /** Short key, used for /Properties names and in the manifest. */
  key: string;
  name: string;
  /** Shown in the default configuration. */
  on: boolean;
  /** "never": not printed (/Usage /Print /PrintState /OFF); "only": printed, not shown on screen. */
  print?: 'never' | 'only';
  locked?: boolean;
  /** What the layer draws, for the manifest and the README. */
  draws: string;
  /** The layer's ink colour (also its legend swatch). */
  color: Rgb;
  children?: LayerSpec[];
}

/** A heading in the panel tree (a label, not a layer) with its layers below. */
export interface HeadingSpec {
  heading: string;
  layers: LayerSpec[];
}

export type TreeItem = LayerSpec | HeadingSpec;

export const isHeading = (t: TreeItem): t is HeadingSpec => 'heading' in t;

export interface WrittenLayer extends Omit<LayerSpec, 'children'> {
  /** Object number of the group (the app's `Layer.id`). */
  id: number;
  /** The parent layer's key (nested in /Order), or the heading it sits under. */
  parent?: string;
  heading?: string;
  /** The resource name used in content streams (`/OC /<res> BDC`). */
  res: string;
}

/** Every layer of a tree, depth first, in panel order. */
export function flatLayers(tree: readonly TreeItem[]): LayerSpec[] {
  const out: LayerSpec[] = [];
  const walk = (l: LayerSpec): void => {
    out.push(l);
    for (const c of l.children ?? []) walk(c);
  };
  for (const t of tree) {
    if (isHeading(t)) t.layers.forEach(walk);
    else walk(t);
  }
  return out;
}

const usageOf = (l: LayerSpec): string => {
  if (l.print === 'never')
    return ' /Usage << /Print << /PrintState /OFF >> /View << /ViewState /ON >> >>';
  if (l.print === 'only')
    return ' /Usage << /Print << /PrintState /ON >> /View << /ViewState /OFF >> >>';
  return '';
};

/** Layer groups of one document, written into its PdfWriter. */
export class LayerSet {
  readonly layers: WrittenLayer[] = [];
  private readonly tree: readonly TreeItem[];
  /** How a default configuration lists the states: /BaseState /ON with /OFF (usual) or the reverse. */
  private readonly baseOff: boolean;

  constructor(w: PdfWriter, tree: readonly TreeItem[], opts: { baseOff?: boolean } = {}) {
    this.tree = tree;
    this.baseOff = opts.baseOff ?? false;
    const add = (l: LayerSpec, parent?: string, heading?: string): void => {
      const id = w.add(`<< /Type /OCG /Name ${pdfString(l.name)} /Intent /View${usageOf(l)} >>`);
      const rest: Omit<LayerSpec, 'children'> & { children?: unknown } = { ...l };
      delete rest.children;
      this.layers.push({
        ...rest,
        id,
        res: `OC${l.key}`,
        ...(parent ? { parent } : {}),
        ...(heading ? { heading } : {}),
      });
      for (const c of l.children ?? []) add(c, l.key, heading);
    };
    for (const t of tree) {
      if (isHeading(t)) for (const l of t.layers) add(l, undefined, t.heading);
      else add(t);
    }
  }

  layer(key: string): WrittenLayer {
    const l = this.layers.find((x) => x.key === key);
    if (!l) throw new Error(`no layer ${key}`);
    return l;
  }

  /** `/Properties << … >>` for a page's resources. */
  properties(): string {
    return `/Properties << ${this.layers.map((l) => `/${l.res} ${String(l.id)} 0 R`).join(' ')} >>`;
  }

  /** Content on a layer: `/OC /<res> BDC … EMC`. */
  wrap(key: string, content: string): string {
    return `/OC /${this.layer(key).res} BDC\n${content}\nEMC`;
  }

  private ref(key: string): string {
    return `${String(this.layer(key).id)} 0 R`;
  }

  private order(items: readonly TreeItem[]): string {
    const one = (l: LayerSpec): string =>
      l.children?.length
        ? `${this.ref(l.key)} [${l.children.map(one).join(' ')}]`
        : this.ref(l.key);
    return items
      .map((t) =>
        isHeading(t) ? `[${pdfString(t.heading)} ${t.layers.map(one).join(' ')}]` : one(t),
      )
      .join(' ');
  }

  /** The catalog's `/OCProperties << … >>`. */
  ocProperties(): string {
    const all = this.layers.map((l) => this.ref(l.key)).join(' ');
    const states = this.baseOff
      ? `/BaseState /OFF /ON [${this.layers
          .filter((l) => l.on)
          .map((l) => this.ref(l.key))
          .join(' ')}]`
      : `/BaseState /ON /OFF [${this.layers
          .filter((l) => !l.on)
          .map((l) => this.ref(l.key))
          .join(' ')}]`;
    const locked = this.layers.filter((l) => l.locked);
    const used = this.layers.filter((l) => l.print);
    // The automatic states make /Usage count: on print, PrintState; on screen, ViewState.
    const as = used.length
      ? ` /AS [<< /Event /Print /OCGs [${used.map((l) => this.ref(l.key)).join(' ')}] /Category [/Print] >> << /Event /View /OCGs [${used.map((l) => this.ref(l.key)).join(' ')}] /Category [/View] >>]`
      : '';
    return `/OCProperties << /OCGs [${all}] /D << /Name (Default) /Creator (Triya PDF corpus generator) ${states} /Order [${this.order(this.tree)}]${
      locked.length ? ` /Locked [${locked.map((l) => this.ref(l.key)).join(' ')}]` : ''
    }${as} /ListMode /AllPages >> >>`;
  }
}
