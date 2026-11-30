// The layered CAD-style plan of the layer corpus (M15-01, D-80): a small
// building on an A2 sheet (or any sheet, scaled), drawn on twelve layers in
// the way CAD programs export them (nested layers mark their content with the
// child group only). Every layer also draws a filled swatch in the legend, so a
// test can tell from one pixel whether the layer is shown (the probe).

import { Canvas } from '../comparison-corpus/canvas.ts';
import { MM } from '../comparison-corpus/pdf.ts';
import { frame, titleBlock, type Sheet } from '../comparison-corpus/sheet.ts';
import type { LayerSet, LayerSpec, Rgb, TreeItem } from './ocg.ts';

/** A point in PDF user space (points, origin bottom-left), rounded to 0.001. */
export type UserPt = [number, number];

const r3 = (n: number): number => Math.round(n * 1000) / 1000;
export const user = (x: number, y: number): UserPt => [r3(x * MM), r3(y * MM)];

/** The plan's twelve layers: eight at the top, two of them with two sub-layers. */
export function planLayers(): LayerSpec[] {
  return [
    {
      key: 'grid',
      name: 'Grid',
      on: true,
      color: [0.55, 0.55, 0.55],
      draws: 'Structural grid lines and grid bubbles A–I, 1–5',
    },
    {
      key: 'walls',
      name: 'Walls',
      on: true,
      color: [0, 0, 0],
      draws: 'Outer and inner walls (double lines)',
    },
    {
      key: 'piping',
      name: 'Piping',
      on: true,
      color: [0.55, 0.3, 0.1],
      draws: 'Pipe supports (brown squares)',
      children: [
        {
          key: 'hot',
          name: 'Hot water',
          on: true,
          color: [0.85, 0.1, 0.1],
          draws: 'Hot water run (red)',
        },
        {
          key: 'cold',
          name: 'Cold water',
          on: true,
          color: [0.1, 0.3, 0.9],
          draws: 'Cold water run (blue)',
        },
      ],
    },
    {
      key: 'elec',
      name: 'Electrical',
      on: true,
      color: [0.95, 0.55, 0],
      draws: 'Distribution board (orange box)',
      children: [
        {
          key: 'light',
          name: 'Lighting',
          on: true,
          color: [0.7, 0.6, 0],
          draws: 'Light fittings (circles with a cross)',
        },
        { key: 'power', name: 'Power', on: true, color: [0.8, 0, 0.6], draws: 'Sockets (magenta)' },
      ],
    },
    { key: 'text', name: 'Text', on: true, color: [0, 0.4, 0.4], draws: 'Room names (real text)' },
    {
      key: 'dims',
      name: 'Dimensions',
      on: true,
      color: [0, 0.6, 0.2],
      draws: 'Dimension lines and values (green)',
    },
    {
      key: 'vports',
      name: 'Viewport frames (no print)',
      on: true,
      print: 'never',
      color: [0, 0.7, 0.8],
      draws: 'Dashed viewport frame and its label; never printed (/Usage /Print /PrintState /OFF)',
    },
    {
      key: 'title',
      name: 'Title block (locked)',
      on: true,
      locked: true,
      color: [0.25, 0.25, 0.25],
      draws: 'Sheet border, zone grid and title block; its switch is locked (/D /Locked)',
    },
  ];
}

/** A copy of a layer tree with some layers' default states changed. */
export function withStates(tree: readonly LayerSpec[], off: ReadonlySet<string>): LayerSpec[] {
  const map = (l: LayerSpec): LayerSpec => ({
    ...l,
    on: off.has(l.key) ? false : l.on,
    ...(l.children ? { children: l.children.map(map) } : {}),
  });
  return tree.map(map);
}

export interface Probe {
  /** Layer key, or "" for the content on no layer. */
  layer: string;
  /** Centre of the layer's legend swatch, user space. */
  at: UserPt;
  color: Rgb;
}

export interface PlanDrawing {
  content: string;
  probes: Probe[];
}

const rgbOps = (c: Canvas, col: Rgb): Canvas => c.strokeRgb(...col).fillRgb(...col);

/**
 * The plan on `sheet`: every layer of `tree` that the plan knows (by key),
 * wrapped in its marked content. `legendTitle` heads the legend.
 */
