/**
 * Facts the docs render from source files at build time instead of typing
 * them by hand, so a page cannot drift from the code it describes.
 *
 * An MDX page writes a placeholder element, e.g. `<WalletTable kind="networks" />`.
 * This remark plugin replaces it with a plain Markdown node (a table or a
 * list) built from the source file. Fumadocs builds the search records and
 * the Markdown of a page (/docs/<slug>.md, llms-full.txt, "Copy page") from
 * the authored source, so the generated node also takes the placeholder's
 * source position and its Markdown is registered with `replaceSource`: the
 * HTML page, search and the Markdown forms carry the same generated text.
 *
 * Generated content holds no headings: heading ids are assigned before this
 * plugin runs. Each generator lives in ./generated/*.
 */
import type { Root, RootContent } from 'mdast';
import type { VFile } from 'vfile';
import { replaceSource } from 'fumadocs-core/mdx-plugins/stringifier';
import { type Attributes, toMarkdown } from './generated/mdast';
import { errorCodes } from './generated/errors';
import { packageVersions } from './generated/packages';
import { propsTable } from './generated/props';
import { sizeBudgets } from './generated/sizes';
import { walletTable } from './generated/wallets';

type Generator = (attributes: Attributes) => RootContent;

const GENERATORS: Record<string, Generator> = {
  WalletTable: walletTable,
  PackageVersions: packageVersions,
  SizeBudgets: sizeBudgets,
  ErrorCodes: errorCodes,
  PropsTable: propsTable,
};

/** Generator names, for the docs gates (a placeholder must name one of these). */
export const GENERATED_COMPONENTS = Object.keys(GENERATORS);

interface JsxElement {
  type: 'mdxJsxFlowElement';
  name: string | null;
  attributes: { type: string; name?: string; value?: unknown }[];
  position?: RootContent['position'];
}

function attributesOf(node: JsxElement, file: string): Attributes {
  const out: Attributes = {};
  for (const a of node.attributes) {
    if (a.type !== 'mdxJsxAttribute' || !a.name || typeof a.value !== 'string') {
      throw new Error(`${file}: <${node.name}> takes string attributes only`);
    }
    out[a.name] = a.value;
  }
  return out;
}

export function remarkGenerated() {
  return (tree: Root, file: VFile) => {
    const visit = (parent: { children: RootContent[] }) => {
      parent.children = parent.children.map((child) => {
        const node = child as unknown as JsxElement;
        if (node.type === 'mdxJsxFlowElement' && node.name && node.name in GENERATORS) {
          const generated = GENERATORS[node.name](attributesOf(node, file.path ?? 'docs page'));
          generated.position = node.position;
          replaceSource(file, generated, toMarkdown(generated));
          return generated;
        }
        if ('children' in child && Array.isArray(child.children)) visit(child as { children: RootContent[] });
        return child;
      });
    };
    visit(tree);
  };
}
