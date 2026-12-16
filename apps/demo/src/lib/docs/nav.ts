/**
 * The docs navigation model, from the page tree (content/docs/meta.json).
 *
 * A separator with an icon key ("---[api]API reference---") opens a product
 * area: one entry in the icon rail and one page panel. A separator without
 * one ("---Frameworks---") starts a labelled group inside the current area.
 */
import type * as PageTree from 'fumadocs-core/page-tree';

export interface NavItem { name: string; url: string }
export interface NavGroup { label?: string; items: NavItem[] }
export interface NavArea { key: string; label: string; short: string; groups: NavGroup[] }

/** The rail shows short names; the panel heading shows the full one. */
const SHORT: Record<string, string> = {
  start: 'Start', components: 'Components', api: 'API', guides: 'Guides', recipes: 'Recipes', production: 'Production',
};

export function navAreas(tree: PageTree.Root): NavArea[] {
  const areas: NavArea[] = [];
  const walk = (nodes: PageTree.Node[]) => {
    for (const node of nodes) {
      if (node.type === 'separator') {
        const key = typeof node.icon === 'string' ? node.icon : undefined;
        if (key) areas.push({ key, label: String(node.name ?? ''), short: SHORT[key] ?? String(node.name ?? ''), groups: [{ items: [] }] });
        else areas.at(-1)?.groups.push({ label: String(node.name ?? ''), items: [] });
      } else if (node.type === 'page') {
        if (!areas.length) areas.push({ key: 'docs', label: 'Docs', short: 'Docs', groups: [{ items: [] }] });
        areas.at(-1)!.groups.at(-1)!.items.push({ name: String(node.name), url: node.url });
      } else if (node.type === 'folder') walk(node.children);
    }
  };
  walk(tree.children);
  for (const area of areas) area.groups = area.groups.filter((g) => g.items.length);
  return areas;
}

/** The area and group a URL belongs to. */
export function locate(areas: NavArea[], url: string): { area?: NavArea; group?: NavGroup } {
  for (const area of areas) for (const group of area.groups) if (group.items.some((i) => i.url === url)) return { area, group };
  return {};
}
