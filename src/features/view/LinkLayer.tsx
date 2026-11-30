import { PdfAnnotationBorderStyle } from '@embedpdf/models';
import { useEffect, useRef, useState, type CSSProperties } from 'react';
import { useApp } from '../../app/store/appStore';
import { useDocuments } from '../../app/store/documentStore';
import { linkInfo } from '../../model/links/linkInfo';
import { isLink } from '../../model/links/linkTypes';
import { annotationCapability, annotationState } from '../annotate/selection';
import { linkName } from '../links/describe';
import { useSheetNames } from '../sheets/sheetStore';
import { followTarget } from './links';
import { linksOf, onLinksInvalidated, SETTLE_MS, type PageLink } from './pageLinks';

/** How long a clicked link shows its highlight (/H). */
const FLASH_MS = 160;

/** The border a link's /BS (or /Border) and /C ask for, at the page's scale. */
function borderOf(l: PageLink, scale: number): CSSProperties {
  if (!(l.strokeWidth > 0) || !l.strokeColor || l.strokeColor === 'transparent') return {};
  const w = `${String(Math.max(1, l.strokeWidth * scale))}px`;
  if (l.strokeStyle === PdfAnnotationBorderStyle.UNDERLINE)
    return { borderBottom: `${w} solid ${l.strokeColor}` };
  const style = l.strokeStyle === PdfAnnotationBorderStyle.DASHED ? 'dashed' : 'solid';
  return { border: `${w} ${style} ${l.strokeColor}` };
}

/** The plugin's id for a link the Render worker read (same box on the same page). */
function pluginLinkId(docId: string, page: number, l: PageLink): string | null {
  const st = annotationState(docId);
  if (!st) return null;
  const near = (a: number, b: number): boolean => Math.abs(a - b) < 0.5;
  for (const uid of st.pages[page] ?? []) {
    const o = st.byUid[uid]?.object;
    if (!isLink(o)) continue;
    if (o.id === l.id) return o.id;
    const r = o.rect;
    if (
      near(r.origin.x, l.x) &&
      near(r.origin.y, l.y) &&
      near(r.size.width, l.width) &&
      near(r.size.height, l.height)
    )
      return o.id;
  }
  return null;
}

/**
 * Link annotations of one page as buttons over the page (M2-10): internal
 * links jump, external ones and links to another PDF ask first (M2-Q4,
 * M15-06). Keyboard-reachable with a name saying where they go (rule 12).
 * Each draws its border and, while clicked, its highlight (/H; M15-06, D-83).
 * With Select Comments on, a click selects the link instead (its style and
 * target in Properties).
 */
export function LinkLayer({
  documentId,
  pageIndex,
  scale,
}: {
  documentId: string;
  pageIndex: number;
  scale: number;
}) {
  const [links, setLinks] = useState<PageLink[]>([]);
  const pageCount = useDocuments((s) => s.docs[documentId]?.meta.pageCount ?? 0);
  // Link names say the target's sheet number (M15-10).
  const sheets = useSheetNames(documentId);
  const selecting = useApp((s) => s.tool === 'selectObjects');
  const [flash, setFlash] = useState<number | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  // Bumped when links change (the Link tool, M3-09), so the page reads them again.
  const [version, setVersion] = useState(0);
  useEffect(
    () =>
      onLinksInvalidated(() => {
        setVersion((v) => v + 1);
      }),
    [],
  );
  useEffect(
    () => () => {
      clearTimeout(flashTimer.current);
    },
    [],
  );

  useEffect(() => {
    let live = true;
    const timer = setTimeout(() => {
      linksOf(documentId, pageIndex).then(
        (l) => {
          if (live) setLinks(l);
        },
        () => undefined,
      );
    }, SETTLE_MS);
    return () => {
      live = false;
      clearTimeout(timer);
    };
  }, [documentId, pageIndex, version]);

  if (links.length === 0) return null;
  return (
    <div className={selecting ? 'link-layer is-selecting' : 'link-layer'}>
      {links.map((l, i) => {
        const name = linkName(linkInfo(l, pageCount || Number.MAX_SAFE_INTEGER), sheets);
        const h = l.highlight ?? 'I';
        return (
          <button
            key={i}
            type="button"
            className={`link-hit${flash === i ? ` is-flash-${h}` : ''}`}
            aria-label={name}
            title={name}
            data-link={i}
            data-highlight={h}
            style={{
              left: l.x * scale,
              top: l.y * scale,
              width: l.width * scale,
              height: l.height * scale,
              ...borderOf(l, scale),
            }}
            onClick={(e) => {
              e.stopPropagation();
              if (selecting) {
                const id = pluginLinkId(documentId, pageIndex, l);
                if (id)
                  annotationCapability()?.forDocument(documentId).selectAnnotation(pageIndex, id);
                return;
              }
              clearTimeout(flashTimer.current);
              setFlash(i);
              flashTimer.current = setTimeout(() => {
                setFlash(null);
              }, FLASH_MS);
              followTarget(l.target);
            }}
          />
        );
      })}
    </div>
  );
}
