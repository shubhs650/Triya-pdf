# Spike S35 — layers (M15-01)

Task M15-01 of [docs/plan/M15.md](../../docs/plan/M15.md) §1 (D-80, D-81; ADR-036). Input for
**ADR-036 Amendment 1**. No feature code: the spike lives in `spikes/s35-layers/`, and the layer
corpus it uses is `e2e/fixtures/layer-corpus/` →
[`Synthetic PDF Corpus/layers/`](../../Synthetic%20PDF%20Corpus/layers/README.md). The only change
outside the spike lets the comparison corpus's annotation writer add dictionary entries (`/OC`).

**Verdict: works, with two rules the writer must follow, waiting on the owner's check.**

1. A markup on a layer needs **both** `/OC` on the annotation **and** its appearance content wrapped
   in `/OC /name BDC … EMC`. PDFium (our engine, our print, and the Chrome and Edge viewer) ignores an
   annotation's `/OC` and hides only marked content. With both, every markup kind follows its layer
   on screen and in print in PDFium, pdf.js and Poppler (56 of 56 markups, every scenario), and a
   save by Triya PDF, by PDFium's full rewrite or by another program keeps all of it.
2. A group with `/Usage /View` is decided by its usage, not by `/D`, in PDFium. So a screen copy
   that switches such a layer must drop `/View` from its usage, and a never-print markup layer is
   written with `/Print` usage only. Today's `layerCopy.ts` cannot hide the corpus's never-print
   "Viewport frames" layer in PDFium; the spike's copy can.

Drawing layer switches use **one view copy** per document for layers and Thin Lines together: the
document's own bytes on the WASM heap, plus PDFium's section only after page content changed, plus
a small layer patch. It opens in 5 ms on the 500-page contract and 34 ms on a 61.5 MB drawing, with
less than half the memory of today's comparison route. Print and Print-Ready use a print copy built
in the Work worker. The owner's pack is in `Synthetic PDF Corpus/layers/interop/` and his checklist
is [OWNER-CHECK.md](OWNER-CHECK.md).

