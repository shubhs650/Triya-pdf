// E2E-only probe for the collaboration groundwork (M15-04, D-88): the markup
// events announced since `start`, and a markup's original author. Never shipped.
import { originalAuthor } from '../features/collab/authors';
import { onMarkupEvent, type MarkupEvent } from '../features/collab/markupEvents';
import type { TestHook } from './hook';

export function registerCollabProbe(hook: TestHook): void {
  let log: MarkupEvent[] = [];
  let off: (() => void) | null = null;
  hook.capabilities['collab'] = {
    /** Starts (again) recording markup events. */
    start: () => {
      off?.();
      log = [];
      off = onMarkupEvent((e) => {
        log.push(e);
      });
    },
    events: () => log.map((e) => ({ ...e })),
    author: (docId: string, nm: string) => originalAuthor(docId, { id: nm }) ?? null,
  };
}
