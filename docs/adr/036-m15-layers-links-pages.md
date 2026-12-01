# ADR-036: M15 — Layers, links, page tools and groundwork, folded into 1.2.0

- **Status:** Accepted by the owner on 2026-11-30: the decisions (33 questions answered one at a
  time, then the written summary, "OK write M15 plan") and the plan
  [docs/plan/M15.md](../plan/M15.md) ("Approved, start work").
- **Date:** 2026-11-30
- **Deciders:** owner (Shubham) / agent (M15 planning thread)
- **Adds:** D-80 … D-89. **Amends:** §2, §7.1, §7.8, §7.13, §8, §13, §14 of ARCHITECTURE.md
  (Rev 0.27). **Supersedes:** ADR-012 decision 5 (a list-only Layers pane).
- **Spikes to follow:** S35 (layers) and S36 (page content and page labels) record their results
  here as Amendments 1 and 2 before the tasks that build on them.

## Context

Version 1.2.0 (the measuring overhaul, M14) passed the owner's hand check on 2026-11-30 and is not
released yet. The owner then compared Triya PDF with other PDF editors for engineers and named the
gaps: full layers with markups and measurements on their own layers, links, combining files,
mouse controls, and readiness for collaboration later. He asked for the essential and easily
possible items only, without cluttering the UI, in Triya PDF's own style (other products were
studied for their features, never copied for their UI or artwork, rule 15).

What Triya PDF has today:

- A **Layers pane that only lists** a file's optional content groups (ADR-012 decision 5:
  PDFium has no optional-content API). The comparison already draws a document with other layer
  states from a **layer copy**: the file's bytes plus one appended update that rewrites
  `/OCProperties /D` (`src/workers/shared/layerCopy.ts`). The user's file is never touched.
- A **Link tool** that creates a link to a page or a web address, and links that are followed with
  a confirmation for web addresses (`src/features/view/links.ts`).
- **Merge Files** (whole files, in an order, one bookmark per file).
- **Ctrl+wheel zooms at the pointer; the middle button pans** in every tool (M14-02).
- **Tools stay on** after each markup (M7-04).
- Page labels are **read** (the CRS uses them), never written.
- New blank PDFs (D-49), but no templates.

## Decision

1. **D-80 Drawing layers (the file's own).** The Layers pane switches the file's layers on and
   off. A switch is the reader's view only: it is kept on this device per file (like the last view,
   D-53) and drawn from a layer copy, as the comparison does. **Save as file's default** writes the
   current states into the PDF's `/OCProperties /D` in the next Ctrl+S, so other readers see them
   on opening. Print and Export Print-Ready PDF use the layers **as shown**. When the view differs
   from the file's default, the dialog says so ("3 layers hidden") and offers **Use the file's
   default layers**. Layers the file marks as never printed (`/Usage /Print`) stay out of print.
2. **D-81 Markup layers.** A markup or measurement can sit on a layer of the user's. Each one is
   a real optional content group, and the markup points to it with `/OC`. Markup layers are grouped
   under one "Markups" heading in `/Order`, apart from the drawing's layers, so other viewers show
   and switch them.
   - **Auto layers** (on by default, a setting turns them off): comments go on a layer named
     "Markups" and measurements on "Measurements", each created on first use. Making another layer
     active sends new items there.
   - **Commands:** new, rename, delete, show/hide, lock, print on/off, set active, move selected
     markups here, reorder, sub-layers, merge into, hide others, and select all on a layer.
     Deleting a layer asks whether to delete its markups or move them to Markups.
   - **Where:** a markup's layer shows, and is changed, in the Properties pane (the selected
     markup, and Tool Properties for new ones). There is no ribbon or status bar control.
   - **Lock:** in Triya PDF, a locked layer's markups cannot be selected, moved, edited or deleted,
     and its visibility switch is locked. It is saved in the file (`/D /Locked` plus Triya data).
     Other viewers lock only the switch.
   - **Hidden layers:** they leave the Measurements pane totals, the summary table and measurement
     exports, and the pane says so ("2 layers hidden: 14 measurements not counted") with one click
     to show them. The Comments pane lists every comment, dims those on hidden layers and gains a
     Layer filter. Export CRS includes everything unless **Only visible layers** is ticked.
   - Markups already in a file with no layer are listed under "Not on a layer".
