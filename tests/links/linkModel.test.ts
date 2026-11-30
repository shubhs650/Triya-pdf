// M15-06 (D-83): what a link does (linkInfo), the Link dialog's targets and
// drafts (linkTarget), Auto-link's plan, and the Properties pane's link style.
import {
  PdfActionType,
  PdfAnnotationBorderStyle,
  PdfAnnotationSubtype,
  PdfZoomMode,
  type PdfAnnotationObject,
  type PdfLinkTarget,
} from '@embedpdf/models';
import { describe, expect, it } from 'vitest';
import {
  draftOf,
  EMPTY_DRAFT,
  inputOf,
  linkTarget,
  normalizeEmail,
  normalizeFile,
} from '../../src/features/annotate/tools/linkTarget';
import { patchFor, propsOf, readProps } from '../../src/features/annotate/properties/model';
import { covers, planAutoLinks } from '../../src/model/links/autoLinkPlan';
import { emailOf, fileName, linkInfo } from '../../src/model/links/linkInfo';
import type { RemoteGotoAction } from '../../src/model/links/linkTypes';

const goto = (pageIndex: number, mode = PdfZoomMode.FitPage, zoom?: number): PdfLinkTarget => ({
  type: 'action',
  action: {
    type: PdfActionType.Goto,
    destination: {
      pageIndex,
      zoom:
        mode === PdfZoomMode.XYZ ? { mode, params: { x: 10, y: 700, zoom: zoom ?? 0 } } : { mode },
      view: [],
    },
  },
});
const uri = (u: string): PdfLinkTarget => ({
  type: 'action',
  action: { type: PdfActionType.URI, uri: u },
});
const remote = (file: string, pageIndex: number): PdfLinkTarget =>
  ({
    type: 'action',
    action: {
      type: PdfActionType.RemoteGoto,
      destination: { pageIndex, zoom: { mode: PdfZoomMode.FitPage }, view: [] },
      file,
    } satisfies RemoteGotoAction,
  }) as PdfLinkTarget;

describe('linkInfo', () => {
  it('tells pages, spots, addresses, files and actions apart', () => {
    expect(linkInfo({ target: goto(2) }, 5)).toEqual({ kind: 'page', page: 2 });
    expect(linkInfo({ target: goto(1, PdfZoomMode.XYZ, 1.5) }, 5)).toEqual({
      kind: 'spot',
      page: 1,
      zoom: 1.5,
    });
    expect(linkInfo({ target: goto(1, PdfZoomMode.XYZ, 0) }, 5)).toEqual({ kind: 'spot', page: 1 });
    expect(linkInfo({ target: uri('https://example.com/a') }, 5)).toEqual({
      kind: 'web',
      uri: 'https://example.com/a',
    });
    expect(linkInfo({ target: uri('mailto:a%40b@example.com?subject=Hi') }, 5)).toMatchObject({
      kind: 'email',
      address: 'a@b@example.com',
    });
    expect(linkInfo({ target: uri('ftp://example.com') }, 5).kind).toBe('uri');
    expect(linkInfo({ target: remote('sheet-2.pdf', 3) }, 5)).toEqual({
      kind: 'file',
      file: 'sheet-2.pdf',
      page: 3,
    });
    expect(
      linkInfo(
        {
          target: {
            type: 'action',
            action: { type: PdfActionType.LaunchAppOrOpenFile, path: 'x.exe' },
          },
        },
        5,
      ),
    ).toEqual({ kind: 'launch', file: 'x.exe' });
  });

  it('flags what is plain without reading the file', () => {
    expect(linkInfo({ target: goto(7) }, 3)).toEqual({
      kind: 'page',
      page: 7,
      problem: 'missing-page',
    });
    expect(linkInfo({ target: undefined }, 3)).toEqual({ kind: 'none', problem: 'no-action' });
    expect(linkInfo({ target: undefined, destName: 'no-such' }, 3)).toEqual({
      kind: 'page',
      name: 'no-such',
      problem: 'missing-destination',
    });
    expect(linkInfo({ target: goto(1), destName: 'DetailA' }, 3)).toEqual({
      kind: 'page',
      page: 1,
      name: 'DetailA',
    });
  });

  it('reads an email address and a file name', () => {
    expect(emailOf('MAILTO:x@example.com')).toBe('x@example.com');
    expect(emailOf('https://example.com')).toBeNull();
    expect(fileName('details\\sheet 2.pdf')).toBe('sheet 2.pdf');
    expect(fileName('a/b/c.pdf')).toBe('c.pdf');
  });
});

