// Following a link to another PDF (/GoToR; M15-06, D-83). After the person
// says yes, the other PDF opens from an open tab with its file name; else from
// the file picked for that name earlier in this session; else the person
// picks it once. The view then goes to the link's page. Nothing is read from
// a path in the link itself: a browser can't, and it would be a way out of
// the app's own files (rule 4).
import { documentStore } from '../../app/store/documentStore';
import { fileName } from '../../model/links/linkInfo';
import { pickPdfFiles, type OpenedFile } from '../../storage/fileAccess';
import { openFiles } from '../open/openDocument';
import { goToPage, viewReady } from '../view/controller';
import { closeLinkDialog, linkStore, type PendingFile } from '../view/links';
import { recordJump } from '../view/viewHistory';

const key = (spec: string): string => fileName(spec).toLowerCase();

/** Files picked for a link's name, kept for this session only. */
const picked = new Map<string, OpenedFile>();

/** The open tab whose file name is the link's, or null. */
export function openTabFor(spec: string): string | null {
  const s = documentStore.getState();
  const want = key(spec);
  return s.order.find((id) => s.docs[id]?.meta.name.toLowerCase() === want) ?? null;
}

/** Whether a file was picked for this name before (it opens without asking again). */
export const hasPicked = (spec: string): boolean => picked.has(key(spec));

/** How long a just-opened tab may take to lay out its pages. */
const MOUNT_WAIT_MS = 8000;

/** Selects `docId` and goes to `page` once its pages are laid out. */
function showPage(docId: string, page: number): void {
  const s = documentStore.getState();
  if (s.activeTab !== docId) s.activate(docId);
  const started = performance.now();
  const go = (): void => {
    const d = documentStore.getState();
    if (d.activeTab !== docId) return;
    if (!viewReady(docId)) {
      if (performance.now() - started < MOUNT_WAIT_MS) requestAnimationFrame(go);
      return;
    }
    const count = d.docs[docId]?.meta.pageCount ?? 1;
    goToPage(Math.min(Math.max(0, page), count - 1));
  };
  go();
}

/**
 * "Open it": the pending link's PDF, from a tab, the file picked before, or a
 * file the person picks now. Resolves false when nothing opened (picker closed).
 */
export async function openPendingFile(): Promise<boolean> {
  const p: PendingFile | null = linkStore.getState().pendingFile;
  if (!p) return false;
  recordJump();
  const tab = openTabFor(p.file);
  if (tab) {
    closeLinkDialog();
    showPage(tab, p.page);
    return true;
  }
  let file = picked.get(key(p.file));
  if (!file) {
    const files = await pickPdfFiles();
    file = files[0];
    if (!file) return false;
    picked.set(key(p.file), file);
  }
  closeLinkDialog();
  const [id] = await openFiles([file]);
  // Already open under another name: the open tab of that file.
  const opened = id ?? documentStore.getState().activeTab;
  if (!opened) return false;
  showPage(opened, p.page);
  return true;
}

/** Forget the files picked (tests). */
export function forgetPicked(): void {
  picked.clear();
}
