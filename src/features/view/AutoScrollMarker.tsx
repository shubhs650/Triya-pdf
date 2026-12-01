// The press point of a held middle-button autoscroll (D-92): a small round marker
// with four arrowheads, drawn in the app's own icon style. Pointer only, so it is
// hidden from assistive technology; the view's cursor shows the direction.

export function AutoScrollMarker({ x, y }: { x: number; y: number }) {
  return (
    <div
      className="autoscroll-marker"
      style={{ left: x, top: y }}
      aria-hidden="true"
      data-testid="autoscroll-marker"
    >
      <svg width="32" height="32" viewBox="0 0 32 32" focusable="false">
        <circle className="autoscroll-marker-ring" cx="16" cy="16" r="15" />
        <circle className="autoscroll-marker-mark" cx="16" cy="16" r="2" />
        <path
          className="autoscroll-marker-mark"
          d="M16 4.5 L19.5 9 H12.5 Z M16 27.5 L12.5 23 H19.5 Z M4.5 16 L9 12.5 V19.5 Z M27.5 16 L23 19.5 V12.5 Z"
        />
      </svg>
    </div>
  );
}