3. **D-82 Import as layer.** One or more pages of another PDF are placed on this document's pages
   as page content on a layer.
   - **Choices:** the file and its pages; the target pages (repeat one source page, or one-to-one);
     a new or existing layer; scale, rotation, opacity and tint; in front of or behind the page.
   - **Placing:** by dragging on a live preview on the page, with numbers to fine-tune.
   - **Source layers:** the source's own layers come in as sub-layers of the new layer.
   - **Later changes:** Triya PDF keeps the placement in its own data, so **Move or resize
     imported content** on the layer menu changes it later. Other viewers see fixed page content.
4. **D-83 Links.** A **Links pane** with its own left-rail button lists links on this page or all
   pages, with Go to, Edit, Delete and **Check links** (a missing page or destination).
   - **Auto-link:** web and email addresses in the text become links in one step.
   - **Style:** a link's border and highlight style are set in the Properties pane.
   - **Targets:** a page, a web address, and new ones. A spot is a page, position and zoom, set by
     going there. An email address. Another PDF named by its file name, opened from the open tabs
     or after the person picks the file once (a browser cannot open a path by itself).
   - Following a link to the web or another file still asks first (§10).
5. **D-84 Combine Files.** Merge Files becomes **Combine Files**.
   - **Sources:** open tabs, image files and PDF files, each with a page range and a thumbnail
     strip.
   - **Options:** keep or drop bookmarks, comments and form fields. Clashing field names are
     renamed.
   - **Running:** progress and Cancel.
   - **Layers:** Triya markup layers with the same name join into one. Each file's drawing layers
     are grouped under that file's name.
   - There is no page-by-page assembly grid: pages are reordered in Organize afterwards.
6. **D-85 Mouse and tool polish.** Two mouse presets in Settings.
   - **Document** (default, as today): the wheel scrolls and Ctrl+wheel zooms.
   - **CAD:** the wheel zooms at the pointer, a middle-button drag pans, and a double-click of the
     wheel fits the page.
   - **Both presets:** Space held pans, and the mouse back and forward buttons go to the previous
     and next view.
   - **Settings and discovery:** separate settings sit under the presets. The first time a
     drawing-size page (A2 or larger) opens, a small tip offers the CAD preset once. Nothing
     switches on its own.
   - **Tools:** tools keep staying on after each markup. A **Previous tool** key and page-menu entry
     return to the last tool, and the setting **Return to Select after each markup** makes tools
     one-shot.
   - **Off-page markups:** the Comments pane flags markups outside the page ("3 outside the page"),
     and the page menu offers **Bring off-page markups back**, which keeps their spacing in one undo
     step. Nothing moves on its own.
7. **D-86 Sheet names and page marks.**
   - **Sheet number:** a standard page label (`/PageLabels`), so Acrobat and other viewers show
     "P-101" in their page box.
   - **Sheet title:** optional ("GA Plan Level 1"), kept in Triya data and shown in thumbnails,
     tooltips, the CRS and Combine Files.
   - **Setting names:** by hand in a sheet table, by number ranges (a prefix and a start), or by
     drawing a box round the number and title on one sheet. Triya PDF reads that box on every page
     into the table for review before applying, and offers OCR in the box on scanned pages. The Go
     to page box accepts a sheet name.
   - **Page Marks** (header, footer, page numbers, watermark) are written as page content on their
     own layer, so they can be hidden, or set to print only or screen only.
   - **Fields:** page number, sheet name, total pages, date and file name.
   - **Update and Remove:** Triya PDF keeps the settings, so Update and Remove work later. After any
     page insert, delete or move, the fields update automatically in the same undo step, with a
     short note.
8. **D-87 Templates.** File › New offers an engineering set, drawn as vector lines offline:
   - square grid and dot grid (mm or inch);
   - engineering paper;
   - an isometric grid;
   - a sketch sheet with a title block at the side or bottom.

   The title block holds fillable form text fields: project, title, drawn by, date, scale, revision
   and sheet, with the date and sheet number filled in. There are no office templates.

