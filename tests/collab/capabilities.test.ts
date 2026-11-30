// Capability switches (M15-04, D-88, ADR-036): one set per document, computed
// from the PDF permission flags (rule 9). Test-first: the defaults must allow
// and deny exactly what the permission flags did before (nothing visible
// changes), and the collaboration switches only ever take away.
import { describe, expect, it } from 'vitest';
import { ALL_ALLOWED, can, EDITING, switchesFor, type Need } from '../../src/model/capabilities';
import {
  CAPABILITIES,
  PERM_ANNOTATE,
  PERM_ASSEMBLE,
  PERM_FILL_FORMS,
  PERM_MODIFY,
  PERM_PRINT,
  UNRESTRICTED,
  allows,
  type Security,
} from '../../src/model/permissions';

const BITS = [3, 4, 5, 6, 9, 10, 11, 12].map((n) => 2 ** (n - 1));

/** Every combination of the eight permission bits, in every handler revision. */
function everySecurity(): Security[] {
  const out: Security[] = [UNRESTRICTED];
  for (const revision of [2, 3, 4, 6])
    for (let m = 0; m < 2 ** BITS.length; m++) {
      let permissions = 0;
      BITS.forEach((b, i) => {
        if (m & (2 ** i)) permissions |= b;
      });
      out.push({ permissions, revision });
    }
  return out;
}

describe('capability switches from the permission flags', () => {
  it('allow and deny every capability exactly as the permission flags do', () => {
    for (const sec of everySecurity()) {
      const sw = switchesFor(sec);
      for (const c of CAPABILITIES)
        expect(can(sw, c), `${c} ${JSON.stringify(sec)}`).toBe(allows(sec, c));
    }
  });

  it('organize pages follows assembling', () => {
    for (const sec of everySecurity())
      expect(switchesFor(sec).canOrganizePages).toBe(allows(sec, 'assemble'));
  });

  it("edit others' markups follows annotating by default", () => {
    for (const sec of everySecurity())
      expect(switchesFor(sec).canEditOthersMarkups).toBe(allows(sec, 'annotate'));
  });

  it('read only when the flags allow no change at all', () => {
    const print: Security = { permissions: PERM_PRINT, revision: 3 };
    expect(switchesFor(print).readOnly).toBe(true);
    for (const bit of [PERM_ANNOTATE, PERM_FILL_FORMS, PERM_MODIFY, PERM_ASSEMBLE])
      expect(switchesFor({ permissions: bit, revision: 3 }).readOnly).toBe(false);
    expect(switchesFor(UNRESTRICTED).readOnly).toBe(false);
  });

  it('an unencrypted file allows everything', () => {
    expect(ALL_ALLOWED.readOnly).toBe(false);
    expect(ALL_ALLOWED.canOrganizePages).toBe(true);
    expect(ALL_ALLOWED.canEditOthersMarkups).toBe(true);
    for (const c of CAPABILITIES) expect(can(ALL_ALLOWED, c)).toBe(true);
  });

  it('the switch names are needs too', () => {
    const needs: Need[] = ['organizePages', 'editOthersMarkups'];
    for (const n of needs) expect(can(ALL_ALLOWED, n)).toBe(true);
    const none = switchesFor({ permissions: 0, revision: 3 });
    for (const n of needs) expect(can(none, n)).toBe(false);
  });
});

describe('switches set for later collaboration', () => {
  it('read only takes away every change and leaves reading, copying and printing', () => {
    const sw = switchesFor(UNRESTRICTED, { readOnly: true });
    expect(sw.readOnly).toBe(true);
    for (const c of EDITING) expect(can(sw, c)).toBe(false);
    expect(sw.canOrganizePages).toBe(false);
    expect(sw.canEditOthersMarkups).toBe(false);
    for (const c of ['print', 'printHighQuality', 'copy', 'accessibility'] as const)
      expect(can(sw, c)).toBe(true);
  });

  it("not editing others' markups leaves annotating alone", () => {
    const sw = switchesFor(UNRESTRICTED, { editOthersMarkups: false });
    expect(sw.canEditOthersMarkups).toBe(false);
    expect(can(sw, 'annotate')).toBe(true);
    expect(sw.readOnly).toBe(false);
  });

  it('a switch never gives back what the flags deny', () => {
    const sec: Security = { permissions: PERM_PRINT, revision: 3 };
    const sw = switchesFor(sec, { readOnly: false, editOthersMarkups: true });
    expect(sw.readOnly).toBe(true);
    expect(sw.canEditOthersMarkups).toBe(false);
    expect(can(sw, 'annotate')).toBe(false);
  });
});