Engines run here: PDFium (the app's build through EmbedPDF, screen and `FPDF_PRINTING`), pdf.js
4.10.38 (display and print intents), Poppler 24.02 (`pdftoppm`, screen), and Chromium's own viewer
for the pictures. Acrobat Reader and the second desktop editor are the owner's check.

## The layer corpus (D-80, D-81)

`npm run corpus:layers` writes five self-made files and a manifest (`LAYERS_MANIFEST.json`: each
file's layers with their object numbers, nesting, default, print usage and lock, what each layer
draws, a probe point per layer, the markups and the links). `--check` fails when the files are out
of date. All files pass `qpdf --check`.

| File                               | What it holds                                                                                                                                                                                                    |
| ---------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `01_cad_plan_8_layers.pdf`         | A2 ground floor plan, 8 top layers (grid, walls, piping, electrical, text, dimensions, viewport frames that never print, a locked title block) and 4 sub-layers; a layer legend                                  |
| `02_layers_off_by_default.pdf`     | The same plan with `/BaseState /OFF`: piping, electrical, their sub-layers and dimensions off in `/D`                                                                                                            |
| `03_markups_on_layers.pdf`         | 10 markups and measurements already on markup layers under a "Markups" heading (one layer off, one locked)                                                                                                       |
| `04_offpage_markups_and_links.pdf` | 3 A3 sheets: markups lying partly or wholly off the page, a crop box, and 17 links of every kind (page views, named destinations, web, mail, another PDF, launch, script, broken and empty ones; several styles) |
| `05_encrypted_layers.pdf`          | The plan, AES-128 encrypted (open password `layers-open`, owner `layers-owner`)                                                                                                                                  |
| 06 (test time)                     | `layeredContract()`: 500 pages, 4 layers (body, redlines, signatures, a never-print draft mark), 1.1 MB, built in 92 ms                                                                                          |
| 07 (test time)                     | `bigLayeredDrawing()`: A0 plan, 61.5 MB, a survey raster layer of images and 3,000 service lines on the plan's 12 layers                                                                                         |

## Markups on layers: four ways compared

One red square per way, on a layer off in `/D` and on a never-print layer (`checkMatrix`). "Hidden"
is right everywhere except the never-print row on screen.

| Way                                       | Layer off: PDFium | Poppler | pdf.js | Never print: PDFium print | pdf.js print |
| ----------------------------------------- | ----------------- | ------- | ------ | ------------------------- | ------------ |
| `/OC` on the markup                       | **drawn**         | hidden  | hidden | **drawn**                 | hidden       |
| `/OC` on its appearance form              | **drawn**         | drawn   | drawn  | **drawn**                 | **drawn**    |
| appearance content in `BDC`               | hidden            | hidden  | hidden | hidden                    | hidden       |
| `/OC` on the markup + appearance in `BDC` | hidden            | hidden  | hidden | hidden                    | hidden       |

The last row is the proposal. `/OC` on the markup is the standard's own mark (ISO 32000-1 §12.5.2)
and what other editors read to list a markup under its layer; the wrapped appearance makes PDFium
agree. The group goes in the appearance form's `/Resources /Properties` (as `/TriyaL`).

## The pack (owner's files)

`npm run spike:s35 -- pack` builds them on the app's own engine (markups made by PDFium and
EmbedPDF as the Render worker makes them, measurements with S34's appearances, Ctrl+S), then
`markupLayers.ts` writes the layers as one incremental update.

| File                                  | Question                                                                                                                                                     | Size   |
| ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------ |
| `S35_1_markups_on_layers.pdf`         | 56 markups: every measurement kind (S34's pack) and 13 comment kinds, on Markups (two sub-layers), Measurements, a layer off by default, and one on no layer | 261 kB |
| `S35_2_lock_and_print.pdf`            | On plan 01: markup layers that never print, print only, and a locked one; the drawing's own never-print and locked layers                                    | 25 kB  |
| `S35_3_save_and_keep.pdf`             | On plan 02: four markups on two layers, to save in another viewer and check again                                                                            | 22 kB  |
| `S35_4_default_written.pdf`           | Plan 01 with Walls and Electrical hidden as "Save as file's default" would write it                                                                          | 10 kB  |
| `S35_5_encrypted_default_written.pdf` | The same on the encrypted file                                                                                                                               | 12 kB  |

### What the engines show (`checkMarkups`, `checkProbes`)

A markup counts as shown when its box changes between a picture with and one without annotations.
A drawing layer counts as shown when its legend swatch is inked.

| File, scenario                                       | PDFium                 | Poppler    | pdf.js                 |
| ---------------------------------------------------- | ---------------------- | ---------- | ---------------------- |
| S35_1 default / Markups hidden / Measurements hidden | 56/56 each             | 56/56 each | 56/56 each             |
| S35_1 print                                          | 56/56                  | (no print) | 56/56                  |
| S35_2 default                                        | 5/5                    | 4/5 (1)    | 5/5                    |
| S35_2 print; Markups hidden + print                  | 5/5, 5/5               | (no print) | 5/5, 5/5               |
| S35_3 default                                        | 4/4                    | 4/4        | 4/4                    |
| Corpus 01, 02, 05, S35_4, S35_5: 13 legend probes    | 13/13 screen and print | 13/13      | 13/13 screen and print |
| Screen copy hiding Walls + Viewport frames (S35)     | 13/13                  | 13/13      | (runtime switch)       |
| The same with today's `layerCopy.ts`                 | **12/13** (2)          | 13/13      | —                      |
| Encrypted screen copy (S35)                          | 13/13                  | 13/13      | —                      |

(1) Poppler ignores `/AS`, so it shows the print-only stamp on screen. A known viewer difference;
nothing the file can do about it except not offering print-only layers (see the owner's question).
(2) The never-print Viewport frames layer stays shown: its `/Usage /View /ViewState /ON` wins over
`/D /OFF` in PDFium (the M15-02 thread found the same).

**Sub-layers.** When a parent markup layer is hidden, a child marked with its own group ("Site
walk") stays shown in all three engines: the standard leaves nesting in `/Order` to the viewer's
panel. A child marked with a membership dictionary (`/OCMD /OCGs [parent child] /P /AllOn`, "Client
review") hides with its parent everywhere. pdf.js's own switch for a drawing parent (Piping,
Electrical) does not hide its sub-layers either. So: markups on a sub-layer point to an `/OCMD`, and
Triya PDF's own switch hides a parent's sub-layers with it.

**Lock.** `/D /Locked` is written for locked markup layers and kept by every save below. No engine
here has a layer panel to show it; it is the owner's check in Acrobat Reader and the second editor.

### What a save elsewhere keeps (`checkSaves`)

| Route                                                | S35_1: markups still on layers | wrapped appearances | layers | `/Order` | hidden stays hidden (PDFium) |
| ---------------------------------------------------- | ------------------------------ | ------------------- | ------ | -------- | ---------------------------- |
| as written                                           | 55/55                          | 55                  | 5      | —        | yes                          |
| Triya PDF: a note added, Ctrl+S (incremental)        | 55/55                          | 55                  | 5      | kept     | yes                          |
| PDFium full rewrite (Save Optimized; PDFium editors) | 55/55                          | 55                  | 5      | kept     | yes                          |
| qpdf rewrite into object streams                     | 55/55                          | 55                  | 5      | kept     | yes                          |

S35_3 gives the same (4/4, 14 layers, order kept). Another desktop editor's save is the owner's
check (S35_3).

### The app's annotation tiles

The app draws markups on screen one by one (`annotTiles.ts`, `EPDF_RenderAnnotBitmap`), from the
document, not a copy. That call draws a markup on a layer that is off (the hidden polygon: 460
pixels). So **M15-05 hides markups by layer in the app itself** (it must anyway, since a layer
switch is a view only and comments never come from the copy).

## Drawing layer switches on screen (`route.ts`)

One `ViewCopies` per document in the Render worker (grown from Thin Lines' `ThinCopies`):

```
copy = the document's bytes already on the WASM heap (not copied)
     + PDFium's incremental section   (only after the page content changed in place)
     + the layer patch                 (only when a layer differs from the file's default)
```

opened with `FPDF_LoadCustomDocument` and registered in EmbedPDF's cache, keyed by (layer states,
thin). Thin Lines walks each page as it loads, as today; layers need no walk. Comments keep coming
from the document's annotation tiles.

| Measured                                        | 06: 500-page contract (1.1 MB), hiding Redlines | 07: drawing (61.5 MB), hiding Survey raster + Walls |
| ----------------------------------------------- | ----------------------------------------------- | --------------------------------------------------- |
| Document open                                   | 15 ms                                           | 81 ms                                               |
| Copy: slice + patch + open                      | 0.6 + 3.1 (473 B) + 1.2 = **5.2 ms**            | 31.1 + 1.9 (702 B) + 0.7 = **34 ms**                |
| First tile (512 px): document / copy            | 7 / 6 ms                                        | 260 / 145 ms                                        |
| WASM heap growth: view copy / today's route (3) | 0 / 0 MB (4)                                    | **49 / 129 MB**                                     |
| Legend probes                                   | right                                           | right                                               |
| With Thin Lines: copies open, tile              | 1 copy, 3 ms                                    | 1 copy, 3,020 paths thin, 61 ms                     |
| After a change: PDFium section → copy           | 196 kB → 11 ms                                  | 61.5 MB → 1.8 s                                     |
| After a change: Ctrl+S's narrow tail → copy     | 1.0 kB → 34 ms                                  | 1.0 kB → 4.1 s (5)                                  |
| Print copy (Work worker): patch                 | 2.7 ms; draft mark and redlines out             | 43 ms; raster, walls and viewport frames out        |

(3) Today's comparison route: a second buffer holding the whole file plus the patch, opened as a
new document. Heap growth counts opening the copy and drawing its first tile; the copy's 49 MB is
most likely its own decode of the page's images (the document's are cached apart), which a second
buffer pays too, on top of the second 61.5 MB. (4) The heap had room for the small contract both
ways. (5) The narrow tail is tiny but the save tracker builds it with PDFium's whole incremental
save (the cost behind issue #187), so it is slower, not faster.

**The slice.** The patch builder reads the catalog, `/OCProperties` and the groups with the Work
worker's object reader, which awaits; a render meanwhile may grow the heap, so the spike copies the
opened bytes off the heap first (31 ms on 61.5 MB). M15-03 can read those few objects once per
document and build every later patch from them (about 2 ms), copying nothing.

**After a change.** Only page content changed in place (a page operation, a flatten) needs the
section, as for Thin Lines today; adding or editing markups does not, since the copy never draws
comments. The 1.8 s on the 61.5 MB drawing is PDFium's section, paid once per such change, not per
switch; M15-03 keeps the section per change.

## Print and Print-Ready as shown

The Work worker builds the print copy from its live bytes with the same patch in "print" mode: each
switched group gets `/Usage /Print /PrintState` = shown and not never-print, and `/View` is dropped.
Never-print layers stay out (the contract's draft mark, the drawing's viewport frames) and hidden
layers stay out (redlines, raster, walls); 2.7 ms and 43 ms. "Save as file's default" keeps `/Usage`
and `/AS` as the file has them (S35_4, S35_5: right in print in PDFium and pdf.js).

## Encrypted files

`layerCopy.ts` refuses encrypted files today. The spike's patch reads them with the password,
re-encrypts the strings it writes with each object's key, and keeps `/Encrypt` and `/ID` in the new
trailer. The encrypted screen copy, the default written into it (S35_5), and opening it with the
password in PDFium, Poppler and pdf.js are all right.

## Proposals for the tasks

**M15-03 (drawing layers):**

1. One `ViewCopies` per document replaces Thin Lines' `ThinCopies` (layers and Thin Lines in one
   copy; at most one copy per document).
2. The layer patch moves from `layerCopy.ts` to the spike's `viewPatch` rules: rewrite `/D` (ON and
   OFF lists, BaseState ON), drop `/AS` on screen, drop `/View` from switched groups' `/Usage`,
   keep `/Encrypt` and `/ID`, read and re-encrypt encrypted files, more than one object per update.
3. The print copy is built in the Work worker ("print" mode); "Save as file's default" writes `/D`
   only and keeps `/Usage` and `/AS`.
4. Hiding a parent layer hides its sub-layers in the patch (the state of each group is written).
5. Read the layer objects once per document; build patches from them without slicing the bytes.
6. PDFium's section only after page content changes, kept per change.

**M15-05 (markup layers):**

1. Write `/OC` on the markup (and its pop-up) **and** wrap its appearance streams (`/N`, `/R`,
   `/D`) in `/OC /TriyaL BDC … EMC` with the group in `/Resources /Properties`. Wrap again whenever
   the app regenerates an appearance.
2. Markups on a sub-layer point to an `/OCMD` (`/P /AllOn`, parent and child); `/Order` nests the
   sub-layer under its parent under the "Markups" heading.
3. A never-print layer gets `/Usage /Print /PrintState /OFF` only (no `/View`), and a print `/AS`
   event lists it; `/D /Locked` for locked layers.
4. The app hides markups by layer itself (annotation tiles draw them regardless).
5. The object layer needs a catalog target (`/OCProperties`) and new objects (groups, membership
   dictionaries) in the Ctrl+S revision, and an `/OC` and `/Resources` change on appearance streams.

## For the owner

- **Check the pack** in Acrobat Reader, the second desktop editor and Chrome or Edge
  ([OWNER-CHECK.md](OWNER-CHECK.md)).
- **Print-only layers:** Poppler-based viewers show them on screen. Keep "print only" as a layer
  option, or offer only "print on/off"?
- **Heading and layer names:** the plan's auto layer "Markups" sits under a heading also called
  "Markups", so a layers panel shows two lines named Markups. Keep both names, or name the heading
  "Markup layers"?

## How to run

```sh
npm run corpus:layers                       # the corpus (--check: fail when out of date)
PDFJS_DIR=<dir with node_modules/pdfjs-dist> npm run spike:s35 -- all   # pack, checks, route → test-results/s35-node.json
node --import ./spikes/shared/ts-ext.ts spikes/s35-layers/viewer-shots.ts <dir>   # Chromium's own viewer
npx vitest run spikes/s35-layers            # 10 tests (PDFium; Poppler rows where pdftoppm exists)
```