9. **D-88 Groundwork for later collaboration.** Nothing is visible to people in this release.
   Built now:
   - every markup has a stable id (`/NM`) and a fixed original author, kept in Triya data next to
     the editable `/T`;
   - every markup added, changed or deleted is announced as one typed event;
   - one set of capability switches (can organize pages, can edit others' markups, read only)
     greys out the ribbon commands it covers, and the PDF permission flags (rule 9) use the same
     switches.

   Not built: a storage adapter or named UI slots, which wait for a real consumer.

   **As built (M15-04, 2026-11-30).** The switches are `src/model/capabilities.ts`: read only
   (also true when the flags allow no change at all), organize pages (assembling) and edit others'
   markups (annotating), with every permission capability behind the same gate; a switch only takes
   away. Commands declare `requires`, and the UI asks `metaCan`/`docCan`; a unit test keeps the UI
   off the flags themselves. The events are `annotation:created`, `annotation:updated` and
   `annotation:deleted` with document id, page, `/NM` and subtype, from the annotation plugin's
   committed changes (Undo and Redo replay through it) and from comparing each reload of a
   document's annotations after our own writers (paste, import, page operations) with an index;
   form fields and pop-ups are left out. Original authors are `/Authors << /<NM> (name) >>` in the
   page's `/PieceInfo /TriyaPDF /Private`, next to the measurements' `/Items`: the `/T` a markup
   had when Triya PDF first recorded it (made, pasted or imported here, or a file's markup on its
   first change), never written for a file that is only opened, nor in a document with signature
   fields. Copies of a markup without `/NM` get their own, and the Render worker names a page's
   markups with their stable ids before its reader would give them random ones.

10. **D-89 Placement, release and acceptance.**
    - **Placement:** one rail button (Links) and two Organize buttons (Sheet Names, a Page Marks
      split button) are added, and Merge Files is renamed Combine Files. Import as layer sits on
      the Layers pane toolbar and in Organize. Mouse preset, one-shot tools and auto layers are in
      Settings and Tell Me. Templates are in File › New. Nothing is added to the status bar.
    - **Release:** all of this is folded into version 1.2.0, which waits for it.
    - **Spikes and checks:** S35 (layers) and S36 (page content and labels) come first, each with
      a small pack the owner opens in Adobe Acrobat Reader, the second desktop editor and the
      Chrome or Edge viewer (owner gates). One final test file is hand-checked in the same three
      viewers.
    - **Test files:** self-made synthetic PDFs in `Synthetic PDF Corpus/` (layered CAD-style
      drawings, files with links, page labels and off-page markups) back every test (rule 13).
    - **Work:** two lanes, as in M14.

## Consequences

- No new dependency is planned. Page content, `/OC`, `/OCProperties`, `/PageLabels`, forms and
  link annotations are written by the object layer (M3-03) through page patches into the single
  Ctrl+S revision (rule 7). Combine Files keeps building a new document.
- Drawing layer switches add a view-only copy to the Render worker. It must compose with the
  Thin Lines copy (D-69), so S35 picks one route for both.
- The Layers pane grows from a list into an editor. `src/model/ocg.ts` gains a writer, and the
  layer copy code moves from compare-only to shared use.
- Help gains topics for layers, import as layer, links, combine, mouse presets, sheet names, page
  marks and templates. The What's new 1.2.0 entry and the release notes grow.
- ARCHITECTURE.md §14 moves headers, footers and watermarks out of "Rev 2+" (Bates numbering
  stays there).
- Left out (owner, 2026-11-30): live or online collaboration of any kind, a merge of other
  people's markups, a Simple/Engineering workspace switch, a bottom markups drawer, a page-level
  assembly grid in Combine Files, links made from sheet references ("See DWG P-101"; later),
  pasting a spreadsheet range as a table markup (later), office templates, blend modes and
  anchor offsets in Import as layer.

## Amendment 1 — S35: layers (M15-01, 2026-11-30)

- **Status:** **Accepted** on 2026-11-30 after the owner's check (the M15-01 owner gate before
  M15-03 and M15-05): the pack was checked in Adobe Acrobat Reader, the second desktop editor and
  the Chrome or Edge viewer, all correct. The owner left the two open questions as built: layers
  marked "print only" stay, and the automatic markup layers' /Order heading stays "Markups".
  Recorded by M15-03, which builds the drawing layer switches on it.
