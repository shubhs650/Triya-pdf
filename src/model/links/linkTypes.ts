// What Triya PDF adds to EmbedPDF's link model (M15-06, D-83). EmbedPDF 2.15.1
// reads a link to another PDF (/GoToR) as a jump inside this document, can't
// write one, and reads neither a link's highlight mode (/H) nor a border given
// by the older /Border array. The workers' link readback (workers/render/
// linkTargets.ts) fills these fields in; they travel on the annotation object
// through the plugin like any other field.
import {
  PdfActionType,
  PdfAnnotationSubtype,
  type PdfAnnotationObject,
  type PdfDestinationObject,
  type PdfLinkAnnoObject,
  type PdfLinkTarget,
} from '@embedpdf/models';

/** A link's look while it is clicked (/H): none, invert, outline, push. */
export type LinkHighlight = 'N' | 'I' | 'O' | 'P';
export const HIGHLIGHTS: readonly LinkHighlight[] = ['N', 'I', 'O', 'P'];

export const isHighlight = (v: unknown): v is LinkHighlight =>
  typeof v === 'string' && (HIGHLIGHTS as readonly string[]).includes(v);

/** A /GoToR action as Triya reads and writes it: the other file's name and its page. */
export interface RemoteGotoAction {
  type: PdfActionType.RemoteGoto;
  destination: PdfDestinationObject;
  /** The other PDF's file specification (a file name, or a path relative to this file). */
  file: string;
}

/** A link annotation with Triya's fields. */
export type TriyaLink = PdfLinkAnnoObject & {
  /** /H; absent means the default, invert. */
  highlight?: LinkHighlight;
  /** A named destination (/Dest as a name or string), kept so a broken one can be named. */
  destName?: string;
};

export const isLink = (a: PdfAnnotationObject | undefined): a is TriyaLink =>
  a?.type === PdfAnnotationSubtype.LINK;

/** The file of a /GoToR target, or null. */
export function remoteFile(t: PdfLinkTarget | undefined): RemoteGotoAction | null {
  if (t?.type !== 'action' || t.action.type !== PdfActionType.RemoteGoto) return null;
  const file = (t.action as Partial<RemoteGotoAction>).file;
  return typeof file === 'string' ? (t.action as RemoteGotoAction) : null;
}
