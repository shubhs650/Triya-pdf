// File › New on the main thread (M10-08·O4, D-49, §7.8; templates M15-13,
// D-87): the Work worker builds the document (rule 1); it opens as a new
// unsaved tab named "Untitled n.pdf", so its first save is a Save As (no file
// handle). A template's words (the title block's labels and field names,
// today's date, each sheet's number) are written here (rule 11).
import { documentStore } from '../../app/store/documentStore';
import { isAbortError } from '../../engine/errors';
import { format, msg, t, type MessageKey } from '../../i18n';
import { nextUntitled } from '../../model/blankSize';
import { TITLE_FIELDS, type TemplateSpec, type TitleField } from '../../model/templates/geometry';
import type { TemplateRequest, TemplateWords } from '../../workers/work/template';
import { workClient } from '../view/host';
import { openResult } from './assemble';
import { runBusy, showPagesError } from './pageOps';

/** The name the next blank document gets ("Untitled 1.pdf", then 2, …). */
export function untitledName(): string {
  const { docs, order } = documentStore.getState();
  const names = order.map((id) => docs[id]?.meta.name ?? '');
  return nextUntitled(names, (n) => t('blank.fileName', { n }));
}

const FIELD_LABEL: Record<TitleField, MessageKey> = {
  project: msg('blank.template.field.project'),
  title: msg('blank.template.field.title'),
  drawnBy: msg('blank.template.field.drawnBy'),
  date: msg('blank.template.field.date'),
  scale: msg('blank.template.field.scale'),
  revision: msg('blank.template.field.revision'),
  sheet: msg('blank.template.field.sheet'),
};

/** The words a template writes into a new document of `count` pages, made `now`. */
export function templateWords(count: number, now = new Date()): TemplateWords {
  const labels = Object.fromEntries(TITLE_FIELDS.map((f) => [f, t(FIELD_LABEL[f])])) as Record<
    TitleField,
    string
  >;
  return {
    labels,
    names: labels,
    date: format.date(now),
    sheets: Array.from({ length: count }, (_, i) =>
      t('blank.template.sheetOf', {
        n: format.number(i + 1, 0),
        total: format.number(count, 0),
      }),
    ),
  };
}

/**
 * Builds `count` pages of `width` × `height` points, blank or drawn with
 * `template`, and opens them as a new unsaved tab. Resolves the new tab's id
 * (undefined: cancelled or failed).
 */
export async function createBlankPdf(
  spec: {
    width: number;
    height: number;
    count: number;
  },
  template?: TemplateSpec,
): Promise<string | undefined> {
  const docId = documentStore.getState().activeId ?? '';
  const request: TemplateRequest | undefined =
    template && template.kind !== 'blank'
      ? {
          spec: template,
          ...(template.kind === 'sketch' ? { words: templateWords(spec.count) } : {}),
        }
      : undefined;
  try {
    const bytes = await runBusy(docId, msg('blank.creating'), async (progress, onCancel) => {
      const job = workClient().run(
        'createBlank',
        { ...spec, ...(request ? { template: request } : {}) },
        { onProgress: progress },
      );
      onCancel(() => {
        job.cancel();
      });
      return (await job.promise).bytes;
    });
    return await openResult(untitledName(), bytes);
  } catch (err) {
    if (!isAbortError(err)) showPagesError(msg('blank.failed'));
    return undefined;
  }
}
