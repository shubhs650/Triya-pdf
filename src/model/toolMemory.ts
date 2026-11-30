// Previous tool (M15-08, D-85, ADR-036, Q26): which tool the Previous tool key
// and page-menu entry go back to. Pure: the app store calls it on every tool change.
//
// The previous tool is the last tool in use before the current one, skipping the
// short-lived ones a command starts and ends by itself (Zoom to Area, Snapshot,
// Calibrate, Crop, Cutout, Attach File, scale viewports and signing), so a quick
// zoom between two rectangles does not become the tool to go back to.

/** Tools never remembered as the previous tool. */
export const PASSING_TOOLS: ReadonlySet<string> = new Set([
  'zoomArea',
  'snapshot',
  'calibrate',
  'cropArea',
  'sheetBox',
  'measureCutout',
  'attachFile',
  'scaleViewport',
  'signatureStamp',
  'signatureInk',
]);

/** The previous tool after a change from `from` to `to` (unchanged when nothing changed). */
export function rememberTool<T extends string>(from: T, to: T, previous: T | null): T | null {
  if (from === to || PASSING_TOOLS.has(from)) return previous;
  return from;
}
