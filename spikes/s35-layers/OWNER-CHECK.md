# S35 owner check — layers

**Files:** `Synthetic PDF Corpus/layers/interop/S35_1` … `S35_5`, all self-made. **Viewers:**
Adobe Acrobat Reader, the second desktop PDF editor, and the PDF viewer in Chrome or Edge.

Use a fresh copy of each file for each viewer, and do not save over the original. Open the
viewer's layers panel (in Acrobat Reader: the Layers button on the left side). Chrome and Edge have
no layers panel and do not save, so there only the "looks right" checks apply (pictures in
`screenshots/`).

## 1. `S35_1_markups_on_layers.pdf` — markups follow their layer

Three pages from the measuring pack. Page 3 also has a row of comments at the top and a text box,
stamp and squares near Detail A.

1. **Panel.** The layers panel shows a heading **Markups** with these layers under it:
   Markups (with Site walk and Client review under it), Measurements, Hidden by default (off).
2. **Looks right.** Every measurement and comment shows, except a purple box between the APPROVED
   stamp and the grey square on page 3 (it is on "Hidden by default"). Turn that layer on: the box
   appears.
3. **Hide Measurements.** Every red measurement on pages 1 to 3 disappears; comments stay.
4. **Hide Markups.** The comments on page 3 disappear, except the grey "Square on no layer". Note
   whether the wavy cloud, freehand line and red strikeout (Site walk) stay or go: either is
   allowed. The polyline and sticky note (Client review) must go.
5. **Print** (to PDF or paper) with all layers as they open: everything shown on screen prints.
6. **Comments list.** Optional: does the viewer show each markup's layer anywhere?

## 2. `S35_2_lock_and_print.pdf` — lock and print

The plan with five markups at the right, between the legend and the title block.

1. **Panel.** The drawing's 12 layers, then a **Markups** heading: Markups, Screen notes (no
   print), Print stamp (print only), Approved (locked). The Title block and Approved layers show as
   locked (a lock icon, or the switch cannot be changed).
2. **On screen:** red square, red "Screen note: never printed" box, blue ellipse and a note icon.
   The green APPROVED stamp does **not** show (print only). The cyan dashed viewport frame shows.
3. **Print:** the APPROVED stamp prints; the screen note and the cyan viewport frame do **not**.
4. **Hide Markups, then print:** the red square and the note icon are gone from print too.

## 3. `S35_3_save_and_keep.pdf` — saved by another program

The plan with piping, electrical and dimensions off when it opens, and four markups at the right.

1. **Before:** the panel shows the drawing's layers (Piping, Electrical, Dimensions off) and a
   **Markups** heading with Markups and Measurements.
2. In the second desktop editor (and in Acrobat Reader if it lets you save): add one sticky note
   anywhere, **save**, close and open the file again.
3. **After:** the same layers, in the same order, with the same ones off. Hide Markups: the square,
   the text box and the note at the right still disappear. Hide Measurements: the green freehand
   line disappears.
4. Send back the saved copies if you can: the spike reads them and checks `/OC` on every markup.

## 4. `S35_4_default_written.pdf` — the file's default written by Triya PDF

1. Opens with **Walls** and **Electrical** (Lighting, Power) off: no black walls, no orange board,
   no yellow fittings, no magenta sockets. The panel shows those four layers off.
2. **Print:** walls and electrical stay out, and the cyan viewport frame does not print.

## 5. `S35_5_encrypted_default_written.pdf` — the same, encrypted

1. Asks for a password: `layers-open`.
2. Then the same as file 4.

## Questions

- **Print-only layers:** some viewers (Poppler-based ones, on Linux) show a print-only layer on
  screen. Keep "print only" as a layer option, or offer only print on/off?
- **Names:** the auto layer "Markups" sits under a heading also called "Markups" (step 1.1). Keep
  both names, or call the heading "Markup layers"?

## How to report

One line per viewer is enough, for example: "Acrobat: all fine except 2.3: screen note printed".
