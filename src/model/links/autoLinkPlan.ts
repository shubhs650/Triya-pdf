// Auto-link's plan (M15-06, D-83): of the addresses found in the page text,
// the ones that become links. An address an existing link already covers is
// left alone, and so is a second box over the same words. Pure.

export interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

export interface FoundOnPage {
  page: number;
  items: { uri: string; kind: 'web' | 'email'; rect: Box }[];
}

export interface PlannedLink {
  page: number;
  uri: string;
  kind: 'web' | 'email';
  rect: Box;
}

export interface AutoLinkPlan {
  links: PlannedLink[];
  /** Addresses already under a link. */
  linked: number;
  web: number;
  email: number;
}

const area = (b: Box): number => Math.max(0, b.width) * Math.max(0, b.height);

function overlap(a: Box, b: Box): number {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

/** Half or more of the address's box lies under the link. */
export const covers = (link: Box, address: Box): boolean =>
  area(address) > 0 && overlap(link, address) >= area(address) / 2;

export function planAutoLinks(
  found: readonly FoundOnPage[],
  existing: readonly { page: number; rect: Box }[],
): AutoLinkPlan {
  const byPage = new Map<number, Box[]>();
  for (const l of existing) {
    const list = byPage.get(l.page) ?? [];
    list.push(l.rect);
    byPage.set(l.page, list);
  }
  const plan: AutoLinkPlan = { links: [], linked: 0, web: 0, email: 0 };
  for (const p of found) {
    const taken = [...(byPage.get(p.page) ?? [])];
    for (const item of p.items) {
      if (taken.some((r) => covers(r, item.rect))) {
        plan.linked++;
        continue;
      }
      taken.push(item.rect);
      plan.links.push({ page: p.page, uri: item.uri, kind: item.kind, rect: item.rect });
      plan[item.kind]++;
    }
  }
  return plan;
}
