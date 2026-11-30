# ADR-037: The ribbon uses wide screens (Wide step)

- **Status:** Accepted by the owner on 2026-11-30 (plan and mock screenshots approved in the
  project thread "Make the ribbon scale to screen size").
- **Date:** 2026-11-30
- **Deciders:** owner (Shubham) / agent
- **Adds:** D-90. **Amends:** D-36 (adaptive ribbon), §8 of ARCHITECTURE.md (Rev 0.28).

## Context

The adaptive ribbon (D-36, ADR-021) only steps **down** from each tab's design as the window
narrows: large buttons become small, then icons, then one menu per group. Nothing grows when there
is room. Home was designed tight to fit 1280 px (icon-only Tools and View, small buttons), so on
1920 px and 2560 px monitors, where the app is used most, it looked the same as on a laptop with
half the ribbon empty. Measure, Organize, Convert, Compare, Protect and Form already use large
buttons with names.

## Decision

**D-90 Wide step.** Every group gets one more step above its design, **Wide** (step −1), when it
changes anything:

1. At Wide a group shows every command with its name (icon-only commands get their labels), and
   the commands listed in `WIDE_LARGE` (`src/app/commands.ts`) become large buttons: Home's Hand
   and Select, Highlight, Sticky Note and Text Box, the Measure split button and Sign Document;
   Comment's Measure split button.
2. **Same commands at every width.** Only how they are drawn changes, so nothing disappears when
   someone moves between a laptop and a large monitor. No extra wide-only commands (the owner chose
   this over adding wide-only Home groups).
3. **No fixed breakpoints.** The existing measuring (per language and density) picks the richest
   layout that fits the panel, at any width.
4. **Design first, Wide last.** Shrinking first returns every Wide group to its design, and giving
   room back restores every group's design before any group goes Wide. So a laptop width (1280,
   1366 px) looks as before wherever the room is not spare.
5. The ribbon's height stays 92 px (large buttons fit it), so drawings lose no space. The status
   bar's fold (D-70) measures its own width and is not affected.

## Consequences

- Home at 1920 px fills about 1,500 px instead of about 850 px; Comment's drawing tools show
  their names at 1920 px. Laptop widths change little: Home gets its large buttons at 1280 px,
  where the room was spare.
- Help's ribbon pictures (`home-tab-1`, `comment-tab-1`, `welcome-1`, `themes-1`, `thin-lines-1`)
  were made again; the Home topic's tip explains the behaviour.
- Pure rules stay in `src/app/ribbon/layout.ts`, unit-tested in `tests/ribbon/layout.test.ts`.
