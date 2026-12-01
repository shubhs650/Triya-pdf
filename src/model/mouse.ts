// Mouse presets and their settings (M15-08, D-85, ADR-036): pure rules, no DOM.
//
// - Document (the default): the wheel scrolls and Ctrl+wheel zooms at the pointer; a held
//   middle-button drag scrolls continuously (D-92, 2026-12-01; it panned before).
// - CAD: the wheel zooms at the pointer, a middle-button drag pans.
// - Both: Space held pans, a double-click of the wheel fits the page, and the mouse's
//   back and forward buttons are Previous view and Next view.
//
// The separate settings below the presets are what the wheel does, the middle
// button and the zoom speed; a preset is a named set of them, and settings that
// match neither read as "Custom".
//
// The middle button's third choice, `scroll` (2026-12-01, D-92): hold it and move away
// from the press point and the view keeps scrolling that way, faster the further away;
// letting go stops it. A double-click of the wheel fits the page, as with `panFit`.

export type WheelUse = 'scroll' | 'zoom';
export type MiddleUse = 'pan' | 'panFit' | 'scroll';
export type ZoomSpeed = 'slow' | 'normal' | 'fast';
export type MousePreset = 'document' | 'cad';

export interface MouseSettings {
  /** What the wheel does without a key held. */
  wheel: WheelUse;
  /**
   * `pan`: a middle-button drag pans; `panFit`: it pans and a double-click of the wheel
   * fits the page; `scroll`: a held drag scrolls continuously (autoscroll) and a
   * double-click fits the page.
   */
  middle: MiddleUse;
  zoomSpeed: ZoomSpeed;
  /** Previous tool's partner (M15-08, Q26): every markup tool goes back to Select after one markup. */
  returnToSelect: boolean;
  /** The one-time CAD tip was shown (answered either way, or the CAD preset was chosen). */
  cadTipSeen: boolean;
}

/** The parts of the settings a preset sets. */
export type PresetPart = Pick<MouseSettings, 'wheel' | 'middle' | 'zoomSpeed'>;

export const PRESETS: Readonly<Record<MousePreset, PresetPart>> = {
  document: { wheel: 'scroll', middle: 'scroll', zoomSpeed: 'normal' },
  cad: { wheel: 'zoom', middle: 'panFit', zoomSpeed: 'normal' },
};

export const PRESET_LIST: readonly MousePreset[] = ['document', 'cad'];
export const WHEEL_USES: readonly WheelUse[] = ['scroll', 'zoom'];
export const MIDDLE_USES: readonly MiddleUse[] = ['pan', 'panFit', 'scroll'];
export const ZOOM_SPEEDS: readonly ZoomSpeed[] = ['slow', 'normal', 'fast'];

export const DEFAULT_MOUSE: Readonly<MouseSettings> = {
  ...PRESETS.document,
  returnToSelect: false,
  cadTipSeen: false,
};

/** The preset the settings match, or null ("Custom"). */
export function presetOf(s: PresetPart): MousePreset | null {
  for (const p of PRESET_LIST) {
    const v = PRESETS[p];
    if (v.wheel === s.wheel && v.middle === s.middle && v.zoomSpeed === s.zoomSpeed) return p;
  }
  return null;
}

const oneOf = <T extends string>(list: readonly T[], v: unknown, fallback: T): T =>
  list.includes(v as T) ? (v as T) : fallback;

/** Stored settings (JSON text, or null) → settings; anything unknown takes the default. */
export function parseMouseSettings(text: string | null): MouseSettings {
  let raw: unknown = null;
  try {
    raw = text ? JSON.parse(text) : null;
  } catch {
    raw = null;
  }
  const o = raw && typeof raw === 'object' ? (raw as Record<string, unknown>) : {};
  return {
    wheel: oneOf(WHEEL_USES, o['wheel'], DEFAULT_MOUSE.wheel),
    middle: oneOf(MIDDLE_USES, o['middle'], DEFAULT_MOUSE.middle),
    zoomSpeed: oneOf(ZOOM_SPEEDS, o['zoomSpeed'], DEFAULT_MOUSE.zoomSpeed),
    returnToSelect: o['returnToSelect'] === true,
    cadTipSeen: o['cadTipSeen'] === true,
  };
}

/** What one wheel event does on the page. */
export type WheelAction =
  /** Zoom at the pointer. */
  | 'zoom'
  /** Scroll (the view's own scrolling, or a paged mode's page turn). */
  | 'scroll';

export interface WheelInput {
  ctrl: boolean;
  shift: boolean;
  deltaX: number;
  deltaY: number;
}

