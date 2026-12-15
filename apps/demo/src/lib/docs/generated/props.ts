/**
 * <PropsTable of="PartyLayerKit" | "ConnectButton" | "WalletModal" />: a
 * component's props, read from its props interface in packages/react/src at
 * build time: the name, the type as written, whether it is required, the
 * default stated in the prop's doc comment and the comment itself. A prop
 * added, removed or retyped in the source shows up here on the next build.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import type { PhrasingContent, RootContent } from 'mdast';
import ts from 'typescript';
import { type Attributes, REPO_ROOT, code, table, text } from './mdast';

const COMPONENTS: Record<string, { file: string; props: string }> = {
  PartyLayerKit: { file: 'packages/react/src/kit.tsx', props: 'PartyLayerKitProps' },
  ConnectButton: { file: 'packages/react/src/connect-button.tsx', props: 'ConnectButtonProps' },
  WalletModal: { file: 'packages/react/src/modal.tsx', props: 'WalletModalProps' },
};

/** Props the source leaves without a doc comment. */
const UNDOCUMENTED: Record<string, string> = {
  'PartyLayerKit.children': 'Your application.',
  'WalletModal.isOpen': 'Whether the modal is open.',
  'WalletModal.onClose': 'Called when the modal closes: on a successful connection (after the short success animation), Escape, the close button or a click outside.',
};

/** The default a doc comment states, in the forms the props comments use. */
export function defaultOf(comment: string): string | undefined {
  const patterns = [
    /\(default:?\s+([^)]+)\)/i, // (default: "Connect Wallet")
    /\bDefault:\s*(.+?)(?:\.\s|\.$|$)/, // Default: false.
    /(`[^`]+`|'[^']+')\s*\(default\b/, // `'compact'` (default, ...
    /('[^']+')\s*=[^,;]*\(default\)/, // 'full' = avatar + id (default)
    /('[^']+')\s*\(default\)/, // 'auto' (default)
  ];
  for (const pattern of patterns) {
    const match = pattern.exec(comment);
    if (match) return match[1].trim().replace(/\s+\(.*$/, '').replace(/^`([^`]*)`$/, '$1');
  }
  return undefined;
}

/**
 * The docs say "wallet integration" where source comments say "adapter":
 * outside code spans the word is reworded; identifiers in code stay as they
 * are (gate:docs-api check d).
 */
const reword = (value: string) => value
  .replace(/\badapters\b/g, 'wallet integrations').replace(/\badapter\b/g, 'wallet integration')
  .replace(/\bAdapters\b/g, 'Wallet integrations').replace(/\bAdapter\b/g, 'Wallet integration');

/** Plain text with `code` spans, as phrasing nodes. */
function prose(value: string): PhrasingContent[] {
  return value.split(/(`[^`]+`)/).filter(Boolean).map((part) => (part.startsWith('`') ? code(part.slice(1, -1)) : text(reword(part))));
}

export function propsTable({ of }: Attributes): RootContent {
  const component = COMPONENTS[of];
  if (!component) throw new Error(`<PropsTable of="${of}">: one of ${Object.keys(COMPONENTS).join(', ')}`);
  const source = ts.createSourceFile(component.file, readFileSync(path.join(REPO_ROOT, component.file), 'utf8'), ts.ScriptTarget.Latest, true);
  const declaration = source.statements.find((s): s is ts.InterfaceDeclaration => ts.isInterfaceDeclaration(s) && s.name.text === component.props);
  if (!declaration) throw new Error(`<PropsTable of="${of}">: no interface ${component.props} in ${component.file}`);
  if (declaration.heritageClauses?.length) throw new Error(`<PropsTable of="${of}">: ${component.props} extends another type; list the inherited props too`);
  const rows = declaration.members.filter(ts.isPropertySignature).map((member) => {
    const name = member.name.getText(source);
    const docs = ts.getJSDocCommentsAndTags(member).filter(ts.isJSDoc);
    const comment = docs.map((d) => ts.getTextOfJSDocComment(d.comment) ?? '').join(' ').replace(/\s+/g, ' ').trim()
      || UNDOCUMENTED[`${of}.${name}`];
    if (!comment) throw new Error(`<PropsTable of="${of}">: ${component.props}.${name} has no doc comment; add one in ${component.file} or a fallback in apps/demo/src/lib/docs/generated/props.ts`);
    const type = (member.type?.getText(source) ?? 'unknown').replace(/\s+/g, ' ').replace(/\( \| /g, '(').replace(/ \)/g, ')');
    const fallback = defaultOf(comment);
    return [
      [code(name)],
      [code(type)],
      member.questionToken ? (fallback ? (/\s/.test(fallback) ? prose(fallback) : [code(fallback)]) : [text('—')]) : [text('required')],
      prose(comment),
    ];
  });
  return table(['Prop', 'Type', 'Default', 'Description'], rows);
}
