# Layer corpus (self-made)

Synthetic files for the M15 layer, link and off-page work (D-80, D-81, D-83, D-85, D-89). Built by `e2e/fixtures/layer-corpus/` (spike S35, M15-01); rebuild with `npm run corpus:layers`, never edit by hand. Tests read them through `e2e/fixtures/layer-corpus/index.ts`.

`LAYERS_MANIFEST.json` lists, for every file, its layers (name, object number, default state, print usage, lock, parent or heading, what each draws), one probe per layer (a point in user space, origin bottom-left, inside the layer's legend swatch, inked only while the layer is shown), its markups (the layer each sits on, and whether it lies outside the page) and its links (kind, target and what Check links should report). The interop pack of spike S35 is in `interop/`.

## 01_cad_plan_8_layers.pdf

CAD-style plan on 12 layers (8 at the top, nested sub-layers, a never-print and a locked layer). A2 plan. Sub-layers mark their content with their own group only (as CAD programs export them), so hiding Piping leaves Hot water and Cold water shown in viewers that do not tie children to parents. "Viewport frames (no print)" has /Usage /Print /PrintState /OFF and a print event in /D /AS; "Title block (locked)" is in /D /Locked. The north arrow and the legend labels are on no layer.

| Layer                      | Object | Default           | Under  | Draws                                                                               |
| :------------------------- | -----: | :---------------- | :----- | :---------------------------------------------------------------------------------- |
| Grid                       |      9 | on                |        | Structural grid lines and grid bubbles A–I, 1–5                                     |
| Walls                      |     10 | on                |        | Outer and inner walls (double lines)                                                |
| Piping                     |     11 | on                |        | Pipe supports (brown squares)                                                       |
| Hot water                  |     12 | on                | piping | Hot water run (red)                                                                 |
| Cold water                 |     13 | on                | piping | Cold water run (blue)                                                               |
| Electrical                 |     14 | on                |        | Distribution board (orange box)                                                     |
| Lighting                   |     15 | on                | elec   | Light fittings (circles with a cross)                                               |
| Power                      |     16 | on                | elec   | Sockets (magenta)                                                                   |
| Text                       |     17 | on                |        | Room names (real text)                                                              |
| Dimensions                 |     18 | on                |        | Dimension lines and values (green)                                                  |
| Viewport frames (no print) |     19 | on, never printed |        | Dashed viewport frame and its label; never printed (/Usage /Print /PrintState /OFF) |
| Title block (locked)       |     20 | on, locked        |        | Sheet border, zone grid and title block; its switch is locked (/D /Locked)          |

## 02_layers_off_by_default.pdf

The same plan with Piping, Electrical (and their sub-layers) and Dimensions off in /D. The default configuration is written as /BaseState /OFF with an /ON list (the rarer form). Every viewer should open it with the services and dimensions hidden.

| Layer                      | Object | Default           | Under  | Draws                                                                               |
| :------------------------- | -----: | :---------------- | :----- | :---------------------------------------------------------------------------------- |
| Grid                       |      9 | on                |        | Structural grid lines and grid bubbles A–I, 1–5                                     |
| Walls                      |     10 | on                |        | Outer and inner walls (double lines)                                                |
| Piping                     |     11 | off               |        | Pipe supports (brown squares)                                                       |
| Hot water                  |     12 | off               | piping | Hot water run (red)                                                                 |
| Cold water                 |     13 | off               | piping | Cold water run (blue)                                                               |
| Electrical                 |     14 | off               |        | Distribution board (orange box)                                                     |
| Lighting                   |     15 | off               | elec   | Light fittings (circles with a cross)                                               |
| Power                      |     16 | off               | elec   | Sockets (magenta)                                                                   |
| Text                       |     17 | on                |        | Room names (real text)                                                              |
| Dimensions                 |     18 | off               |        | Dimension lines and values (green)                                                  |
| Viewport frames (no print) |     19 | on, never printed |        | Dashed viewport frame and its label; never printed (/Usage /Print /PrintState /OFF) |
| Title block (locked)       |     20 | on, locked        |        | Sheet border, zone grid and title block; its switch is locked (/D /Locked)          |

## 03_markups_on_layers.pdf

The plan with markups and measurements already on markup layers. The markup layers sit under one "Markups" heading in /Order (a label, not a layer), after the drawing layers. Each markup points to its layer with /OC. "Approved (locked)" is locked and "Hidden review" is off by default. One grey cloud has no /OC.

| Layer                      | Object | Default           | Under             | Draws                                                                                      |
| :------------------------- | -----: | :---------------- | :---------------- | :----------------------------------------------------------------------------------------- |
| Grid                       |      9 | on                |                   | Structural grid lines and grid bubbles A–I, 1–5                                            |
| Walls                      |     10 | on                |                   | Outer and inner walls (double lines)                                                       |
| Piping                     |     11 | on                |                   | Pipe supports (brown squares)                                                              |
| Hot water                  |     12 | on                | piping            | Hot water run (red)                                                                        |
| Cold water                 |     13 | on                | piping            | Cold water run (blue)                                                                      |
| Electrical                 |     14 | on                |                   | Distribution board (orange box)                                                            |
| Lighting                   |     15 | on                | elec              | Light fittings (circles with a cross)                                                      |
| Power                      |     16 | on                | elec              | Sockets (magenta)                                                                          |
| Text                       |     17 | on                |                   | Room names (real text)                                                                     |
| Dimensions                 |     18 | on                |                   | Dimension lines and values (green)                                                         |
| Viewport frames (no print) |     19 | on, never printed |                   | Dashed viewport frame and its label; never printed (/Usage /Print /PrintState /OFF)        |
| Title block (locked)       |     20 | on, locked        |                   | Sheet border, zone grid and title block; its switch is locked (/D /Locked)                 |
| Markups                    |     21 | on                | heading "Markups" | Comments: a cloud, a text box, a sticky note and its reply                                 |
| Site walk                  |     22 | on                | mk                | A highlighter stroke                                                                       |
| Measurements               |     23 | on                | heading "Markups" | A length (Line, LineDimension) and an area (Polygon, PolygonDimension), each with /Measure |
| Approved (locked)          |     24 | on, locked        | heading "Markups" | A highlight; the layer is in /D /Locked                                                    |
| Hidden review              |     25 | off               | heading "Markups" | A see-through area; off in /D, so no viewer should show it                                 |

| Markup        | Subtype   | Layer  | Place | Note                                                            |
| :------------ | :-------- | :----- | :---- | :-------------------------------------------------------------- |
| lc03-cloud    | Polygon   | mk     | on    | Revision cloud round DB-1                                       |
| lc03-text     | FreeText  | mk     | on    | Text box                                                        |
| lc03-note     | Text      | mk     | on    | Sticky note                                                     |
| lc03-reply    | Text      | mk     | on    | Reply to the sticky note (/IRT), on the same layer              |
| lc03-marker   | Ink       | site   | on    | Highlighter along the hot water run, on the sub-layer Site walk |
| lc03-length   | Line      | meas   | on    | Length (LineDimension, /Measure)                                |
| lc03-area     | Polygon   | meas   | on    | Area (PolygonDimension, /Measure, no /IC)                       |
| lc03-approved | Highlight | appr   | on    | Highlight on the locked layer                                   |
| lc03-hidden   | Square    | hidden | on    | See-through area on a layer that is off by default              |
| lc03-nolayer  | Polygon   | none   | on    | A grey cloud on no layer ("Not on a layer")                     |

## 04_offpage_markups_and_links.pdf

Three sheets: markups outside the page, links of every kind, plain web and email addresses. No layers. Sheet 1 lists 15 links (page targets of every fit, named destinations in both forms, web, email, another PDF, a missing PDF, Launch, JavaScript, two broken ones and one with no action) in five border and highlight styles, and plain-text addresses for auto-link. Sheet 2 has markups partly and wholly outside the page; sheet 3 has a crop box 20 mm smaller than its media box and a note between the two.

| Markup             | Subtype  | Layer | Place          | Note                                                      |
| :----------------- | :------- | :---- | :------------- | :-------------------------------------------------------- |
| lc04-offpage-cloud | Polygon  | none  | partly-outside | Cloud across the right edge of the page                   |
| lc04-offpage-text  | FreeText | none  | outside        | Text box wholly to the right of the page                  |
| lc04-offpage-note  | Text     | none  | outside        | Sticky note below the page (negative y)                   |
| lc04-outside-crop  | Text     | none  | outside        | Sticky note inside the media box but outside the crop box |

| Link         | Page | Kind              | Target                                           | Check links         |
| :----------- | ---: | :---------------- | :----------------------------------------------- | :------------------ |
| lc04-link-01 |    1 | page-xyz          | 1                                                | ok                  |
| lc04-link-02 |    1 | page-fit          | 2                                                | ok                  |
| lc04-link-03 |    1 | page-fith         | 1                                                | ok                  |
| lc04-link-04 |    1 | page-fitr         | 2                                                | ok                  |
| lc04-link-05 |    1 | named-tree        | plan-room-1                                      | ok                  |
| lc04-link-06 |    1 | named-dests       | DetailA                                          | ok                  |
| lc04-link-07 |    1 | web               | https://example.com/standards/layers             | ok                  |
| lc04-link-08 |    1 | email             | mailto:reviews@example.com?subject=Sheet%20LC-04 | ok                  |
| lc04-link-09 |    1 | other-pdf         | 01_cad_plan_8_layers.pdf                         | outside-file        |
| lc04-link-10 |    1 | other-pdf-missing | missing_sheet_M-201.pdf                          | outside-file        |
| lc04-link-11 |    1 | launch            | 01_cad_plan_8_layers.pdf                         | outside-file        |
| lc04-link-12 |    1 | javascript        |                                                  | ok                  |
| lc04-link-13 |    1 | broken-named      | no-such-destination                              | missing-destination |
| lc04-link-14 |    1 | broken-page       | 7                                                | missing-page        |
| lc04-link-15 |    1 | no-action         |                                                  | no-action           |
| lc04-back-26 |    2 | page-fit          | 0                                                | ok                  |
| lc04-back-35 |    3 | page-fit          | 0                                                | ok                  |

## 05_encrypted_layers.pdf

The 12-layer plan, encrypted with AES-128 (password to open: layers-open). Standard security handler V 4 R 4, AESV2, every permission granted. The layer names in /OCProperties are encrypted strings, so a layer copy must re-encrypt what it writes (or keep the object number, whose key it was written with). Passwords: open `layers-open`, owner `layers-owner`.

| Layer                      | Object | Default           | Under  | Draws                                                                               |
| :------------------------- | -----: | :---------------- | :----- | :---------------------------------------------------------------------------------- |
| Grid                       |      9 | on                |        | Structural grid lines and grid bubbles A–I, 1–5                                     |
| Walls                      |     10 | on                |        | Outer and inner walls (double lines)                                                |
| Piping                     |     11 | on                |        | Pipe supports (brown squares)                                                       |
| Hot water                  |     12 | on                | piping | Hot water run (red)                                                                 |
| Cold water                 |     13 | on                | piping | Cold water run (blue)                                                               |
| Electrical                 |     14 | on                |        | Distribution board (orange box)                                                     |
| Lighting                   |     15 | on                | elec   | Light fittings (circles with a cross)                                               |
| Power                      |     16 | on                | elec   | Sockets (magenta)                                                                   |
| Text                       |     17 | on                |        | Room names (real text)                                                              |
| Dimensions                 |     18 | on                |        | Dimension lines and values (green)                                                  |
| Viewport frames (no print) |     19 | on, never printed |        | Dashed viewport frame and its label; never printed (/Usage /Print /PrintState /OFF) |
| Title block (locked)       |     20 | on, locked        |        | Sheet border, zone grid and title block; its switch is locked (/D /Locked)          |

## Made at test time (never committed)

- **06_layered_contract_500_pages.pdf**: 500-page layered contract (Body text, Redlines, Signature blocks, a never-print Draft watermark). layeredContractPath() in e2e/fixtures/layer-corpus/index.ts.
- **07_large_layered_drawing_60mb.pdf**: A0 drawing, about 60 MB: the 12-layer plan, a Survey raster layer and a dense Services layer. bigDrawingPath() in e2e/fixtures/layer-corpus/index.ts.
