// A document's capability switches (M15-04, D-88, ADR-036): the one gate the
// UI asks before it offers a change (rule 9). Ribbon commands declare what they
// need (`requires`, commands/dispatch.ts); panes, menus, keys and pointer
// handlers ask `metaCan`/`docCan`. The workers still enforce the permission
// flags themselves (model/permissions.ts), and the Security info and the
// permission banner show the flags as they are.
import { can, switchesFor, type Need, type Switches } from '../../model/capabilities';
import { documentStore, securityOf, type DocumentMeta } from './documentStore';

/** One set per document meta (a meta is replaced, never changed, when its permissions change). */
const cache = new WeakMap<DocumentMeta, Switches>();

export function switchesOf(meta: DocumentMeta): Switches {
  let sw = cache.get(meta);
  if (!sw) {
    sw = switchesFor(securityOf(meta));
    cache.set(meta, sw);
  }
  return sw;
}

/** Whether the document allows `need`; false without a document. */
export function metaCan(meta: DocumentMeta | null | undefined, need: Need): boolean {
  return meta ? can(switchesOf(meta), need) : false;
}

/** Whether the open document `docId` allows `need`; false when it is not open. */
export function docCan(docId: string | null | undefined, need: Need): boolean {
  return docId ? metaCan(documentStore.getState().docs[docId]?.meta, need) : false;
}
