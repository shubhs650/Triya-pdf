// Where a link goes, in words (M15-06, D-83): the Links pane's rows, the
// Properties pane's Link section and the link buttons' names on the page.
import { format, t } from '../../i18n';
import type { LinkInfo, LinkProblem } from '../../model/links/linkInfo';
import type { SheetName } from '../../model/sheetNames';

const pageText = (p: number | undefined): string => format.number((p ?? 0) + 1, 0);

/** Each page's sheet name in the link's document (M15-10), when read. */
type Sheets = readonly SheetName[] | null | undefined;

/** A page of this document: "4 (P-103)" where it has a sheet number (M15-10). */
function ownPage(p: number | undefined, sheets: Sheets): string {
  const n = sheets?.[p ?? 0]?.number;
  return n ? t('sheets.pageWithNumber', { page: pageText(p), number: n }) : pageText(p);
}

/**
 * "Page 4", "Page 4 (P-103)", "Page 4 at 150 %", "https://…", "sheet.pdf, page 2", …
 * (`sheets`: the link's document's sheet names, which name its pages).
 */
export function targetText(info: LinkInfo, sheets?: Sheets): string {
  const named = (s: string): string =>
    info.name ? t('links.named', { text: s, name: info.name }) : s;
  switch (info.kind) {
    case 'page':
      return info.page === undefined
        ? t('links.target.named', { name: info.name ?? '' })
        : named(t('links.target.page', { page: ownPage(info.page, sheets) }));
    case 'spot':
      return named(
        info.zoom
          ? t('links.target.spotZoom', {
              page: ownPage(info.page, sheets),
              zoom: format.zoom(info.zoom),
            })
          : t('links.target.spot', { page: ownPage(info.page, sheets) }),
      );
    case 'web':
    case 'uri':
      return info.uri ?? '';
    case 'email':
      return t('links.target.email', { address: info.address ?? '' });
    case 'file':
      return t('links.target.file', { file: info.file ?? '', page: pageText(info.page) });
    case 'launch':
      return t('links.target.launch', { file: info.file ?? '' });
    case 'action':
      return t('links.target.action');
    default:
      return t('links.target.none');
  }
}

/** What is wrong with a link, in words. */
export function problemText(
  problem: LinkProblem,
  info: { page?: number | undefined; name?: string | undefined },
): string {
  switch (problem) {
    case 'missing-page':
      return t('links.problem.missingPage', { page: pageText(info.page) });
    case 'missing-destination':
      return t('links.problem.missingDestination', { name: info.name ?? '' });
    default:
      return t('links.problem.noAction');
  }
}

/** A link button's name on the page: "Link to page 4 (P-103)", "Link to https://…". */
export function linkName(info: LinkInfo, sheets?: Sheets): string {
  switch (info.kind) {
    case 'page':
    case 'spot':
      return info.page === undefined
        ? t('links.toNamed', { name: info.name ?? '' })
        : t('links.toPage', { page: ownPage(info.page, sheets) });
    case 'web':
    case 'uri':
      return t('links.external', { url: info.uri ?? '' });
    case 'email':
      return t('links.toEmail', { address: info.address ?? '' });
    case 'file':
      return t('links.toFile', { file: info.file ?? '', page: pageText(info.page) });
    case 'none':
      return t('links.toNothing');
    default:
      return t('links.otherFile');
  }
}
