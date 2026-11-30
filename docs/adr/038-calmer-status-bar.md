# ADR-038: A calmer status bar with the mouse preset

- **Status:** Accepted by the owner on 2026-11-30 (asked for in the project thread "Declutter status
  bar, add mouse preset toggle"; the two follow-up choices were his answers there).
- **Date:** 2026-11-30
- **Deciders:** owner (Shubham) / agent
- **Adds:** D-91 (Rev 0.29). **Amends:** D-70 (labelled status toggles), D-75 (the status bar toggle for
  same-size count numbers), D-85 and D-89 (mouse presets live in Settings and Tell Me, nothing on
  the status bar), §5 of ARCHITECTURE.md.

## Context

The owner found the status bar cluttered: a green "✓ Ready offline" pill, "Update ready", the page
buttons, Previous / Next view, the scale, three labelled toggles (Thin Lines, Same-Size Count
Numbers, Enable Snapping), four view modes and the zoom. Same-Size Count Numbers is rarely used. At
the same time the Document / CAD mouse presets (D-85) were only in Settings and Tell Me, while
switching between a text document and a drawing is an everyday move.

## Decision

**D-91 A calmer status bar.**

1. **Same-Size Count Numbers leaves the status bar.** It stays in View › Page Display and Tell Me.
2. **The mouse preset is on the status bar** as its word with a mouse icon, "Document" or "CAD"
   ("Custom" when the settings match neither); a click switches to the other preset. Its name is
   "Mouse: Document" (or CAD); the tooltip says what the wheel does and what a click does.
3. **The mouse preset is in Home › Tools** too, after Advanced Search: the same command as Tell
   Me's Use the CAD Mouse, pressed while the CAD preset is on, icon only as the group is designed,
   "CAD Mouse" at the ribbon's Wide step (D-90).
4. **The preset is remembered** on this device (as D-85 built it): Document on a fresh install and
   after Clear all local data. The owner chose this over "Document on every start".
5. **Thin Lines and Enable Snapping are icon only** (supersedes D-70's icon plus words). The
   tooltip shows the same name, with the shortcut where there is one, after the usual tooltip
   delay; the name stays the accessible name. Pressed keeps the accent tint and the Filled icon.
6. **"✓ Ready offline" shows only for a few seconds** (8 s) after "Preparing offline… n %" ends in
   this session, then the bar is quiet; on later starts it is not shown. It stays as hidden text
   for screen readers. "Preparing offline… n %", "Downloading a component…" and "Update ready"
   are unchanged.
7. The fold (D-70) keeps its order: the view modes fold into a menu first, then the mouse preset
   drops its word (its name still says the preset).

## Consequences

- The right-hand side of the bar is about 300 px narrower at 1280 px, so a save's words fold it
  less often.
- The custom mouse icon is drawn in Fluent's Regular line style (`src/ui/icons/custom/m15.ts`);
  Fluent has no mouse glyph.
- Help's "Getting around" and offline topics name the mouse preset and the brief Ready offline.
