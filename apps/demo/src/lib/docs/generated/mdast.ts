/**
 * mdast builders shared by the generated-docs components (see
 * ../remark-generated.ts), and the Markdown each one serialises to for the
 * Markdown forms of a page.
 */
import path from 'node:path';
import type { List, PhrasingContent, RootContent, Table, TableCell } from 'mdast';

/** The repository root (Next runs with apps/demo as its working directory). */
export const REPO_ROOT = path.resolve(process.cwd(), '../..');

/** A placeholder's string attributes, e.g. { kind: 'networks' }. */
export type Attributes = Record<string, string>;

export type Cell = string | PhrasingContent[];

export function text(value: string): PhrasingContent {
  return { type: 'text', value };
}

export function code(value: string): PhrasingContent {
  return { type: 'inlineCode', value };
}

export function link(url: string, value: string): PhrasingContent {
  return { type: 'link', url, children: [text(value)] };
}

export function strong(value: string): PhrasingContent {
  return { type: 'strong', children: [text(value)] };
}

export function table(header: Cell[], rows: Cell[][]): Table {
  const cell = (value: Cell): TableCell => ({ type: 'tableCell', children: typeof value === 'string' ? [text(value)] : value });
  return {
    type: 'table',
    align: header.map(() => null),
    children: [header, ...rows].map((row) => ({ type: 'tableRow', children: row.map(cell) })),
  };
}

export function list(items: PhrasingContent[][]): List {
  return {
    type: 'list',
    ordered: false,
    spread: false,
    children: items.map((children) => ({ type: 'listItem', spread: false, children: [{ type: 'paragraph', children }] })),
  };
}

/* ─── Markdown ───────────────────────────────────────────────────────────── */

const escape = (value: string, inTable: boolean) => {
  const out = value.replace(/([\\`*_[\]<>{}])/g, '\\$1');
  return inTable ? out.replace(/\|/g, '\\|') : out;
};

function phrasing(nodes: PhrasingContent[], inTable = false): string {
  return nodes.map((node) => {
    switch (node.type) {
      case 'text': return escape(node.value, inTable);
      case 'inlineCode': {
        const value = inTable ? node.value.replace(/\|/g, '\\|') : node.value;
        const ticks = '`'.repeat(Math.max(0, ...[...value.matchAll(/`+/g)].map((m) => m[0].length)) + 1);
        const pad = value.startsWith('`') || value.endsWith('`') ? ' ' : '';
        return `${ticks}${pad}${value}${pad}${ticks}`;
      }
      case 'strong': return `**${phrasing(node.children, inTable)}**`;
      case 'link': return `[${phrasing(node.children, inTable)}](${node.url})`;
      default: throw new Error(`generated docs: no Markdown for a ${node.type} node`);
    }
  }).join('');
}

/** The Markdown of a node a generator returns: a table or a list of one-paragraph items. */
export function toMarkdown(node: RootContent): string {
  if (node.type === 'table') {
    const rows = node.children.map((row) => `| ${row.children.map((cell) => phrasing(cell.children, true)).join(' | ')} |`);
    rows.splice(1, 0, `| ${node.children[0].children.map(() => '---').join(' | ')} |`);
    return rows.join('\n');
  }
  if (node.type === 'list') {
    return node.children.map((item) => {
      const paragraph = item.children[0];
      if (item.children.length !== 1 || paragraph.type !== 'paragraph') throw new Error('generated docs: a list item is one paragraph');
      return `- ${phrasing(paragraph.children)}`;
    }).join('\n');
  }
  throw new Error(`generated docs: no Markdown for a ${node.type} node`);
}
