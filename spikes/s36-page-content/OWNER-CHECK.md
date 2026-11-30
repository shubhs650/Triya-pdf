# S36 owner check — imported pages, page marks and page labels

**Files:** `Synthetic PDF Corpus/pages/interop/` (also in the project's `M15-02` folder), all
self-made. **Viewers:** Adobe Acrobat Reader, the second desktop PDF editor you used for the earlier
checks, and the PDF viewer in Chrome or Edge.

Use a fresh copy of each file for each viewer, and do not save over the original. The pictures
`chrome-*.png` show what Chrome draws, and `pdfium-*.png` what Triya PDF draws.

## 1. `S36_1_import_as_layer.pdf` — a page of another PDF on a layer

Six A3 sheets. Pages 2–4 have a red structural overlay **in front**. Page 1 has a faint orange
letterhead **behind** the notes, top left. Page 5 has a green overlay, turned and at half size,
**behind** the drawing. Page 6 is untouched.

1. **Looks right.** It should match the pictures. On page 1 the black notes text is drawn over the
   orange letterhead, and the title block's white box hides the part of the letterhead under it.
   On page 5 the green overlay is under the black walls.
2. **Layers panel.** You should see:

   ```
   Structural overlay S-501
       Grid
       Columns
           Setting-out
       Notes            (off)
   Letterhead (behind, 35 %)
   Turned overlay (behind, green)
       Grid / Columns / Setting-out / Notes (off)
   ```

3. **Switch them.** Hide "Structural overlay S-501": all the red goes from pages 2–4. Show it again,
   then hide only "Columns": the red squares go and the grid stays. Show "Notes": a red line of text
   appears below the grid. Hide the letterhead and the turned overlay: pages 1 and 5 look like page 6
   (only the drawing).
4. **Print** (print preview is enough) with all layers on, then with "Structural overlay S-501"
   hidden. It prints as shown.

## 2. `S36_2_import_turned_and_cropped.pdf` — placement follows the page as you see it

Page 1 is stored portrait and turned for display. Page 2's visible page sits inside a larger grey
sheet. Both pages should show the blue letterhead **upright in the top-left corner** and the red
overlay **centred, upright, at half size**, exactly as in `chrome-2-*.png`.

## 3. `S36_3_page_marks.pdf` — header, footer, watermark, print only, screen only

Six sheets with page marks. Page 3 (P-102) was deleted and a blank page added at the end, so the
marks were updated twice.

1. **Looks right on screen.** You should see:
   - a blue header at the top centre and a small logo top left;
   - a footer at the bottom centre: "Sheet G-001 · Page 1 of 6 · 2026-11-30 · S36_3_page_marks.pdf";
   - a faint red diagonal **DRAFT**;
   - green **SCREEN ONLY - NOT PRINTED** top left.

   There must be **no** purple "CONTROLLED COPY - PRINT ONLY" on screen.

2. **Footers after the page changes.** The pages read Sheet G-001, P-101, P-103, E-201, D-301,
   SK-001 and "Page 1 of 6" … "Page 6 of 6". No page says P-102, and none says "of 5".
3. **Print preview.** Purple **CONTROLLED COPY - PRINT ONLY** appears top right, and the green
   screen-only text is gone. Everything else prints.
4. **Layers panel.** You should see a heading **Page marks** with Header, Footer (sheet and page
   numbers), Logo, Watermark DRAFT, Print only and Screen only. Hide Watermark DRAFT: it goes. Hide
   Screen only: it goes.
5. **Page box.** It shows the sheet numbers (as in file 4).

## 4. `S36_4_page_labels.pdf` — sheet numbers as page labels

The same six sheets with page labels Cover, P-101, P-102, P-103, E-201, D-301.

1. **Page box.** Go to page 2. The page box should show **P-101** (Acrobat Reader usually shows
   "P-101 (2 of 6)"). Type `P-103` in the page box: it should go to page 4.
2. **Thumbnails.** Their captions should be the labels, where the viewer shows them.

Chrome and Edge are known **not** to show page labels: their page box says "2 / 6". That is
expected. There, only check that the file opens and looks right.

## How to report

One line per viewer is enough, for example: "Acrobat: all fine except 3.3, the purple text also
shows on screen". The answers that decide the design:

- **Do imported pages and their sub-layers switch and print correctly (file 1)**, in front and
  behind?
- **Do print only and screen only work (file 3, checks 1 and 3)**? This decides whether Page Marks
  offers them as they are.
- **Does the page box show P-101 (file 4)?**
- Anything that looks wrong, prints wrong, or is placed wrong.
