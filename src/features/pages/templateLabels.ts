// The templates' names and one-line descriptions (M15-13, D-87): the New PDF
// dialog's tiles and File › New's template list.
import { msg, type MessageKey } from '../../i18n';
import type { TemplateKind } from '../../model/templates/geometry';

export const TEMPLATE_LABEL: Record<TemplateKind, MessageKey> = {
  blank: msg('blank.template.kind.blank'),
  square: msg('blank.template.kind.square'),
  dot: msg('blank.template.kind.dot'),
  engineering: msg('blank.template.kind.engineering'),
  isometric: msg('blank.template.kind.isometric'),
  sketch: msg('blank.template.kind.sketch'),
};
export const TEMPLATE_DETAIL: Record<TemplateKind, MessageKey> = {
  blank: msg('blank.template.detail.blank'),
  square: msg('blank.template.detail.square'),
  dot: msg('blank.template.detail.dot'),
  engineering: msg('blank.template.detail.engineering'),
  isometric: msg('blank.template.detail.isometric'),
  sketch: msg('blank.template.detail.sketch'),
};
