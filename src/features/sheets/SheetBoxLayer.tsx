import type { Rect } from '@embedpdf/models';
import { useEffect, useRef, useState } from 'react';
import { useApp } from '../../app/store/appStore';
import { pageSize } from '../snapshot/snapshot';
import { snapshotRect } from '../snapshot/snapshotModel';
import { boxDrawn, useSheetDialog } from './sheetDialog';

/** A drag shorter than this (points) is a click, not a box. */
const MIN_SIDE = 3;

/**
 * Sheet Names' Read from Title Block on a page (M15-10, D-86): while the box
 * tool is on, the page takes the pointer and a drag draws the box round the
 * sheet number (then round the title). The table itself, and the number
 * ranges, are the keyboard way (rule 12).
 */
export function SheetBoxLayer({
  documentId,
  pageIndex,
  scale,
}: {
  documentId: string;
  pageIndex: number;
  scale: number;
}) {
  const on = useApp((s) => s.tool === 'sheetBox');
  const root = useRef<HTMLDivElement>(null);
  const [draft, setDraft] = useState<Rect | null>(null);
  // The number's box stays shown while the title's is drawn.
  const kept = useSheetDialog((s) =>
    s.drawing === 'title' && s.numberBox?.page === pageIndex ? s.numberBox.box : null,
  );

  // Native listeners: they run before the page's own pointer handling (text selection).
  useEffect(() => {
    const el = root.current;
    if (!el || !on) return;
    let start: { x: number; y: number } | null = null;
    const at = (e: PointerEvent) => ({ x: e.offsetX / scale, y: e.offsetY / scale });
    const rectTo = (e: PointerEvent): Rect | null => {
      if (!start) return null;
      const { width, height } = pageSize(documentId, pageIndex);
      return snapshotRect(start, at(e), width, height);
    };
    const down = (e: PointerEvent) => {
      if (e.button !== 0 || e.target !== el) return;
      e.preventDefault();
      e.stopPropagation();
      el.setPointerCapture(e.pointerId);
      el.closest<HTMLElement>('#document-panel')?.focus({ preventScroll: true });
      start = at(e);
      setDraft(null);
    };
    const move = (e: PointerEvent) => {
      if (!start) return;
      e.stopPropagation();
      setDraft(rectTo(e));
    };
    const up = (e: PointerEvent) => {
      if (!start) return;
      e.stopPropagation();
      const r = rectTo(e);
      start = null;
      setDraft(null);
      if (r && r.size.width >= MIN_SIDE && r.size.height >= MIN_SIDE)
        boxDrawn(
          documentId,
          pageIndex,
          { x: r.origin.x, y: r.origin.y, width: r.size.width, height: r.size.height },
          pageSize(documentId, pageIndex),
        );
    };
    const cancel = () => {
      start = null;
      setDraft(null);
    };
    el.addEventListener('pointerdown', down);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', cancel);
    return () => {
      el.removeEventListener('pointerdown', down);
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', cancel);
    };
  }, [on, scale, documentId, pageIndex]);

  if (!on) return null;
  return (
    <div ref={root} className="crop-area-layer sheet-box-layer" data-testid="sheet-box-layer">
      {kept ? (
        <div
          className="sheet-box-rect sheet-box-rect--kept"
          data-testid="sheet-box-number"
          aria-hidden="true"
          style={{
            left: `${String(kept.x * scale)}px`,
            top: `${String(kept.y * scale)}px`,
            width: `${String(kept.width * scale)}px`,
            height: `${String(kept.height * scale)}px`,
          }}
        />
      ) : null}
      {draft ? (
        <div
          className="sheet-box-rect"
          data-testid="sheet-box-draft"
          aria-hidden="true"
          style={{
            left: `${String(draft.origin.x * scale)}px`,
            top: `${String(draft.origin.y * scale)}px`,
            width: `${String(draft.size.width * scale)}px`,
            height: `${String(draft.size.height * scale)}px`,
          }}
        />
      ) : null}
    </div>
  );
}
