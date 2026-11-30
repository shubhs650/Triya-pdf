// Import as layer (M15-11, D-82, ADR-036 Amendment 2 decision 3): the pure
// rules. Which source page goes on which target page, the placement the
// on-page preview starts with, and how a later move or resize carries over to
// every page of the layer. A placement is in the target page's displayed space
// (points, origin top-left, y down, after /Rotate): the centre of the imported
// page, its scale and a clockwise turn, as `pageContent/placement.ts` draws it.
import type { Placement } from '../workers/work/pageContent/placement';

export type { Placement };

export type ImportZ = 'front' | 'behind';

/** Repeat one source page on every target page, or source pages one to one. */
export type TargetMode = 'repeat' | 'oneToOne';

/** The colour every ink of the import takes (0–255 per channel), or null for its own colours. */
export type Tint = readonly [number, number, number] | null;

export interface Size {
  w: number;
  h: number;
}

/** The layer an import goes on: a new one by name, or an earlier import's layer. */
export type LayerChoice = { name: string } | { id: number };

/** Scale from 1 % to 1,000 %; opacity from 5 % to 100 %. */
export const SCALE_RANGE = [0.01, 10] as const;
export const OPACITY_RANGE = [0.05, 1] as const;

/**
 * The source page (an index into `sourcePages`) each target page gets.
 * Repeat: the first source page on every target. One to one: the first source
 * page on the first target, and so on, as far as both lists go.
 */
export function pairTargets(
  sourceCount: number,
  targetPages: readonly number[],
  mode: TargetMode,
): { page: number; source: number }[] {
  if (sourceCount < 1) return [];
  if (mode === 'repeat') return targetPages.map((page) => ({ page, source: 0 }));
  return targetPages.slice(0, sourceCount).map((page, source) => ({ page, source }));
}

const turn = (deg: number): number => {
  const r = ((deg % 360) + 360) % 360;
  return Math.round(r * 1000) / 1000;
};

/** The placement the preview starts with: centred on the target page. */
export function startPlacement(target: Size, scale: number, rotation: number): Placement {
  return { cx: target.w / 2, cy: target.h / 2, scale, rotation: turn(rotation) };
}

/**
 * A later move or resize (the layer menu): the change from `from` (the
 * placement the preview showed) to `to` (where it was left) applied to `old`,
 * so every page of the layer moves, scales and turns the same way.
 */
export function movedPlacement(old: Placement, from: Placement, to: Placement): Placement {
  const k = from.scale > 0 ? to.scale / from.scale : 1;
  return {
    cx: old.cx + (to.cx - from.cx),
    cy: old.cy + (to.cy - from.cy),
    scale: Math.min(SCALE_RANGE[1], Math.max(SCALE_RANGE[0], old.scale * k)),
    rotation: turn(old.rotation + (to.rotation - from.rotation)),
  };
}

/** The scale that fits `src` whole on `target` at `rotation` (the dialog's Fit page). */
export function fitScale(src: Size, target: Size, rotation: number): number {
  const turned = turn(rotation) % 180 === 90;
  const sw = turned ? src.h : src.w;
  const sh = turned ? src.w : src.h;
  if (sw <= 0 || sh <= 0) return 1;
  return Math.min(target.w / sw, target.h / sh);
}

/** A new layer's name from the source file's name ("letterhead.pdf" → "letterhead"). */
export function layerNameFrom(fileName: string): string {
  const base = fileName.replace(/\.pdf$/iu, '').trim();
  return base.slice(0, 80);
}

/**
 * Where the preview of a placed page sits over a target page drawn at `zoom`
 * (CSS pixels per point): a box `size` × scale, centred on the placement and
 * turned clockwise about its centre.
 */
export function previewBox(
  size: Size,
  p: Placement,
  zoom: number,
): { left: number; top: number; width: number; height: number; rotate: number } {
  const width = size.w * p.scale * zoom;
  const height = size.h * p.scale * zoom;
  return {
    left: p.cx * zoom - width / 2,
    top: p.cy * zoom - height / 2,
    width,
    height,
    rotate: turn(p.rotation),
  };
}
