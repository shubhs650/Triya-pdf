// Where a link goes (M3-09; M15-06, D-83): a page or a spot of this document,
// a web address, an email address, or another PDF by its file name. Pure: the
// dialog's input → the PDF link target, with validation; and back, so the
// dialog opens on a link's own target.
import { PdfActionType, PdfZoomMode, type PdfLinkTarget } from '@embedpdf/models';
import { emailOf, linkInfo } from '../../../model/links/linkInfo';
import type { RemoteGotoAction, TriyaLink } from '../../../model/links/linkTypes';
import type { DestSpec } from '../../../model/outline';

/** A spot: a page, the point at the window's top left (PDF user space) and the zoom. */
export type Spot = Extract<DestSpec, { fit: 'xyz' }>;

export type LinkKindInput = 'page' | 'spot' | 'url' | 'email' | 'file';
export const LINK_KINDS: readonly LinkKindInput[] = ['page', 'spot', 'url', 'email', 'file'];

/** Everything the dialog holds; only the chosen kind's fields count. */
export interface LinkDraft {
  kind: LinkKindInput;
  page: string;
  spot: Spot | null;
  url: string;
  email: string;
  file: string;
  filePage: string;
}

export type LinkInput =
  | { kind: 'page'; page: string }
  | { kind: 'spot'; spot: Spot | null }
  | { kind: 'url'; url: string }
  | { kind: 'email'; email: string }
  | { kind: 'file'; file: string; page: string };

export type LinkError = 'pageRange' | 'url' | 'spot' | 'email' | 'file' | 'filePage';

/** Schemes a link may point to; anything else (javascript:, file:, data:) is refused. */
const SCHEMES = new Set(['http:', 'https:', 'mailto:']);

/** A URL typed without a scheme gets https://, as browsers' address bars do. */
export function normalizeUrl(raw: string): string | null {
  const s = raw.trim();
  if (!s || /\s/u.test(s)) return null;
  const withScheme = /^[a-z][a-z0-9+.-]*:/iu.test(s) ? s : `https://${s}`;
  try {
    const u = new URL(withScheme);
    if (!SCHEMES.has(u.protocol)) return null;
    if (u.protocol !== 'mailto:' && !u.hostname.includes('.') && u.hostname !== 'localhost')
      return null;
    return u.href;
  } catch {
    return null;
  }
}

const EMAIL = /^[\p{L}\p{N}._%+-]+@[\p{L}\p{N}-]+(?:\.[\p{L}\p{N}-]+)*\.\p{L}{2,}$/u;

/** An email address (typed with or without mailto:) as a mailto: address, or null. */
export function normalizeEmail(raw: string): string | null {
  const s = raw.trim().replace(/^mailto:/iu, '');
  if (!EMAIL.test(s) || s.startsWith('.') || s.includes('..')) return null;
  return `mailto:${s}`;
}

/**
 * Another PDF's name: a file name or a path relative to this file, ending in
 * .pdf. A full path or an address is refused (a browser could never open it,
 * and it would tell other readers where your files are).
 */
export function normalizeFile(raw: string): string | null {
  const s = raw.trim().replace(/\\/g, '/');
  if (!/\.pdf$/iu.test(s) || s.length > 255) return null;
  if (/^[a-z][a-z0-9+.-]*:/iu.test(s) || s.startsWith('/') || s.split('/').some((p) => !p))
    return null;
  return s;
}

const pageNumber = (raw: string, max: number): number | null => {
  const n = Number(raw.trim());
  return Number.isInteger(n) && n >= 1 && n <= max ? n : null;
};

