// What takes the click that selects a measurement (model/measureHit.ts): its
// lines, arcs, symbol, see-through fill and caption, as the sheet shows them,
// with the same reach around a line as the annotation plugin gives a comment
// (20 screen pixels). Transparent; shown only while the measurement is not
// selected (the plugin's frame takes the presses then). No PDF work.
import { PdfAnnotationSubtype, type PdfAnnotationObject } from '@embedpdf/models';
import type { PointerEvent } from 'react';
import { measureHit } from '../../model/measureHit';
import type { Pt } from '../../model/measureGeometry';
import { metaOf } from '../../model/measureMarkup';
import { metaFor } from './measurements';

/** A line or shape read from a file: a measurement by its file data (D-74), if any. */
const SHAPES: ReadonlySet<PdfAnnotationSubtype> = new Set([
  PdfAnnotationSubtype.LINE,
  PdfAnnotationSubtype.POLYLINE,
  PdfAnnotationSubtype.POLYGON,
]);

/** The annotation with its measurement data, or null for anything that is not one. */
function measured(docId: string, a: PdfAnnotationObject): PdfAnnotationObject | null {
  if (metaOf(a)) return a;
  if (!SHAPES.has(a.type)) return null;
  const meta = metaFor(docId, a);
  return meta ? ({ ...a, measure: meta } as unknown as PdfAnnotationObject) : null;
}

/** The width a click may land in around a line, screen pixels (as the plugin's hit areas). */
export const HIT_REACH_PX = 20;

export function MeasureHitArea({
  documentId,
  annotation: given,
  scale,
  onSelect,
}: {
  documentId: string;
  /** The annotation, with a Stamp's file data already added (withFileMeta). */
  annotation: PdfAnnotationObject;
  scale: number;
  onSelect: (e: PointerEvent<SVGElement>) => void;
}) {
  const annotation = measured(documentId, given);
  if (!annotation) return null;
  const hit = measureHit(annotation);
  if (!hit) return null;
  const { origin } = annotation.rect;
  const xy = (p: Pt): string =>
    `${String((p.x - origin.x) * scale)},${String((p.y - origin.y) * scale)}`;
  const path = (rings: Pt[][]): string =>
    rings
      .filter((r) => r.length > 1)
      .map((r) => `M${r.map(xy).join(' L')} Z`)
      .join(' ');
  const width = Math.max(
    HIT_REACH_PX,
    ((annotation as { strokeWidth?: number }).strokeWidth ?? 1) * scale,
  );
  return (
    <svg className="measure-hit" aria-hidden="true" data-testid="measure-hit">
      <g onPointerDown={onSelect}>
        {hit.strokes.map((s, i) => (
          <polyline
            key={`s${String(i)}`}
            className="measure-hit-stroke"
            points={s.map(xy).join(' ')}
            strokeWidth={width}
          />
        ))}
        {hit.fills.map((f, i) => (
          <path key={`f${String(i)}`} className="measure-hit-fill" d={path(f)} />
        ))}
        {hit.circles.map((c, i) => (
          <circle
            key={`c${String(i)}`}
            className="measure-hit-fill"
            cx={(c.c.x - origin.x) * scale}
            cy={(c.c.y - origin.y) * scale}
            r={c.r * scale}
            strokeWidth={width}
          />
        ))}
      </g>
    </svg>
  );
}
