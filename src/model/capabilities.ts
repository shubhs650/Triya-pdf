// Capability switches (M15-04, D-88, ADR-036): one set per document that
// decides which commands, menu entries and keys are greyed out. It is computed
// from the PDF permission flags (rule 9, model/permissions.ts), so the flags
// and the later collaboration switches go through the same gate. The defaults
// allow and deny exactly what the flags do (nothing visible changes); a switch
// can only take away, never give back what the flags deny.
//
// - `readOnly`: nothing in the document may change. True when the flags allow
//   no change at all (no annotating, form filling, changing or assembling),
//   or when set (later collaboration). Reading, copying and printing follow
//   their own flags.
// - `canOrganizePages`: insert, delete, move, turn and crop pages (assemble).
// - `canEditOthersMarkups`: move, change or delete markups whose original
//   author is someone else (M15-04's original author). Follows annotating
//   today; nothing in this release turns it off.
//
// Pure and dependency-free apart from the permission rules.
import { allows, CAPABILITIES, UNRESTRICTED, type Capability, type Security } from './permissions';

/** The capabilities that change a document: all off when it is read only. */
export const EDITING: readonly Capability[] = ['annotate', 'fillForms', 'modify', 'assemble'];

export interface Switches {
  readonly readOnly: boolean;
  readonly canOrganizePages: boolean;
  readonly canEditOthersMarkups: boolean;
  /** What each permission capability allows, after `readOnly`. */
  readonly allowed: Readonly<Record<Capability, boolean>>;
}

/** Switches turned off for a document (later collaboration); never set in this release. */
export interface SwitchOverrides {
  readOnly?: boolean;
  editOthersMarkups?: boolean;
}

/** What a command or control needs: a permission capability or a switch. */
export type Need = Capability | 'organizePages' | 'editOthersMarkups';

export function switchesFor(sec: Security, over: SwitchOverrides = {}): Switches {
  const allowed = Object.fromEntries(CAPABILITIES.map((c) => [c, allows(sec, c)])) as Record<
    Capability,
    boolean
  >;
  const readOnly = over.readOnly === true || EDITING.every((c) => !allowed[c]);
  if (readOnly) for (const c of EDITING) allowed[c] = false;
  return {
    readOnly,
    canOrganizePages: allowed.assemble,
    canEditOthersMarkups: allowed.annotate && over.editOthersMarkups !== false,
    allowed,
  };
}

/** Everything allowed: an unencrypted document with no switch turned off. */
export const ALL_ALLOWED: Switches = switchesFor(UNRESTRICTED);

export function can(sw: Switches, need: Need): boolean {
  switch (need) {
    case 'organizePages':
      return sw.canOrganizePages;
    case 'editOthersMarkups':
      return sw.canEditOthersMarkups;
    default:
      return sw.allowed[need];
  }
}