export function linkTarget(
  input: LinkInput,
  pageCount: number,
): { target: PdfLinkTarget; error: null } | { target: null; error: LinkError } {
  const fail = (error: LinkError) => ({ target: null, error }) as const;
  const ok = (target: PdfLinkTarget) => ({ target, error: null }) as const;
  switch (input.kind) {
    case 'page': {
      const n = pageNumber(input.page, pageCount);
      if (n === null) return fail('pageRange');
      return ok({
        type: 'action',
        action: {
          type: PdfActionType.Goto,
          destination: { pageIndex: n - 1, zoom: { mode: PdfZoomMode.FitPage }, view: [] },
        },
      });
    }
    case 'spot': {
      const s = input.spot;
      if (!s || s.page < 0 || s.page >= pageCount) return fail('spot');
      const x = s.left ?? 0;
      const y = s.top ?? 0;
      return ok({
        type: 'action',
        action: {
          type: PdfActionType.Goto,
          destination: {
            pageIndex: s.page,
            zoom: { mode: PdfZoomMode.XYZ, params: { x, y, zoom: s.zoom ?? 0 } },
            view: [x, y, s.zoom ?? 0],
          },
        },
      });
    }
    case 'url': {
      const uri = normalizeUrl(input.url);
      return uri ? ok({ type: 'action', action: { type: PdfActionType.URI, uri } }) : fail('url');
    }
    case 'email': {
      const uri = normalizeEmail(input.email);
      return uri ? ok({ type: 'action', action: { type: PdfActionType.URI, uri } }) : fail('email');
    }
    case 'file': {
      const file = normalizeFile(input.file);
      if (!file) return fail('file');
      // The other file's pages are not known here: any page from 1.
      const n = pageNumber(input.page, Number.MAX_SAFE_INTEGER);
      if (n === null) return fail('filePage');
      const action: RemoteGotoAction = {
        type: PdfActionType.RemoteGoto,
        destination: { pageIndex: n - 1, zoom: { mode: PdfZoomMode.FitPage }, view: [] },
        file,
      };
      return ok({ type: 'action', action });
    }
  }
}

/** The dialog's fields for a new link. */
export const EMPTY_DRAFT: LinkDraft = {
  kind: 'page',
  page: '1',
  spot: null,
  url: '',
  email: '',
  file: '',
  filePage: '1',
};

/** The dialog's fields for an existing link: its own target where the dialog can show it. */
export function draftOf(
  link: Pick<TriyaLink, 'target' | 'destName'>,
  pageCount: number,
): LinkDraft {
  const info = linkInfo(link, pageCount);
  const page = (p: number | undefined): string => String((p ?? 0) + 1);
  switch (info.kind) {
    case 'page':
      return info.problem ? EMPTY_DRAFT : { ...EMPTY_DRAFT, page: page(info.page) };
    case 'spot': {
      if (info.problem || info.page === undefined) return EMPTY_DRAFT;
      const t = link.target;
      const dest =
        t?.type === 'destination'
          ? t.destination
          : t?.action.type === PdfActionType.Goto
            ? t.action.destination
            : null;
      const xyz = dest?.zoom.mode === PdfZoomMode.XYZ ? dest.zoom.params : null;
      return {
        ...EMPTY_DRAFT,
        kind: 'spot',
        page: page(info.page),
        spot: {
          page: info.page,
          fit: 'xyz',
          left: xyz?.x ?? null,
          top: xyz?.y ?? null,
          zoom: xyz && xyz.zoom > 0 ? xyz.zoom : null,
        },
      };
    }
    case 'web':
      return { ...EMPTY_DRAFT, kind: 'url', url: info.uri ?? '' };
    case 'email':
      return {
        ...EMPTY_DRAFT,
        kind: 'email',
        email: info.address ?? emailOf(info.uri ?? '') ?? '',
      };
    case 'file':
      return { ...EMPTY_DRAFT, kind: 'file', file: info.file ?? '', filePage: page(info.page) };
    default:
      return EMPTY_DRAFT;
  }
}

/** The input for the draft's chosen kind. */
export function inputOf(d: LinkDraft): LinkInput {
  switch (d.kind) {
    case 'page':
      return { kind: 'page', page: d.page };
    case 'spot':
      return { kind: 'spot', spot: d.spot };
    case 'url':
      return { kind: 'url', url: d.url };
    case 'email':
      return { kind: 'email', email: d.email };
    case 'file':
      return { kind: 'file', file: d.file, page: d.filePage };
  }
}