describe('the Link dialog targets', () => {
  it('normalizes email addresses and file names', () => {
    expect(normalizeEmail(' mailto:Checker@Example.com ')).toBe('mailto:Checker@Example.com');
    expect(normalizeEmail('checker@example')).toBeNull();
    expect(normalizeEmail('a..b@example.com')).toBeNull();
    expect(normalizeFile('sheet-2.PDF')).toBe('sheet-2.PDF');
    expect(normalizeFile('details\\sheet-2.pdf')).toBe('details/sheet-2.pdf');
    expect(normalizeFile('../sheet.pdf')).toBe('../sheet.pdf');
    for (const bad of [
      'C:/x.pdf',
      '/etc/x.pdf',
      'file:///x.pdf',
      'https://e.com/x.pdf',
      'x.txt',
      'a//b.pdf',
    ])
      expect(normalizeFile(bad)).toBeNull();
  });

  it('builds a spot, an email and another PDF', () => {
    const spot = linkTarget(
      { kind: 'spot', spot: { page: 1, fit: 'xyz', left: 20, top: 500, zoom: 2 } },
      3,
    );
    expect(spot.target).toMatchObject({
      action: {
        type: PdfActionType.Goto,
        destination: {
          pageIndex: 1,
          zoom: { mode: PdfZoomMode.XYZ, params: { x: 20, y: 500, zoom: 2 } },
        },
      },
    });
    expect(linkTarget({ kind: 'spot', spot: null }, 3).error).toBe('spot');
    expect(
      linkTarget({ kind: 'spot', spot: { page: 5, fit: 'xyz', left: 0, top: 0, zoom: 1 } }, 3)
        .error,
    ).toBe('spot');
    expect(linkTarget({ kind: 'email', email: 'a@example.com' }, 3).target).toEqual(
      uri('mailto:a@example.com'),
    );
    expect(linkTarget({ kind: 'email', email: 'nope' }, 3).error).toBe('email');
    expect(linkTarget({ kind: 'file', file: 'b.pdf', page: '4' }, 3).target).toEqual(
      remote('b.pdf', 3),
    );
    expect(linkTarget({ kind: 'file', file: 'b.pdf', page: '0' }, 3).error).toBe('filePage');
    expect(linkTarget({ kind: 'file', file: 'b.doc', page: '1' }, 3).error).toBe('file');
  });

  it('opens on a link’s own target, and round-trips it', () => {
    const cases: PdfLinkTarget[] = [
      goto(2),
      goto(1, PdfZoomMode.XYZ, 1.25),
      uri('https://example.com/x'),
      uri('mailto:x@example.com'),
      remote('other.pdf', 4),
    ];
    for (const target of cases) {
      const draft = draftOf({ target }, 5);
      expect(linkTarget(inputOf(draft), 5).target).toEqual(
        target.type === 'action' &&
          target.action.type === PdfActionType.Goto &&
          target.action.destination.zoom.mode === PdfZoomMode.FitPage
          ? goto(2)
          : expect.objectContaining({ type: 'action' }),
      );
    }
    expect(draftOf({ target: remote('other.pdf', 4) }, 5)).toEqual({
      ...EMPTY_DRAFT,
      kind: 'file',
      file: 'other.pdf',
      filePage: '5',
    });
    expect(draftOf({ target: goto(1, PdfZoomMode.XYZ, 1.25) }, 5)).toMatchObject({
      kind: 'spot',
      spot: { page: 1, left: 10, top: 700, zoom: 1.25 },
    });
    // A link to a page that is gone, or a script: the dialog starts fresh.
    expect(draftOf({ target: goto(9) }, 5)).toEqual(EMPTY_DRAFT);
  });
});

