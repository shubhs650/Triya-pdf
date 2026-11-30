// Import as layer (M15-11, D-82): the live placement. On the target page the
// preview follows the pointer until a click puts it down; a drag anywhere on
// the page then moves it, and the arrow keys move it from the preview itself
// (Shift: 10 points). The bar above the document fine-tunes the centre, scale
// and turn in numbers and applies (Enter) or cancels (Escape). A later Move or
// resize shows the import's outline instead of its picture.
import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import { useTranslation } from 'react-i18next';
import { format } from '../../i18n';
import { SCALE_RANGE, previewBox, type Placement } from '../../model/importLayer';
import { Button, TextField } from '../../ui/components';
import {
  applyPlacing,
  cancelPlacing,
  importPlacing,
  updatePlace,
  usePlacing,
} from './importLayerStore';

const MM = 72 / 25.4;
const STEP = 1;
const BIG_STEP = 10;

/** The preview on its page (DocumentView puts one in every page). */
export function ImportPlacementLayer({
  documentId,
  pageIndex,
  scale,
}: {
  documentId: string;
  pageIndex: number;
  scale: number;
}) {
  const { t } = useTranslation();
  const on = usePlacing((p) => p?.docId === documentId && p.page === pageIndex);
  const place = usePlacing((p) => (on ? (p?.place ?? null) : null));
  const size = usePlacing((p) => (on ? (p?.size ?? null) : null));
  const bitmap = usePlacing((p) => (on ? (p?.bitmap ?? null) : null));
  const following = usePlacing((p) => (on ? (p?.following ?? false) : false));
  const opacity = usePlacing((p) => p?.spec?.opacity ?? 1);
  const tint = usePlacing((p) => p?.spec?.tint ?? null);
  const z = usePlacing((p) => p?.spec?.z ?? 'front');
  const mode = usePlacing((p) => p?.mode ?? 'new');
  const root = useRef<HTMLDivElement>(null);
  const box = useRef<HTMLButtonElement>(null);
  const canvas = useRef<HTMLCanvasElement>(null);

  // The pointer: follow, put down, drag (native listeners run before the page's own).
  useEffect(() => {
    const el = root.current;
    if (!el || !on) return;
    let drag: { x: number; y: number; from: Placement } | null = null;
    const at = (e: PointerEvent) => ({ x: e.offsetX / scale, y: e.offsetY / scale });
    const current = () => importPlacing.getState().placing;
    const move = (e: PointerEvent) => {
      const p = current();
      if (!p) return;
      e.stopPropagation();
      const pt = at(e);
      if (drag) updatePlace({ cx: drag.from.cx + pt.x - drag.x, cy: drag.from.cy + pt.y - drag.y });
      else if (p.following) updatePlace({ cx: pt.x, cy: pt.y });
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0) return;
      const p = current();
      if (!p) return;
      e.preventDefault();
      e.stopPropagation();
      el.setPointerCapture(e.pointerId);
      const pt = at(e);
      if (p.following) updatePlace({ cx: pt.x, cy: pt.y }, true);
      const now = current()?.place ?? p.place;
      drag = { x: pt.x, y: pt.y, from: now };
      box.current?.focus({ preventScroll: true });
    };
    const up = (e: PointerEvent) => {
      if (!drag) return;
      e.stopPropagation();
      drag = null;
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', up);
    return () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', up);
    };
  }, [on, scale]);

  // The keyboard starts on the preview (after the dialog gave focus back to its opener).
  useEffect(() => {
    if (!on) return;
    const id = requestAnimationFrame(() => {
      requestAnimationFrame(() => {
        box.current?.focus({ preventScroll: true });
      });
    });
    return () => {
      cancelAnimationFrame(id);
    };
  }, [on]);

  // The source page, tinted as the import will be (its lightness kept).
  useEffect(() => {
    const c = canvas.current;
    if (!c || !bitmap) return;
    c.width = bitmap.width;
    c.height = bitmap.height;
    const ctx = c.getContext('2d');
    if (!ctx) return;
    ctx.clearRect(0, 0, c.width, c.height);
    if (!tint) {
      ctx.drawImage(bitmap, 0, 0);
      return;
    }
    ctx.filter = 'grayscale(1)';
    ctx.drawImage(bitmap, 0, 0);
    ctx.filter = 'none';
    ctx.globalCompositeOperation = 'screen';
    ctx.fillStyle = `rgb(${tint.join(',')})`;
    ctx.fillRect(0, 0, c.width, c.height);
    ctx.globalCompositeOperation = 'destination-in';
    ctx.drawImage(bitmap, 0, 0);
    ctx.globalCompositeOperation = 'source-over';
  }, [bitmap, tint]);

  if (!on || !place || !size) return null;
  const b = previewBox(size, place, scale);
  const nudge = (e: ReactKeyboardEvent) => {
    const d = e.shiftKey ? BIG_STEP : STEP;
    const by: Record<string, [number, number]> = {
      ArrowLeft: [-d, 0],
      ArrowRight: [d, 0],
      ArrowUp: [0, -d],
      ArrowDown: [0, d],
    };
    const v = by[e.key];
    if (!v) return;
    e.preventDefault();
    e.stopPropagation();
    updatePlace({ cx: place.cx + v[0], cy: place.cy + v[1] }, true);
  };
  return (
    <div
      ref={root}
      className="import-place-layer"
      data-testid="import-place-layer"
      data-following={following || undefined}
    >
      <button
        type="button"
        ref={box}
        className={`import-place-box import-place-box--${mode}`}
        data-testid="import-place-box"
        data-z={z}
        aria-roledescription={t('importLayer.previewRole')}
        aria-label={t('importLayer.previewLabel')}
        onKeyDown={nudge}
        style={{
          left: `${String(b.left)}px`,
          top: `${String(b.top)}px`,
          width: `${String(b.width)}px`,
          height: `${String(b.height)}px`,
          transform: `rotate(${String(b.rotate)}deg)`,
          opacity: mode === 'new' ? opacity : 1,
        }}
      >
        {bitmap ? <canvas ref={canvas} className="import-place-canvas" aria-hidden="true" /> : null}
      </button>
    </div>
  );
}

