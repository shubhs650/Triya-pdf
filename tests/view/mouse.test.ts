import { describe, expect, it } from 'vitest';
import {
  AUTOSCROLL_DEAD_ZONE,
  AUTOSCROLL_MAX,
  DEFAULT_MOUSE,
  autoScrollDirection,
  autoScrollVelocity,
  PRESETS,
  isDoubleClick,
  isDrawingSize,
  parseMouseSettings,
  presetOf,
  wheelAction,
  wheelFactor,
} from '../../src/model/mouse';
import { rememberTool } from '../../src/model/toolMemory';

const MM = 72 / 25.4;
const wheel = (o: Partial<{ ctrl: boolean; shift: boolean; deltaX: number; deltaY: number }>) => ({
  ctrl: false,
  shift: false,
  deltaX: 0,
  deltaY: 100,
  ...o,
});

describe('mouse presets (M15-08, D-85)', () => {
  it('Document is the default, as before: the wheel scrolls', () => {
    expect(presetOf(DEFAULT_MOUSE)).toBe('document');
    expect(DEFAULT_MOUSE.wheel).toBe('scroll');
    expect(DEFAULT_MOUSE.returnToSelect).toBe(false);
    expect(DEFAULT_MOUSE.cadTipSeen).toBe(false);
  });

  it('CAD zooms with the wheel and fits the page on a wheel double-click', () => {
    expect(PRESETS.cad).toEqual({ wheel: 'zoom', middle: 'panFit', zoomSpeed: 'normal' });
    expect(presetOf(PRESETS.cad)).toBe('cad');
  });

  it('settings that match neither preset are Custom', () => {
    expect(presetOf({ ...PRESETS.cad, zoomSpeed: 'fast' })).toBeNull();
    expect(presetOf({ ...PRESETS.document, middle: 'panFit' })).toBeNull();
  });

  it('reads stored settings, unknown values falling back to the defaults', () => {
    expect(parseMouseSettings(null)).toEqual(DEFAULT_MOUSE);
    expect(parseMouseSettings('not json')).toEqual(DEFAULT_MOUSE);
    expect(parseMouseSettings('[1,2]')).toEqual(DEFAULT_MOUSE);
    expect(
      parseMouseSettings(
        JSON.stringify({
          wheel: 'zoom',
          middle: 'panFit',
          zoomSpeed: 'fast',
          returnToSelect: true,
          cadTipSeen: true,
        }),
      ),
    ).toEqual({
      wheel: 'zoom',
      middle: 'panFit',
      zoomSpeed: 'fast',
      returnToSelect: true,
      cadTipSeen: true,
    });
    expect(
      parseMouseSettings(JSON.stringify({ wheel: 'spin', zoomSpeed: 3, returnToSelect: 'yes' })),
    ).toEqual(DEFAULT_MOUSE);
  });
});

describe('middle-button autoscroll (D-92)', () => {
  it("is the Document preset's middle button (Shubham, 2026-12-01); drag to pan is now Custom", () => {
    expect(DEFAULT_MOUSE.middle).toBe('scroll');
    expect(parseMouseSettings(JSON.stringify({ middle: 'pan' })).middle).toBe('pan');
    expect(presetOf({ ...PRESETS.document, middle: 'pan' })).toBeNull();
  });

  it('stands still near the press point, then scrolls towards the pointer, faster further away', () => {
    expect(autoScrollVelocity(3, -4)).toEqual({ x: 0, y: 0 });
    expect(autoScrollDirection(3, -4)).toBe('none');
    const near = autoScrollVelocity(0, AUTOSCROLL_DEAD_ZONE + 20);
    const far = autoScrollVelocity(0, AUTOSCROLL_DEAD_ZONE + 80);
    expect(near.x).toBeCloseTo(0);
    expect(near.y).toBeGreaterThan(0);
    expect(far.y).toBeCloseTo(near.y * 4);
    const up = autoScrollVelocity(-60, -60);
    expect(up.x).toBeLessThan(0);
    expect(up.x).toBeCloseTo(up.y);
    expect(autoScrollDirection(-60, -60)).toBe('nw');
    expect(autoScrollDirection(100, 5)).toBe('e');
    expect(autoScrollVelocity(0, 5000).y).toBe(AUTOSCROLL_MAX);
  });
});

