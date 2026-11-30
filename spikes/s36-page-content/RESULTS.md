# Spike S36 — page content and page labels (M15-02)

Task M15-02 of [docs/plan/M15.md](../../docs/plan/M15.md) §2 (D-82, D-86; ADR-036). Input for
**ADR-036 Amendment 2**. No feature code: the spike lives in `spikes/s36-page-content/`. The only
change outside it exports two helpers of the vector overlay (`pageResources`, `pairLayers` in
`src/workers/work/vectorOverlay.ts`) so the spike reuses them as they are. The page corpus it uses is
`e2e/fixtures/page-corpus/` → [`Synthetic PDF Corpus/pages/`](../../Synthetic%20PDF%20Corpus/pages/README.md).

**Verdict: works with workarounds (agent side). Waiting on the owner's check.** Another PDF's page
goes onto a page as page content on a layer, in front or behind. The page's own content streams are
never opened or rewritten, so the change is one incremental Ctrl+S, and a move rewrites under
1 kB. The source's layers come in as sub-layers in their own nesting and states. Page marks are text
in a font that ships with the app (one embedded subset per face for the whole document) and images
on their own layers, with print-only and screen-only working in PDFium (the app, its print, and
Chrome and Edge). Page labels written as a number tree read back as written. Four findings change how
the tasks must be built (below). The owner's files are in
[`Synthetic PDF Corpus/pages/interop/`](../../Synthetic%20PDF%20Corpus/pages/interop/), and the
checklist is [OWNER-CHECK.md](OWNER-CHECK.md).

## The route

One route serves Import as layer (M15-11) and Page Marks (M15-12): the comment-transfer route of M4-20
(ADR-018), already in the app.

1. **Work worker.** It reads the document's current state (the file as saved plus the Render
   worker's snapshot tail) and builds whole objects, numbered from the first free number
   (`edit.ts`). In an encrypted target (Standard handler), strings and streams are encrypted with
   each object's key, as `transfer.ts` does.
