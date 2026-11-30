# ADR-036: M15 — Layers, links, page tools and groundwork, folded into 1.2.0

- **Status:** Proposed. The owner made the decisions on 2026-11-30 (33 questions, one at a time)
  and asked for this plan ("OK write M15 plan"). It becomes Accepted when the owner approves
  [docs/plan/M15.md](../plan/M15.md).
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