describe('wheel rules (M15-08, D-85)', () => {
  it('Document: the wheel scrolls, Ctrl+wheel zooms', () => {
    expect(wheelAction('scroll', wheel({}))).toBe('scroll');
    expect(wheelAction('scroll', wheel({ shift: true }))).toBe('scroll');
    expect(wheelAction('scroll', wheel({ ctrl: true }))).toBe('zoom');
  });

  it('CAD: the wheel zooms; Ctrl+wheel (a trackpad pinch) zooms too', () => {
    expect(wheelAction('zoom', wheel({}))).toBe('zoom');
    expect(wheelAction('zoom', wheel({ deltaY: -3 }))).toBe('zoom');
    expect(wheelAction('zoom', wheel({ ctrl: true }))).toBe('zoom');
  });

  it('CAD: Shift+wheel and a sideways movement scroll', () => {
    expect(wheelAction('zoom', wheel({ shift: true }))).toBe('scroll');
    expect(wheelAction('zoom', wheel({ deltaX: 40, deltaY: 5 }))).toBe('scroll');
    expect(wheelAction('zoom', wheel({ deltaX: 0, deltaY: 0 }))).toBe('scroll');
  });

  it('zoom speed scales the factor; normal is the earlier Ctrl+wheel rate', () => {
    expect(wheelFactor(100, 'normal')).toBeCloseTo(Math.exp(-0.2));
    expect(wheelFactor(-100, 'normal')).toBeCloseTo(Math.exp(0.2));
    expect(wheelFactor(100, 'slow')).toBeGreaterThan(wheelFactor(100, 'normal'));
    expect(wheelFactor(100, 'fast')).toBeLessThan(wheelFactor(100, 'normal'));
    expect(wheelFactor(0, 'fast')).toBe(1);
  });
});

describe('wheel double-click (M15-08)', () => {
  it('two presses close in time and place', () => {
    expect(isDoubleClick(null, { t: 0, x: 0, y: 0 })).toBe(false);
    expect(isDoubleClick({ t: 0, x: 10, y: 10 }, { t: 300, x: 13, y: 8 })).toBe(true);
    expect(isDoubleClick({ t: 0, x: 10, y: 10 }, { t: 500, x: 10, y: 10 })).toBe(false);
    expect(isDoubleClick({ t: 0, x: 10, y: 10 }, { t: 100, x: 40, y: 10 })).toBe(false);
    expect(isDoubleClick({ t: 100, x: 10, y: 10 }, { t: 50, x: 10, y: 10 })).toBe(false);
  });
});

describe('drawing-size pages for the CAD tip (M15-08)', () => {
  it('A2 and larger, either way round', () => {
    expect(isDrawingSize(420 * MM, 594 * MM)).toBe(true);
    expect(isDrawingSize(594 * MM, 420 * MM)).toBe(true);
    expect(isDrawingSize(594 * MM, 841 * MM)).toBe(true); // A1
    expect(isDrawingSize(841 * MM, 1189 * MM)).toBe(true); // A0
  });

  it('ANSI C and Arch C count; A3, Tabloid and Letter do not', () => {
    expect(isDrawingSize(17 * 72, 22 * 72)).toBe(true);
    expect(isDrawingSize(18 * 72, 24 * 72)).toBe(true);
    expect(isDrawingSize(297 * MM, 420 * MM)).toBe(false);
    expect(isDrawingSize(11 * 72, 17 * 72)).toBe(false);
    expect(isDrawingSize(612, 792)).toBe(false);
  });

  it('a long thin strip is not a drawing sheet', () => {
    expect(isDrawingSize(200 * MM, 2000 * MM)).toBe(false);
  });
});

describe('previous tool (M15-08, Q26)', () => {
  it('remembers the tool left behind', () => {
    expect(rememberTool('square', 'select', null)).toBe('square');
    expect(rememberTool('select', 'square', 'square')).toBe('select');
    expect(rememberTool('select', 'highlight', 'square')).toBe('select');
  });

  it('keeps the previous tool when nothing changes', () => {
    expect(rememberTool('square', 'square', 'line')).toBe('line');
  });

  it('skips the short-lived tools a command starts and ends', () => {
    expect(rememberTool('zoomArea', 'select', 'square')).toBe('square');
    expect(rememberTool('snapshot', 'select', 'line')).toBe('line');
    expect(rememberTool('calibrate', 'measureLength', 'measureArea')).toBe('measureArea');
    expect(rememberTool('measureCutout', 'select', null)).toBeNull();
  });
});
