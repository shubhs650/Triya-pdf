// Where a link goes, in words (M15-06, D-83): the Links pane's rows, the
// Properties pane's Link section and the link buttons' names on the page.
import { format, t } from '../../i18n';
import type { LinkInfo, LinkProblem } from '../../model/links/linkInfo';

const pageText = (p: number | undefined): string => format.number((p ?? 0) + 1, 0);

/** "Page 4", "Page 4 at 150 %", "https://…", "sheet.pdf, page 2", … */
export function targetText(info: LinkInfo): string {
  const named = (s: string): string =>
    info.name ? t('links.named', { text: s, name: info.name }) : s;
  switch (info.kind) {
    case 'page':
      return info.page === undefined
        ? t('links.target.named', { name: info.name ?? '' })
        : named(t('links.target.page', { page: pageText(info.page) }));
    case 'spot':
      return named(
        info.zoom
          ? t('links.target.spotZoom', { page: pageText(info.page), zoom: format.zoom(info.zoom) })
          : t('links.target.spot', { page: pageText(info.page) }),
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

/** A link button's name on the page: "Link to page 4", "Link to https://…". */
export function linkName(info: LinkInfo): string {
  switch (info.kind) {
    case 'page':
    case 'spot':
      return info.page === undefined
        ? t('links.toNamed', { name: info.name ?? '' })
        : t('links.toPage', { page: pageText(info.page) });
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