- **Evidence:** [spikes/s35-layers/RESULTS.md](../../spikes/s35-layers/RESULTS.md), the pack
  `Synthetic PDF Corpus/layers/interop/S35_1` … `S35_5`, the checklist
  [OWNER-CHECK.md](../../spikes/s35-layers/OWNER-CHECK.md), and 10 tests in
  `spikes/s35-layers/s35.test.ts`. The layer corpus is in `Synthetic PDF Corpus/layers/`
  (`npm run corpus:layers`), with a 500-page layered contract and a 61.5 MB layered drawing made at
  test time.

**Findings.** PDFium (the app's screen and print, and the Chrome and Edge viewer) ignores a
markup's `/OC` and hides only marked content; `/OC` on an appearance form is honoured by none of
PDFium, pdf.js and Poppler. With `/OC` on the markup and its appearance content wrapped in
`/OC /name BDC … EMC`, all 56 markups of the pack follow their layer on screen and in print in all
three, and a Ctrl+S by Triya PDF, a full rewrite by PDFium and a rewrite by another program keep
`/OC`, the wrapped appearances, the layers and `/Order`. PDFium decides a group that has
`/Usage /View` by its usage, not `/D`. Poppler ignores `/AS` (it shows print-only layers on
screen). A sub-layer's own group does not hide with its parent in any of the three; an `/OCMD`
with `/P /AllOn` does. The app's annotation tiles draw markups on layers that are off.

**Decisions (D-80 and D-81 detail):**

1. **A markup on a layer** carries `/OC` (and so does its pop-up), and every appearance stream it
   has (`/N`, `/R`, `/D`) is wrapped in `/OC /TriyaL BDC … EMC` with the layer in the stream's
   `/Resources /Properties`. The app wraps again whenever it regenerates an appearance.
2. **Markup layers** are groups (`/Intent /View`) listed in `/OCGs`, under one heading in
   `/D /Order` (an array that starts with the heading's label), after the drawing's layers. A
   markup on a sub-layer points to an `/OCMD` (`/OCGs [parent child] /P /AllOn`). Off layers go in
   `/OFF`, locked ones in `/Locked`. A never-print layer has `/Usage /Print /PrintState /OFF` only,
   with a print event in `/AS`.
3. **Triya PDF hides markups by layer itself** on screen and in print, never relying on PDFium.
4. **Drawing layer switches** are drawn from one view copy per document in the Render worker,
   shared with Thin Lines (it replaces Thin Lines' own copy): the document's bytes already on the
   WASM heap, PDFium's incremental section only after page content changed in place, and a layer
   patch when a layer differs from the file's default, opened with `FPDF_LoadCustomDocument`.
   Comments keep coming from the document.
5. **The layer patch** rewrites `/D` (BaseState ON, ON and OFF lists), drops `/AS`, drops `/View`
   from the `/Usage` of every switched group, hides a parent's sub-layers with it, keeps `/Encrypt`
   and `/ID`, and works on encrypted files (strings encrypted with each object's key). It replaces
   `layerCopy.ts`'s patch, which the comparison then shares.
6. **Print and Export Print-Ready PDF** use a print copy built in the Work worker: each switched
   group gets `/Usage /Print /PrintState` from its shown state, and never-print layers stay out.
   **Save as file's default** writes `/D` only and keeps `/Usage` and `/AS`.
7. **Cost**, measured: a copy opens in 5 ms on the 500-page contract and 34 ms on the 61.5 MB
   drawing; the WASM heap grows 49 MB on that drawing against 129 MB for a second whole buffer.
   After page content changes, PDFium's section costs 1.8 s on 61.5 MB, once per change.

## Amendment 2 — S36: page content and page labels (M15-02, 2026-11-30)

- **Status:** **Accepted** on 2026-11-30 after the owner's check (the M15-02 owner gate before
  M15-10, M15-11 and M15-12): the four pack files were checked in Adobe Acrobat Reader, the second
  desktop editor and the Chrome or Edge viewer, all correct with no errors.
- **Evidence:** [spikes/s36-page-content/RESULTS.md](../../spikes/s36-page-content/RESULTS.md),
  the packs `Synthetic PDF Corpus/pages/interop/S36_*.pdf`, the checklist
  [OWNER-CHECK.md](../../spikes/s36-page-content/OWNER-CHECK.md), and 13 tests in
  `spikes/s36-page-content/s36.test.ts`. The page corpus is in `Synthetic PDF Corpus/pages/`: six
  files and a manifest, written by `npm run corpus:pages`, plus a 500-page set made at test time.

**Findings.** Another PDF's page, made a form by PDFium as the vector overlay makes them, can be drawn
on a page inside its layer's marked content, in front or behind. The page's own content streams are
never rewritten, so the change is one incremental Ctrl+S, and a later move writes under 1 kB. The
source's layers come in as sub-layers with their nesting and states. Page marks in an embedded subset
of a font that ships with the app, and images, work on their own layers. Page labels written as a
number tree read back as written. PDFium applies a layer's `/Usage` before `/D`, and it neither
writes nor moves page labels.

**Decisions (D-82, D-86 detail), if the owner's check passes:**

1. **One route for page content.** The Work worker builds the objects on the document's current
   state, and the Render worker joins them with `SaveTracker.applyObjects` (the comment-transfer route,
   ADR-018). That makes one undo step and one incremental revision, with capability modify (rule 9).
2. **Page structure.** `/Contents [Behind, the page's own streams, Front]`. Behind ends with `q`
   and Front starts with `Q`, so the page's own content is wrapped and left untouched. Imports and
   page marks are drawn in Behind or Front, each inside `/OC /<layer> BDC … EMC`. Both streams are
   Triya PDF's and are rewritten in place from the page's Triya data:
   `/PieceInfo /TriyaPDF /Private /Content << /V 1 /Behind /Front /Imports [...] /Marks [...] >>`,
   next to the measurements' `/Items`. Resources are named `Tr` + a kind letter + the object number.
3. **Import as layer.** One form per source page (`FPDF_NewXObjectFromPage` in a scratch document),
   copied into the document once and drawn on every target page. The placement is the centre, scale
   and clockwise turn in the target's displayed space, kept in the Triya data, so Move or resize
   rewrites only the page's own Triya stream. Opacity uses an ExtGState plus an isolated transparency
   group. Tint uses the overlay's Recolourer. The source's groups become sub-layers under the new
   layer in the source's `/Order` nesting, off where the source had them off.
4. **Page marks.** Text uses the comment-font pipeline (D-52) with **one** Type0 subset per face for
   the whole document, holding every glyph used plus the digits, so a field update writes no font.
   Images are image XObjects. Each mark has its own layer, under the label "Page marks" in
   `/Order`. The settings live in the catalog's Triya data (`/PageMarks`). After a page insert,
   delete or move, M15-12 draws the fields again in the same undo step. That is about 560 bytes a
   page when "of {total}" changes: 279 kB on 500 pages, built in 0.7 s.
5. **Print only and screen only.**
   - Screen only is `/Usage << /Print << /PrintState /OFF >> >>` only: on screen it follows `/D` and
     stays switchable.
   - Print only is `/Print /PrintState /ON` with `/View /ViewState /OFF`, so it never shows on screen.
   - Both have `/D /AS` entries for the Print event (and the View event for print only).
   - Never write `/View /ViewState /ON`: PDFium applies `/Usage` before `/D`, so the layer could not
     be switched off. Shared with M15-01, whose layer copy now also handles `/Usage`.
6. **Page labels (M15-10).** Labels are written as `/PageLabels << /Nums >>` with the fewest ranges:
   a prefix with consecutive numbers is one range, anything else a one-page free name. PDFium does
   not move labels when pages change, so M15-10 keeps the sheet name per page in Triya data and writes
   `/PageLabels` again after every page insert, delete or move, in the same undo step. The Chrome and
   Edge viewer does not show labels. Acrobat Reader is expected to (the owner's check).
7. **Semantic save numbers.** `save/semantic.ts` compares reals as float32, with its own test, in
   M15-10. Without that, the first save after a reopen rewrites every unchanged page whose box is
   not exact in float32.

## Amendment 3 — A foolproof JSON round trip (M15-15, 2026-11-30)

- **Status:** **Accepted** by the owner on 2026-11-30 ("yes add it to plan"), after he asked that
  markup and measurement export and import to JSON be foolproof. It adds task M15-15 to the plan
  (§15) and extends D-88 and ADR-025.
- **Context:** JSON v2 (ADR-025) carries the markups' own PDF objects, so their keys round-trip.
  What Triya PDF keeps beside them does not: the page's Triya data for measurements (`/Items`:
  tool, label, count group and number, cutouts, depth, the points of an Angle, Radius or Diameter,
  own units and decimals), the pages' scales and viewports (`/VP`), the original authors from
  M15-04 (`/Authors`) and the markup layers from M15-05 (`/OC`). An imported measurement comes back
  as a plain markup.

**Decisions:**

1. **JSON v3** keeps v2's fields and adds, per exported markup, its Triya data entry, its original
   author and its layer (name, place in the layer tree, on or off, locked), plus the `/VP` entries
   of the pages it sits on. The format is written in `docs/formats/pdftools-annotations-v3.md`.
   v1 and v2 stay frozen and still import.
2. **Import** applies the markups as v2 does (`SaveTracker.applyObjects`, one undo step, one
   incremental Ctrl+S, rule 7) and stages their Triya data in the same page data. A markup given
   a new `/NM` on import keeps its Triya data and author under the new id. The original author is
   never replaced by the person importing. Layers are found by name or made, a scale the target
   page lacks is added (an existing one is never changed without asking), and count groups are
   joined by name. Every imported markup is announced as a markup event (D-88).
3. **Permissions** stay as ADR-025 decision 3, asked through the capability switches.
4. **Nothing app-private** goes on the markups (rule 6): Triya data stays in the page's
   `/PieceInfo`, as today.
5. **ARCHITECTURE.md** §7.6 and §7.1 name JSON v3 when M15-15 merges.
6. **Not built:** sync, a storage adapter or any online feature (D-88). A second import of markups
   whose `/NM` is already in the document keeps today's behaviour; M15-15 records it and reports
   options before changing it.

## Amendment 4 — Middle-button drag to scroll (2026-12-01)

- **Status:** **Accepted** by the owner on 2026-12-01, after the M15 hand check, as the last
  change before 1.2.0. Amends D-85; recorded as D-92.
- **Context:** the owner asked that the middle button can scroll in the direction it is dragged,
  faster the further it is dragged from the click point, with a double-click fitting the page,
  and that this be the Document preset's middle button.

**Decisions:**

1. **A third Middle button setting**, "Drag to scroll, double-click to fit the page" (`scroll`),
   beside "Drag to pan" and "Drag to pan, double-click to fit the page".
2. **Hold to scroll, release stops** (the owner's choice over a browser-style click-to-toggle,
   which would clash with the double-click): while the middle button is held, the view scrolls
   towards the pointer at a speed proportional to its distance from the press point, past an
   8 px dead zone and up to a cap. Letting go, Esc or leaving the window stops it. The press
   point shows a small round marker and the cursor shows the direction. It works in every tool;
   a measurement or markup in progress keeps its points (as D-78's middle-button pan).
3. **Presets:** Document = wheel scrolls, middle `scroll`; CAD unchanged (wheel zooms, middle
   pans with double-click to fit). Settings stored with the old Document middle (`pan`) now read
   as Custom; nothing is migrated (1.2.0 is the first release with mouse settings).
4. **A middle press never pastes the selection** (Linux's middle-click paste): the view takes
   the middle button.