describe('Auto-link plan', () => {
  const box = (x: number, y: number, width = 100, height = 12) => ({ x, y, width, height });
  it('leaves addresses already under a link, and counts by kind', () => {
    const plan = planAutoLinks(
      [
        {
          page: 0,
          items: [
            { uri: 'https://example.com/', kind: 'web', rect: box(10, 10) },
            { uri: 'mailto:a@example.com', kind: 'email', rect: box(10, 40) },
            { uri: 'https://example.org/', kind: 'web', rect: box(10, 70) },
          ],
        },
        { page: 1, items: [{ uri: 'https://example.net/', kind: 'web', rect: box(10, 10) }] },
      ],
      [{ page: 0, rect: box(5, 68, 120, 16) }],
    );
    expect(plan.links.map((l) => l.uri)).toEqual([
      'https://example.com/',
      'mailto:a@example.com',
      'https://example.net/',
    ]);
    expect(plan).toMatchObject({ linked: 1, web: 2, email: 1 });
  });

  it('a link that only touches the address does not cover it', () => {
    expect(covers(box(0, 0, 20, 12), box(10, 0, 100, 12))).toBe(false);
    expect(covers(box(0, 0, 80, 12), box(10, 0, 100, 12))).toBe(true);
  });
});

describe('link style in the Properties pane', () => {
  const link = (o: Partial<PdfAnnotationObject> & Record<string, unknown> = {}) =>
    ({
      id: 'l1',
      type: PdfAnnotationSubtype.LINK,
      pageIndex: 0,
      rect: { origin: { x: 0, y: 0 }, size: { width: 50, height: 10 } },
      target: uri('https://example.com'),
      ...o,
    }) as PdfAnnotationObject;

  it('offers border, colour, width and highlight, nothing of a comment', () => {
    const props = propsOf(link());
    expect(props).toEqual(expect.arrayContaining(['stroke', 'linkBorder', 'width', 'highlight']));
    expect(props).not.toContain('contents');
    expect(props).not.toContain('fill');
  });

  it('reads the border and highlight', () => {
    expect(readProps([link()])).toMatchObject({
      linkBorder: 'none',
      highlight: 'I',
      stroke: 'transparent',
    });
    expect(
      readProps([
        link({
          strokeWidth: 2,
          strokeStyle: PdfAnnotationBorderStyle.DASHED,
          strokeColor: '#FF0000',
          highlight: 'O',
        }),
      ]),
    ).toMatchObject({ linkBorder: 'dashed', highlight: 'O', stroke: '#FF0000', width: 2 });
  });

  it('writes the border, its colour and the highlight', () => {
    expect(patchFor(link(), 'linkBorder', 'none')).toMatchObject({ strokeWidth: 0 });
    expect(patchFor(link(), 'linkBorder', 'dashed')).toMatchObject({
      strokeStyle: PdfAnnotationBorderStyle.DASHED,
      strokeWidth: 1,
    });
    // A colour picked for a link without a border gives it one.
    expect(patchFor(link(), 'stroke', '#0000FF')).toMatchObject({
      strokeColor: '#0000FF',
      strokeWidth: 1,
    });
    expect(patchFor(link({ strokeWidth: 3 }), 'stroke', 'transparent')).toEqual({ strokeWidth: 0 });
    expect(patchFor(link(), 'highlight', 'P')).toEqual({ highlight: 'P' });
  });
});
