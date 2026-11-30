import { useMemo } from 'react';
import {
  spacingOf,
  templateDrawing,
  type GridSpacing,
  type TemplateKind,
  type TitleBlockPlace,
} from '../../model/templates/geometry';

// A small picture of a template's page (M15-13, D-87), drawn from the same
// geometry the Work worker writes. Grids are drawn on a page a quarter of A4,
// with the real spacing, so their squares stay large enough to see; the
// sketch sheet on a whole A4 page, scaled down. Decorative: the choice's name
// is its label.

const SMALL: readonly [number, number] = [148.82, 210.47];
const A4: readonly [number, number] = [595.28, 841.89];

export function TemplatePreview({
  kind,
  spacing,
  titleBlock,
  landscape = false,
}: {
  kind: TemplateKind;
  spacing?: GridSpacing;
  titleBlock?: TitleBlockPlace;
  landscape?: boolean;
}) {
  const [pw, ph] = kind === 'sketch' ? A4 : SMALL;
  const [w, h] = landscape ? [ph, pw] : [pw, ph];
  const d = useMemo(() => {
    const spec = {
      kind,
      ...(spacing ? { spacing } : {}),
      ...(titleBlock ? { titleBlock } : {}),
    };
    const s = spacingOf(spec);
    return templateDrawing(s ? { ...spec, spacing: s } : spec, w, h);
  }, [kind, spacing, titleBlock, w, h]);
  // SVG's y runs down: flip each point.
  const y = (v: number) => h - v;
  const line = ([x0, y0, x1, y1]: readonly number[]) =>
    `M${String(x0)} ${String(y(y0 ?? 0))}L${String(x1)} ${String(y(y1 ?? 0))}`;
  return (
    <svg
      className="template-preview"
      viewBox={`0 0 ${String(w)} ${String(h)}`}
      aria-hidden="true"
      focusable="false"
      data-kind={kind}
    >
      <rect className="template-preview-page" x={0} y={0} width={w} height={h} />
      {d.minor.length ? (
        <path className="template-preview-minor" d={d.minor.map(line).join('')} />
      ) : null}
      {d.major.length ? (
        <path className="template-preview-major" d={d.major.map(line).join('')} />
      ) : null}
      {d.dots.length ? (
        <path
          className="template-preview-dot"
          d={d.dots.map(([x, py]) => `M${String(x)} ${String(y(py))}h0`).join('')}
        />
      ) : null}
      {d.frame ? (
        <rect
          className="template-preview-frame"
          x={d.frame[0]}
          y={y(d.frame[1] + d.frame[3])}
          width={d.frame[2]}
          height={d.frame[3]}
        />
      ) : null}
      {d.blockLines.length ? (
        <path className="template-preview-frame" d={d.blockLines.map(line).join('')} />
      ) : null}
    </svg>
  );
}