export function drawPlan(
  set: LayerSet,
  tree: readonly TreeItem[],
  sheet: Sheet,
  opts: { drawingNo: string; title: [string, string]; sheetNo?: string },
): PlanDrawing {
  // The plan is laid out for A2 (594 × 420 mm) and scaled to other sheets.
  const k = Math.min(sheet.w / 594, sheet.h / 420);
  const parts: string[] = [];
  const probes: Probe[] = [];
  const on = (key: string, draw: (c: Canvas) => void): void => {
    if (!set.layers.some((l) => l.key === key)) return;
    const c = new Canvas();
    c.lineScale = k;
    c.save().raw(`${String(k)} 0 0 ${String(k)} 0 0 cm`);
    rgbOps(c, set.layer(key).color);
    draw(c);
    c.restore();
    parts.push(set.wrap(key, c.toString()));
  };
  const plain = (draw: (c: Canvas) => void): void => {
    const c = new Canvas();
    c.lineScale = k;
    c.save().raw(`${String(k)} 0 0 ${String(k)} 0 0 cm`);
    draw(c);
    c.restore();
    parts.push(c.toString());
  };

  // Building: x 60–440, y 70–370 mm (A2 units).
  const gx = Array.from({ length: 9 }, (_, i) => 60 + i * 47.5);
  const gy = Array.from({ length: 5 }, (_, j) => 70 + j * 75);
  on('grid', (c) => {
    c.width(0.18).dash([6, 1.5, 1, 1.5]);
    for (const x of gx) c.line(x, 52, x, 388);
    for (const y of gy) c.line(42, y, 458, y);
    c.strokePath().solid().width(0.25);
    for (const x of gx) c.circle(x, 392, 4);
    for (const y of gy) c.circle(38, y, 4);
    c.strokePath();
    gx.forEach((x, i) => c.text('F1', 3, x, 390.5, String.fromCharCode(65 + i), 'center'));
    gy.forEach((y, j) => c.text('F1', 3, 38, y - 1.5, String(j + 1), 'center'));
  });
  on('walls', (c) => {
    c.width(0.5);
    c.rect(60, 70, 380, 300).rect(63, 73, 374, 294);
    c.rect(250, 73, 3, 294);
    c.line(63, 220, 250, 220).line(63, 223, 250, 223);
    c.strokePath();
    // Hatch the cut walls lightly.
    c.width(0.13);
    for (let x = 64; x < 437; x += 6) c.line(x, 70, x + 3, 73).line(x, 367, x + 3, 370);
    c.strokePath();
  });
  on('piping', (c) => {
    for (const [x, y] of [
      [270, 130],
      [270, 230],
      [330, 300],
      [390, 300],
      [285, 160],
      [360, 285],
    ] as const)
      c.rect(x - 1.8, y - 1.8, 3.6, 3.6);
    c.fillPath();
  });
  on('hot', (c) => {
    c.width(0.7)
      .capRound()
      .polyline([
        [270, 90],
        [270, 300],
        [425, 300],
      ]);
    c.strokePath();
    c.text('F2', 2.5, 274, 95, 'HW', 'left');
  });
  on('cold', (c) => {
    c.width(0.7)
      .capRound()
      .polyline([
        [285, 90],
        [285, 285],
        [425, 285],
      ]);
    c.strokePath();
    c.text('F2', 2.5, 289, 95, 'CW', 'left');
  });
  on('elec', (c) => {
    c.rect(415, 320, 12, 30).fillPath();
    c.text('F2', 2.2, 421, 314, 'DB-1', 'center');
  });
  on('light', (c) => {
    c.width(0.35);
    for (const [x, y] of [
      [110, 295],
      [200, 295],
      [110, 145],
      [200, 145],
      [345, 220],
      [345, 130],
    ] as const) {
      c.circle(x, y, 5);
      const d = 5 / Math.SQRT2;
      c.line(x - d, y - d, x + d, y + d).line(x - d, y + d, x + d, y - d);
    }
    c.strokePath();
  });
  on('power', (c) => {
    c.width(0.35);
    for (const [x, y, dir] of [
      [66, 120, 1],
      [66, 320, 1],
      [247, 260, -1],
      [247, 110, -1],
      [434, 160, -1],
    ] as const) {
      // A half circle facing into the room, its stem and the cable.
      if (dir === 1) c.arc(x, y, 3, -90, 90);
      else c.arc(x, y, 3, 90, 270);
      c.line(x, y - 3, x, y + 3).line(x + 3 * dir, y, x + 6 * dir, y);
    }
    c.strokePath();
  });
  on('text', (c) => {
    c.text('F2', 5, 155, 292, 'OFFICE', 'center');
    c.text('F2', 5, 155, 142, 'STORE', 'center');
    c.text('F2', 5, 345, 245, 'PLANT ROOM', 'center');
    c.text('F1', 2.5, 155, 284, '42 m²', 'center');
    c.text('F1', 2.5, 345, 237, '114 m²', 'center');
  });
  on('dims', (c) => {
    c.width(0.18);
    // Overall width, below the building.
    c.line(60, 58, 440, 58).line(60, 54, 60, 68).line(440, 54, 440, 68);
    c.line(250, 54, 250, 62);
    c.strokePath();
    c.width(0.35);
    for (const x of [60, 250, 440]) c.line(x - 1.5, 56.5, x + 1.5, 59.5);
    c.strokePath();
    c.text('F1', 3, 155, 60, '19000', 'center');
    c.text('F1', 3, 345, 60, '19000', 'center');
    // Overall height, right of the building.
    c.width(0.18)
      .line(452, 70, 452, 370)
      .line(448, 70, 456, 70)
      .line(448, 370, 456, 370)
      .strokePath();
    c.width(0.35).line(450.5, 68.5, 453.5, 71.5).line(450.5, 368.5, 453.5, 371.5).strokePath();
    c.text('F1', 3, 450, 220, '30000', 'center', 90);
  });
  on('vports', (c) => {
    c.width(0.35).dash([4, 2]).rect(30, 40, 435, 365).strokePath().solid();
    c.text('F2', 3, 33, 400, 'VIEWPORT 1  GROUND FLOOR  1:100', 'left');
  });
  on('title', (c) => {
    frame(c, { name: 'A2', w: 594, h: 420 });
    titleBlock(
      c,
      { name: 'A2', w: 594, h: 420 },
      {
        project: 'TRIYA LAYER CORPUS (SELF-MADE)',
        title: opts.title,
        drawingNo: opts.drawingNo,
        rev: 'A',
        date: '2026-11-30',
        scale: '1:100 @ A2',
        status: 'FOR REVIEW',
        drawn: 'TPDF',
        checked: 'S35',
        approved: '-',
        sheet: opts.sheetNo ?? '1 OF 1',
        revisions: [
          { rev: 'A', date: '2026-11-30', desc: 'FIRST ISSUE, LAYERED', by: 'TP', chk: 'S35' },
        ],
      },
    );
  });

  // Not on a layer: the north arrow and the legend's labels.
  const all = tree.flatMap(function walk(t): LayerSpec[] {
    if ('heading' in t) return t.layers.flatMap(walk);
    return [t, ...(t.children ?? []).flatMap(walk)];
  });
  const known = all.filter((l) => set.layers.some((x) => x.key === l.key));
  plain((c) => {
    c.stroke(0).fillGray(0).width(0.35);
    c.polyline(
      [
        [520, 236],
        [527, 266],
        [534, 236],
        [527, 244],
      ],
      true,
    );
    c.fillStrokePath();
    c.text('F2', 4, 527, 270, 'N', 'center');
    c.text('F2', 3, 482, 402, 'LAYERS (swatch shows when the layer is on)', 'left');
    known.forEach((l, i) => {
      const y = 395 - i * 6.5;
      const depth = set.layer(l.key).parent ? 4 : 0;
      c.text('F1', 2.4, 490 + depth, y - 1, l.name, 'left');
    });
    const y = 395 - known.length * 6.5;
    c.text('F1', 2.4, 490, y - 1, 'Not on a layer (north arrow, labels)', 'left');
  });
  known.forEach((l, i) => {
    const y = 395 - i * 6.5;
    const depth = set.layer(l.key).parent ? 4 : 0;
    const x = 482 + depth;
    on(l.key, (c) => {
      c.rect(x, y - 2, 5, 5).fillPath();
    });
    probes.push({ layer: l.key, at: user((x + 2.5) * k, (y + 0.5) * k), color: l.color });
  });
  {
    const y = 395 - known.length * 6.5;
    plain((c) => {
      c.fillGray(0)
        .rect(482, y - 2, 5, 5)
        .fillPath();
    });
    probes.push({ layer: '', at: user(484.5 * k, (y + 0.5) * k), color: [0, 0, 0] });
  }
  return { content: parts.join('\n'), probes };
}