/**
 * The wheel rule. Ctrl (Cmd) + wheel zooms in both, so a trackpad pinch (sent as a
 * Ctrl+wheel) still zooms. With the wheel set to zoom, Shift + wheel scrolls, and so
 * does a mostly sideways movement (a trackpad's two-finger swipe or a tilt wheel).
 */
export function wheelAction(wheel: WheelUse, e: WheelInput): WheelAction {
  if (e.ctrl) return 'zoom';
  if (wheel === 'scroll') return 'scroll';
  if (e.shift) return 'scroll';
  if (Math.abs(e.deltaX) > Math.abs(e.deltaY)) return 'scroll';
  return e.deltaY === 0 ? 'scroll' : 'zoom';
}

/** Zoom change per wheel pixel, by speed: `normal` is the earlier Ctrl+wheel rate. */
const ZOOM_RATE: Readonly<Record<ZoomSpeed, number>> = {
  slow: 0.001,
  normal: 0.002,
  fast: 0.004,
};

/** The zoom factor one wheel movement of `deltaY` pixels multiplies the zoom by. */
export function wheelFactor(deltaY: number, speed: ZoomSpeed): number {
  return Math.exp(-deltaY * ZOOM_RATE[speed]);
}

/** Two middle-button presses this close in time and place make a double-click. */
export const DOUBLE_CLICK_MS = 400;
export const DOUBLE_CLICK_SLOP = 6;

export interface Press {
  t: number;
  x: number;
  y: number;
}

/** Whether `now` is the second press of a double-click after `last`. */
export function isDoubleClick(last: Press | null, now: Press): boolean {
  if (!last) return false;
  return (
    now.t - last.t <= DOUBLE_CLICK_MS &&
    now.t >= last.t &&
    Math.abs(now.x - last.x) <= DOUBLE_CLICK_SLOP &&
    Math.abs(now.y - last.y) <= DOUBLE_CLICK_SLOP
  );
}

/** Whether a double-click of the wheel fits the page. */
export const middleFits = (m: MiddleUse): boolean => m !== 'pan';

/** Autoscroll (middle `scroll`): no movement within this many pixels of the press point. */
export const AUTOSCROLL_DEAD_ZONE = 8;
/** Scroll speed, in pixels a second, for each pixel past the dead zone. */
export const AUTOSCROLL_RATE = 8;
/** The fastest it scrolls, in pixels a second (about a screen height every 0.2 s). */
export const AUTOSCROLL_MAX = 5000;

export interface Velocity {
  /** Pixels a second, + = right. */
  x: number;
  /** Pixels a second, + = down. */
  y: number;
}

/**
 * Autoscroll speed for a pointer `dx`, `dy` pixels from the press point: towards the
 * pointer, proportional to the distance past the dead zone, up to the maximum.
 */
export function autoScrollVelocity(dx: number, dy: number): Velocity {
  const d = Math.hypot(dx, dy);
  if (d <= AUTOSCROLL_DEAD_ZONE) return { x: 0, y: 0 };
  const speed = Math.min((d - AUTOSCROLL_DEAD_ZONE) * AUTOSCROLL_RATE, AUTOSCROLL_MAX);
  return { x: (dx / d) * speed, y: (dy / d) * speed };
}

export type ScrollDirection = 'none' | 'n' | 'ne' | 'e' | 'se' | 's' | 'sw' | 'w' | 'nw';

const DIRECTIONS: readonly ScrollDirection[] = ['e', 'se', 's', 'sw', 'w', 'nw', 'n', 'ne'];

/** The pointer's direction from the press point (for the cursor), or `none` in the dead zone. */
export function autoScrollDirection(dx: number, dy: number): ScrollDirection {
  if (Math.hypot(dx, dy) <= AUTOSCROLL_DEAD_ZONE) return 'none';
  const eighth = Math.round(Math.atan2(dy, dx) / (Math.PI / 4));
  return DIRECTIONS[(eighth + 8) % 8] ?? 'none';
}

/** Points per millimetre. */
const PT_PER_MM = 72 / 25.4;

/**
 * A drawing-size page, for the one-time CAD tip: about A2 or larger (A2 is 420 × 594 mm).
 * The limits are a little under A2, so ANSI C (17 × 22 in) and Arch C count, A3 and
 * Tabloid do not. Either way round.
 */
export const DRAWING_SHORT_MM = 400;
export const DRAWING_LONG_MM = 550;

export function isDrawingSize(widthPt: number, heightPt: number): boolean {
  const short = Math.min(widthPt, heightPt) / PT_PER_MM;
  const long = Math.max(widthPt, heightPt) / PT_PER_MM;
  return short >= DRAWING_SHORT_MM && long >= DRAWING_LONG_MM;
}

/** Back and forward on a mouse (MouseEvent.button). */
export const BACK_BUTTON = 3;
export const FORWARD_BUTTON = 4;
