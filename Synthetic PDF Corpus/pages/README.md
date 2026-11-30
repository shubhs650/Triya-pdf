# Page corpus (self-made)

Targets and sources for Import as layer, Page Marks and Sheet names (M15, D-82, D-86). Built by `e2e/fixtures/page-corpus/` (spike S36, M15-02; files 07–10 for sheet names, M15-10); rebuild with `npm run corpus:pages`, never edit by hand. Tests read them through `e2e/fixtures/page-corpus/index.ts`. A 500-page set is made at test time (`bigSet`), not committed.

`PAGES_MANIFEST.json` lists each page (media box, crop box, turn, the drawing number in its title block, its page label and sheet title, where Read from Title Block's boxes go, whether it is a scan) and each layer (name, default state, parent in the layer list, what it draws).

The owner packs of spike S36 are in [`interop/`](interop/).

## 01_sheet_set_A3_6_sheets.pdf

Six-sheet A3 drawing set, no page labels, no layers. Main target: Import as layer, Page Marks (fields), Sheet names read from the title block (drawing number bottom right).

## 02_overlay_source_4_layers.pdf

Structural overlay with its own layers (source). Import source: its four layers must come in as sub-layers of the new layer, Notes still off and Setting-out still nested under Columns. Page 2 is the same drawing on a /Rotate 90 page.

| Layer       | Default | Under   | Draws                                       |
| :---------- | :------ | :------ | :------------------------------------------ |
| Grid        | on      |         | red dash-dot grid lines and bubbles         |
| Columns     | on      |         | red filled squares at grid crossings        |
| Setting-out | on      | Columns | red crosses at column centres               |
| Notes       | off     |         | red text "STRUCTURAL OVERLAY - NOTES LAYER" |

## 03_letterhead_A4.pdf

A4 letterhead with a vector logo and an image logo (source). Import source to place behind a page, with opacity and tint; the image logo tests images inside the imported form.

## 04_turned_and_cropped_targets.pdf

Placement edge cases: a /Rotate 90 page and an offset /CropBox. Import and page-mark placement must follow the page as displayed: on page 1 the media box is portrait and turned; on page 2 the visible page starts 40 mm, 30 mm into a larger grey media box.

## 05_existing_page_labels.pdf

Page labels already in the file. Reading: every range kind (free name, roman, decimal, prefix with a start). Each page prints the label a viewer should show.

## 06_target_with_2_layers.pdf

A target that already has layers. New layers (an import, page marks) must join the existing /OCProperties: both old layers stay, listed first.

| Layer    | Default | Under | Draws                   |
| :------- | :------ | :---- | :---------------------- |
| A-WALLS  | on      |       | the black room outlines |
| M-PIPING | on      |       | the blue pipe runs      |

## 07_sheet_names_written.pdf

The six-sheet set with sheet names already written. Reading back: page labels G-001, P-101 … D-301 (one range for P-101 to P-103) and the titles in the catalog Triya data; the page box, thumbnails and Go to page use them; a page delete or move must keep each title with its sheet.

## 08_scanned_title_blocks.pdf

Three scanned sheets: images only, no text. Read from Title Block finds no text in the box on any page and offers to recognize it there with OCR: P-101, P-102 and P-103 and their titles.

## 09_mixed_sheet_sizes.pdf

Mixed sheet sizes (A3, A1, A2, A3). Read from Title Block: a box drawn round the number on the A3 sheet keeps its distance from the bottom-right corner, so the A1 and A2 sheets are read too (M-101 … M-104).

## 10_page_labels_kids_unicode.pdf

Page labels the hard way: /Kids, Unicode, letters. Reading: an indirect /PageLabels with two /Kids leaves and no range at page 0, a Unicode prefix (Ü-, Ω- from 10) and letters. Each page prints the label a viewer should show; Sheet Names must read them all and keep them when it writes.
