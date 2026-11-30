// What File › New remembers between openings in this session (M10-08·O4,
// D-49), with the template (M15-13, D-87): the backstage's template list opens
// the dialog with its template chosen.
import type { BlankOrientation, BlankPaper, BlankUnit } from '../../model/blankSize';
import type { GridSpacing, TemplateKind, TitleBlockPlace } from '../../model/templates/geometry';
import { openPageDialog } from './dialogStore';

export interface NewChoices {
  paper: BlankPaper;
  orientation: BlankOrientation;
  unit: BlankUnit;
  width: string;
  height: string;
  count: string;
  template: TemplateKind;
  /** The last grid spacing chosen (each template offers its own; see spacingOf). */
  spacing: GridSpacing;
  titleBlock: TitleBlockPlace;
}

let last: NewChoices = {
  paper: 'a4',
  orientation: 'portrait',
  unit: 'mm',
  width: '210',
  height: '297',
  count: '1',
  template: 'blank',
  spacing: 'mm5',
  titleBlock: 'side',
};

export const lastChoices = (): NewChoices => last;

/** Keeps the choices for the next time the dialog opens (this session). */
export function rememberChoices(c: NewChoices): void {
  last = c;
}

/** Opens File › New, with `template` chosen when given (the backstage's template list). */
export function openNewDialog(template?: TemplateKind): void {
  if (template) last = { ...last, template };
  openPageDialog('newBlank', '');
}