2. **Render worker.** `SaveTracker.applyObjects(docId, objects, firstNew, 'modify')` reopens the
   document under the same id. That is one undo step (the page operations' snapshot), and the next
   Ctrl+S writes the objects as one incremental revision. Rule 9: capability modify.

A page's Triya content sits around its own streams:

```
/Contents [ Behind  <the page's own streams, untouched>  Front ]
Behind:  /OC /TrL12 BDC q /TrG14 gs <matrix> cm /TrX13 Do Q EMC …  q
Front:   Q  /OC /TrL20 BDC q … Do Q EMC …  (page marks) …
```

Behind ends with `q` and Front starts with `Q`. The page's own content is wrapped in `q … Q`, starts
from the initial graphics state as before, and nothing it leaves behind reaches what is drawn in
front. Every change rewrites Behind and Front in place, under the same numbers, from the list in the
page's Triya data:

```
page /PieceInfo << /TriyaPDF << /LastModified (D:…) /Private << …(the measurements' /Items stay)…
  /Content << /V 1 /Behind 31 0 R /Front 32 0 R
    /Imports [ << /Id (imp-overlay) /L 12 0 R /X 13 0 R /Z /Front /P [cx cy scale turn] /S [w h] /O 1 >> ]
    /Marks [ << /Id (footer) /L 20 0 R /K /Footer >> ] >> >> >> >>
catalog /PieceInfo /TriyaPDF /Private /PageMarks [ << /Id … /T (Sheet {sheet} · Page {page} of {total}) /Spot /bottom-centre
  /Fam (inter) /Sz 8 /C [0 0 0] /O 1 /U /both /Mg 3 /L 20 0 R /Fonts [40 0 R] >> … ]
```

Resource names are `Tr` + a letter + the object number, so one object has one name on every page.

## Import as layer

`importLayer.ts`:

- **The form:** PDFium (the Work worker's copy) makes a scratch document with one form per source
  page (`FPDF_NewXObjectFromPage`, as the vector overlay does). The drawing, fonts and images are
  copied untouched and comments are left out. The source's `/Rotate` and `/CropBox` are folded into
  the form's `/BBox` and `/Matrix`, so the form always draws the source **as displayed**, in a box
  `[0 0 W H]`.
- **The copy into the target:** the form's whole graph, once. One form serves every target page.
  On 500 pages, the import copies 8 objects in total.
- **Placement:** set in the target page's displayed space (centre, scale, turn clockwise as seen),
  and turned into the `cm` matrix with the target page's `/CropBox` and `/Rotate` (`placement.ts`).
  The results are upright and in place on a `/Rotate 90` page and inside an offset crop box (pack 2,
  and unit tests).
- **Opacity:** an ExtGState with `/ca /CA`, and the form becomes an isolated transparency group
  (`/Group << /S /Transparency /I true >>`), so overlapping lines inside it do not add up.
- **Tint:** the overlay's Recolourer (`model/compare/vector/recolour.ts`) makes a recoloured copy of
  the form before it is copied. It keeps lightness, and paper stays white. Its colour is 0–255 per
  channel (a first try passed 0–1 and drew grey).
- **Source layers:** `pairLayers` pairs each source group with PDFium's copy of it, and the copier
  pairs that copy with the target object. The source's `/Order` is mapped onto the copies (nesting
  and labels kept, unused groups dropped). It is listed under the new layer: `[newLayer [Grid
Columns [Setting-out] Notes]]`. Groups that were off in the source stay off. Content inside the
  form stays inside the new layer's `BDC`, so hiding the new layer hides all of it, and hiding a
  sub-layer hides only its part.
- **Behind:** the title block's white wipe-out covers the letterhead behind page 1, which shows that
  the letterhead is under the drawing.
- **Move or resize:** `moveImport` changes only the placement. The Ctrl+S after it wrote **938
  bytes, 2 objects** (the page and its Front stream; Behind did not change).

## Page marks

`marks.ts`:

- **Text** is shaped with HarfBuzz in Inter (a font that ships with the app), by the comment-font
  pipeline (D-52: `layout`, `content`, `fontObjects`). **One** Type0 subset per face serves the whole
  document. It holds every glyph the marks use on any page plus the digits 0–9, so the usual update
  after a page operation writes no font. It is rewritten in place (same numbers, a larger subset)
  only when new text needs a glyph it lacks; in the 500-page run that happened once, for a "G" in a
  new sheet name. Every mark font in the packs is an embedded Type0 subset (`HMYHNE+Inter-Regular`),
  and no standard 14 or system font is used.
- **Spots:** six header and footer spots, centre, and diagonal (along the page's diagonal), all
  upright as displayed.
- **Fields:** `{page} {total} {sheet} {date} {file}`. `{sheet}` is the page label.
- **Images:** an image XObject drawn at a size in points (the logo in pack 3).
- **Layers:** one layer per mark, listed under the label "Page marks" (a string at the head of the
  `/Order` array, which viewers show as a heading and do not switch). Switching every mark layer
  off gives the page exactly as it was (0 pixels differ in PDFium).
- **After a page delete or insert:** the labels are written again, and the marks are drawn again
  from the settings in the catalog (`readMarks` → `applyMarks`), in the same change. Pack 3 shows
  "Page n of 5" after the delete, "of 6" after the insert, and every footer's sheet number right.

## Print only and screen only (finding 1)

PDFium (the app's tiles, its print with `FPDF_PRINTING`, and the Chrome and Edge viewer) applies a
group's `/Usage` **before** `/D` and its `/AS`. A `/View /ViewState /ON` therefore keeps a layer on
screen even when `/D` turns it off, so the Layers pane could not hide it. The working encoding:

| Mark        | Group `/Usage`                                             | `/D /AS`              | Result in PDFium                                                    |
| ----------- | ---------------------------------------------------------- | --------------------- | ------------------------------------------------------------------- |
| Both        | none                                                       | none                  | shown on screen and in print, switchable                            |
| Screen only | `/Print << /PrintState /OFF >>` only                       | Print event           | on screen: follows `/D`, switchable (0 pixels when off); print: out |
| Print only  | `/Print << /PrintState /ON >> /View << /ViewState /OFF >>` | View and Print events | never on screen (also not when switched on); print: in              |

Measured on pack 3, page 1 (pixels of the mark's colour): screen shows screen-only 480 and
print-only 0, and print shows screen-only 0 and print-only 464. Poppler (`pdftoppm`) ignores usage
and shows both on screen. How Acrobat Reader and the second editor treat them is the owner's
question. The same rule matters for M15-01/M15-03: a file's own group with a `/View` usage cannot be
switched by a layer copy that rewrites only `/D` (sent to the M15-01 thread).

## Page labels (finding 2)

`labels.ts`:

- `rangesFor` turns the wanted labels into the fewest ranges. A run of prefix + consecutive numbers
  is one range (`P-101`…`P-103` → `/P (P-) /S /D /St 101`), anything else is a one-page free name
  ("Cover"). `labelsOf(rangesFor(x))` is `x` for every case tested, including leading zeros and a
  2,000-sheet run (one range).
- `numberTree` writes `/PageLabels << /Nums […] >>` starting at page 0. PDFium (the app's own
  reader, `pageLabels.ts`) reads pack 4 back as written: Cover, P-101, P-102, P-103, E-201, D-301.
  It also reads the corpus file 05 (roman, decimal, prefix with a start, free names) right.
- **PDFium neither writes nor moves page labels.** After a page delete the tree is still keyed by
  the old page numbers, so P-102's label lands on the sheet that was P-103. M15-10 must keep the
  sheet name per page in its own data and write `/PageLabels` again after every insert, delete or
  move, in the same undo step. Pack 3 does exactly that.
- **Chrome and Edge's viewer does not show page labels.** Its page box says "2 / 6", not "P-101"
  (picture `chrome-4-p2-labels.png`). Acrobat Reader is expected to show "P-101 (2 of 6)": the
  owner's check.

## 500 pages (finding 3)

`npm run spike:s36` on the generated 500-page A3 set (488 kB). The times are Node on the
container, in the workers in the app (rule 1).

| Step                                   | Change: build + apply | Objects | Ctrl+S tail    |
| -------------------------------------- | --------------------- | ------- | -------------- |
| Sheet labels + header + footer, 500 pp | 281 + 73 ms           | 1,508   | 622 kB         |
| Update after deleting page 10          | 529 + 173 ms          | 1,498   | 279 kB (502)   |
| Update after inserting a page at 1     | 346 + 127 ms          | 1,506   | 283 kB (509)   |
| Labels only (3 ranges)                 | 1 object              | 1       | 1.1 kB         |
| Import a letterhead behind every page  | 583 + 115 ms          | 1,511   | 477 kB (1,011) |
| Move it on one page                    | 3 objects             | 3       | 1.1 kB (2)     |

- A field that changes on every page ("of {total}") rewrites every page's Front stream after a
  page operation: about **560 bytes a page**. The page dictionaries are not rewritten, because the
  streams keep their numbers. It is one change and one save. In the app the build runs in the Work
  worker in slices with progress and Cancel (rule 2); 0.7 s for 500 pages is well inside it.
- The first application writes each page dictionary once (new `/Contents`, resources, Triya data):
  about 1.2 kB a page with both streams.
- **Room to save:** a Behind stream that holds only `q` (no import behind) could be one shared
  object for all pages, and so could identical resource dictionaries. M15-12 can take this if the
  owner finds the size too large; the design does not depend on it.

## The float trap of the semantic save (finding 4)

After `applyObjects` the save is semantic: it compares each object PDFium writes with the file. It
compares numbers to 1e-6, but PDFium writes reals as float32 (`1190.551` → `1190.55103`). So every page
whose box is not exact in float32 is written again, unchanged, by the first save after the reopen.
Pack 4 (labels only) wrote the catalog **and all six page dictionaries** (1.2 kB). The same happens
today after any page operation. The fix is small: compare reals as float32
(`Math.fround(a) === Math.fround(b)`) in `save/semantic.ts`. It is proposed for M15-10 (the first
task on this route) with its own test. The spike does not change it.

## Other viewers checked here

- **PDFium** (the app, Chrome and Edge): everything as described above, including the switches.
  The checks (`run-node.ts`):
  - with the import layers off, the pages equal the original (0 pixels of 3 pages differ);
  - with Columns off, the red squares go (2,017 → 780 red pixels);
  - with Notes on, its text appears.
- **Chromium's own PDF viewer** (headless, `viewer-shots.ts`): imports in front and behind, the
  tint and opacity, the turned and cropped targets, and every page mark look as in PDFium.
  Print-only stays hidden, and the page box shows numbers, not labels.
- **Poppler** (`pdftoppm`): the drawing is right and source groups that are off stay off. It
  ignores `/Usage`, so it shows print-only marks on screen.
- **qpdf --check:** no errors in any pack.
- Every save of every pack leaves every page's own content stream unwritten.

## Running it

```sh
npm run corpus:pages            # write the page corpus (--check: verify it is current)
npm run spike:s36               # build the packs, check them, 500-page numbers → test-results/s36-node.json
npm run spike:s36 -- --pictures <dir>   # also PDFium pictures (screen and print)
node --import ./spikes/shared/ts-ext.ts spikes/s36-page-content/viewer-shots.ts <dir>   # Chromium viewer pictures
npx vitest run spikes/s36-page-content   # the findings as tests (13)
```
