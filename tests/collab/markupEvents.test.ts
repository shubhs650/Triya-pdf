// The typed markup event stream (M15-04, D-88, ADR-036): one stream of
// annotation:created / :updated / :deleted, each with the document id, the
// page and the markup's /NM. Test-first: the bus, and the index that turns a
// reload of a document's annotations (a paste, an import, a page change and
// their undo) into the same events.
import { describe, expect, it } from 'vitest';
import {
  MarkupEventBus,
  MarkupIndex,
  isTracked,
  type MarkupEvent,
} from '../../src/model/markupEvents';

const LINK = 2;
const SQUARE = 5;
const POPUP = 16;
const WIDGET = 20;

const a = (id: string, pageIndex: number, type = SQUARE, author?: string) => ({
  id,
  pageIndex,
  type,
  ...(author === undefined ? {} : { author }),
});

describe('MarkupEventBus', () => {
  it('delivers every event to every listener in order, and stops after off', () => {
    const bus = new MarkupEventBus();
    const seen: MarkupEvent[] = [];
    const off = bus.on((e) => seen.push(e));
    const e1: MarkupEvent = {
      type: 'annotation:created',
      docId: 'd',
      page: 0,
      nm: 'x',
      subtype: SQUARE,
    };
    const e2: MarkupEvent = {
      type: 'annotation:deleted',
      docId: 'd',
      page: 0,
      nm: 'x',
      subtype: SQUARE,
    };
    bus.emit(e1);
    bus.emit(e2);
    off();
    bus.emit(e1);
    expect(seen).toEqual([e1, e2]);
  });

  it('a failing listener does not stop the others', () => {
    const bus = new MarkupEventBus();
    const seen: string[] = [];
    bus.on(() => {
      throw new Error('boom');
    });
    bus.on((e) => seen.push(e.nm));
    bus.emit({ type: 'annotation:updated', docId: 'd', page: 1, nm: 'y', subtype: SQUARE });
    expect(seen).toEqual(['y']);
  });
});

describe('what the stream covers', () => {
  it('markups and links, never form fields or pop-ups', () => {
    expect(isTracked(SQUARE)).toBe(true);
    expect(isTracked(LINK)).toBe(true);
    expect(isTracked(WIDGET)).toBe(false);
    expect(isTracked(POPUP)).toBe(false);
  });
});

describe('MarkupIndex', () => {
  it('the first load is the baseline: no events', () => {
    const idx = new MarkupIndex();
    expect(idx.load('d', [a('x', 0), a('y', 2)])).toEqual([]);
    expect(idx.has('d', 'x')).toBe(true);
  });

  it('a change made through the editor is announced once, with its page', () => {
    const idx = new MarkupIndex();
    idx.load('d', [a('x', 0)]);
    expect(idx.apply('d', 'create', a('n', 3))).toEqual({
      type: 'annotation:created',
      docId: 'd',
      page: 3,
      nm: 'n',
      subtype: SQUARE,
    });
    expect(idx.apply('d', 'update', a('x', 0))?.type).toBe('annotation:updated');
    expect(idx.apply('d', 'delete', a('x', 0))).toEqual({
      type: 'annotation:deleted',
      docId: 'd',
      page: 0,
      nm: 'x',
      subtype: SQUARE,
    });
    expect(idx.has('d', 'x')).toBe(false);
  });

  it('form fields and pop-ups are not announced', () => {
    const idx = new MarkupIndex();
    idx.load('d', []);
    expect(idx.apply('d', 'create', a('f', 0, WIDGET))).toBeNull();
    expect(idx.apply('d', 'create', a('p', 0, POPUP))).toBeNull();
  });

  it('a reload announces what was added, removed or moved to another page', () => {
    const idx = new MarkupIndex();
    idx.load('d', [a('keep', 0), a('gone', 1), a('moved', 2), a('field', 0, WIDGET)]);
    const events = idx.load('d', [
      a('keep', 0),
      a('moved', 0),
      a('new', 1),
      a('field2', 0, WIDGET),
    ]);
    expect(events).toEqual([
      { type: 'annotation:deleted', docId: 'd', page: 1, nm: 'gone', subtype: SQUARE },
      { type: 'annotation:updated', docId: 'd', page: 0, nm: 'moved', subtype: SQUARE },
      { type: 'annotation:created', docId: 'd', page: 1, nm: 'new', subtype: SQUARE },
    ]);
  });

  it('a reload with nothing changed announces nothing', () => {
    const idx = new MarkupIndex();
    const list = [a('x', 0), a('y', 4)];
    idx.load('d', list);
    expect(idx.load('d', list)).toEqual([]);
  });

  it('keeps documents apart and forgets a closed one', () => {
    const idx = new MarkupIndex();
    idx.load('d1', [a('x', 0)]);
    idx.load('d2', []);
    expect(idx.has('d2', 'x')).toBe(false);
    idx.forget('d1');
    expect(idx.has('d1', 'x')).toBe(false);
    // Loaded again after it was forgotten: a new baseline.
    expect(idx.load('d1', [a('x', 0)])).toEqual([]);
  });

  it('an edit before the first load is announced and joins the baseline', () => {
    const idx = new MarkupIndex();
    expect(idx.apply('d', 'create', a('n', 0))?.type).toBe('annotation:created');
    expect(idx.load('d', [a('n', 0)])).toEqual([]);
  });

  it('remembers the author each markup had when first seen', () => {
    const idx = new MarkupIndex();
    idx.load('d', [a('x', 0, SQUARE, 'Asha')]);
    expect(idx.firstAuthor('d', 'x')).toBe('Asha');
    // Another /T typed in, then a reload: still the first one.
    idx.apply('d', 'update', a('x', 0, SQUARE, 'Ben'));
    expect(idx.firstAuthor('d', 'x')).toBe('Asha');
    idx.load('d', [a('x', 0, SQUARE, 'Ben')]);
    expect(idx.firstAuthor('d', 'x')).toBe('Asha');
    // Created here: the /T it was made with.
    idx.apply('d', 'create', a('n', 1, SQUARE, 'Chen'));
    expect(idx.firstAuthor('d', 'n')).toBe('Chen');
    expect(idx.firstAuthor('d', 'nope')).toBeUndefined();
  });

  it('a markup deleted and brought back by Undo is seen again as it comes back', () => {
    const idx = new MarkupIndex();
    idx.load('d', [a('x', 0, SQUARE, 'Asha')]);
    idx.apply('d', 'delete', a('x', 0, SQUARE, 'Asha'));
    idx.apply('d', 'create', a('x', 0, SQUARE, 'Asha'));
    expect(idx.firstAuthor('d', 'x')).toBe('Asha');
  });
});