const mmText = (pt: number): string => format.number(pt / MM, 1);
const num = (text: string): number | null => {
  const v = Number(text.replace(/\s/gu, '').replace(',', '.'));
  return text.trim() !== '' && Number.isFinite(v) ? v : null;
};

/** The bar above the document while an import is placed. */
export function ImportPlacementBar() {
  const placing = usePlacing((p) => p);
  if (!placing) return null;
  return <PlacementBar key={`${placing.docId}:${placing.mode}`} />;
}

function PlacementBar() {
  const { t } = useTranslation();
  const ids = useId();
  const place = usePlacing((p) => p?.place);
  const count = usePlacing((p) => p?.count ?? 0);
  const mode = usePlacing((p) => p?.mode ?? 'new');
  const following = usePlacing((p) => p?.following ?? false);
  // Text as typed, kept while the field has focus; otherwise the placement's numbers.
  const [typed, setTyped] = useState<Partial<Record<'x' | 'y' | 's' | 'r', string>>>({});

  // Escape cancels and Enter applies from anywhere but a button or a list.
  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        cancelPlacing();
        return;
      }
      if (e.key !== 'Enter' || e.altKey || e.ctrlKey || e.metaKey) return;
      const el = e.target as HTMLElement | null;
      // The bar's own buttons act as buttons; lists, menus and dialogs keep their Enter.
      if (el?.closest('select, textarea, [role="menu"], [role="dialog"]')) return;
      if (el?.closest('button') && el.closest('[data-testid="import-place-bar"]')) return;
      e.preventDefault();
      e.stopPropagation();
      void applyPlacing();
    };
    window.addEventListener('keydown', key, true);
    return () => {
      window.removeEventListener('keydown', key, true);
    };
  }, []);

  if (!place) return null;
  const shown = {
    x: typed.x ?? mmText(place.cx),
    y: typed.y ?? mmText(place.cy),
    s: typed.s ?? format.number(place.scale * 100, 1),
    r: typed.r ?? format.number(place.rotation, 0),
  };
  const field = (
    k: 'x' | 'y' | 's' | 'r',
    label: string,
    commit: (v: number) => Partial<Placement> | null,
  ) => (
    <TextField
      key={k}
      label={label}
      inputMode="decimal"
      value={shown[k]}
      data-field={k}
      onChange={(e) => {
        const text = e.currentTarget.value;
        setTyped((s) => ({ ...s, [k]: text }));
        const v = num(text);
        const p = v === null ? null : commit(v);
        if (p) updatePlace(p, true);
      }}
      onBlur={() => {
        setTyped((s) => Object.fromEntries(Object.entries(s).filter(([key]) => key !== k)));
      }}
    />
  );
  return (
    <div
      className="link-spot-bar import-place-bar"
      role="region"
      aria-label={t('importLayer.barLabel')}
      data-testid="import-place-bar"
    >
      <p className="link-spot-bar-text" id={`${ids}-hint`}>
        {mode === 'move'
          ? t('importLayer.moveHint')
          : following
            ? t('importLayer.followHint')
            : t('importLayer.dragHint')}
      </p>
      <div className="import-place-fields">
        {field('x', t('importLayer.x'), (v) => ({ cx: v * MM }))}
        {field('y', t('importLayer.y'), (v) => ({ cy: v * MM }))}
        {field('s', t('importLayer.scale'), (v) =>
          v >= SCALE_RANGE[0] * 100 && v <= SCALE_RANGE[1] * 100 ? { scale: v / 100 } : null,
        )}
        {field('r', t('importLayer.rotationShort'), (v) => ({ rotation: ((v % 360) + 360) % 360 }))}
      </div>
      <Button
        label={t('importLayer.apply', { count, formatted: format.number(count, 0) })}
        variant="primary"
        aria-describedby={`${ids}-hint`}
        onClick={() => {
          void applyPlacing();
        }}
      />
      <Button
        label={t('importLayer.cancel')}
        onClick={() => {
          cancelPlacing();
        }}
      />
    </div>
  );
}
