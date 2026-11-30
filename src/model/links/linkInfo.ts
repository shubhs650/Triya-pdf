// What a link does, for the Links pane, the link layer's names and the Link
// dialog (M15-06, D-83). Pure: from the annotation object as the workers read
// it (model/links/linkTypes.ts) and the document's page count.
import { PdfActionType, PdfZoomMode, type PdfLinkTarget } from '@embedpdf/models';
import { remoteFile, type TriyaLink } from './linkTypes';

export type LinkKind =
  /** A page of this document (whole page, width or height). */
  | 'page'
  /** A spot of this document: a page with a position and zoom, or an area. */
  | 'spot'
  | 'web'
  | 'email'
  /** An address of another kind (shown, never opened). */
  | 'uri'
  /** Another PDF (/GoToR). */
  | 'file'
  /** A file or program to launch (never run). */
  | 'launch'
  /** Another action, a script included (never run). */
  | 'action'
  | 'none';

/** What Check links and the pane flag (the main thread knows these without the worker). */
export type LinkProblem = 'missing-page' | 'missing-destination' | 'no-action';

export interface LinkInfo {
  kind: LinkKind;
  /** 0-based: the page in this document, or in the other PDF. */
  page?: number;
  /** A spot's zoom (1 = 100 %), when it sets one. */
  zoom?: number;
  /** A web or other address. */
  uri?: string;
  /** An email address (without mailto: and its query). */
  address?: string;
  /** Another PDF's or a launched file's name. */
  file?: string;
  /** The named destination the link goes to. */
  name?: string;
  problem?: LinkProblem;
}

const AREA_MODES = new Set([PdfZoomMode.FitRectangle]);

/** The address of a mailto: link (decoded, without ?subject=…), or null. */
export function emailOf(uri: string): string | null {
  if (!/^mailto:/i.test(uri)) return null;
  const rest = uri.slice(7).split('?')[0] ?? '';
  try {
    return decodeURIComponent(rest);
  } catch {
    return rest;
  }
}

function destInfo(
  dest: { pageIndex: number; zoom: { mode: PdfZoomMode; params?: { zoom: number } } },
  pageCount: number,
): LinkInfo {
  const page = dest.pageIndex;
  const xyz = dest.zoom.mode === PdfZoomMode.XYZ ? dest.zoom.params?.zoom : undefined;
  const spot = xyz !== undefined || AREA_MODES.has(dest.zoom.mode);
  const out: LinkInfo = { kind: spot ? 'spot' : 'page', page };
  if (xyz !== undefined && xyz > 0) out.zoom = xyz;
  if (page < 0 || page >= pageCount) out.problem = 'missing-page';
  return out;
}

/** What `link` does, and what is wrong with it when that is plain without reading the file. */
export function linkInfo(
  link: { target: TriyaLink['target']; destName?: string | undefined },
  pageCount: number,
): LinkInfo {
  const named = link.destName ? { name: link.destName } : {};
  const t: PdfLinkTarget | undefined = link.target;
  if (!t)
    return link.destName
      ? { kind: 'page', ...named, problem: 'missing-destination' }
      : { kind: 'none', problem: 'no-action' };
  if (t.type === 'destination') return { ...destInfo(t.destination, pageCount), ...named };
  const a = t.action;
  switch (a.type) {
    case PdfActionType.Goto:
      return { ...destInfo(a.destination, pageCount), ...named };
    case PdfActionType.RemoteGoto: {
      const r = remoteFile(t);
      return { kind: 'file', file: r?.file ?? '', page: Math.max(0, a.destination.pageIndex) };
    }
    case PdfActionType.URI: {
      const email = emailOf(a.uri);
      if (email !== null) return { kind: 'email', address: email, uri: a.uri };
      return /^https?:/i.test(a.uri) ? { kind: 'web', uri: a.uri } : { kind: 'uri', uri: a.uri };
    }
    case PdfActionType.LaunchAppOrOpenFile:
      return { kind: 'launch', file: a.path };
    default:
      return { kind: 'action' };
  }
}

/** The file name a /GoToR link names (its last path part), for finding an open tab. */
export function fileName(spec: string): string {
  const parts = spec.split(/[/\\]/);
  return parts[parts.length - 1] ?? spec;
}
