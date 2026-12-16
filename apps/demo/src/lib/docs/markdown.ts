/**
 * The Markdown form of an MDX docs page, as served at /docs/<slug>.md, in
 * llms-full.txt and by "Copy page".
 *
 * It starts from the authored MDX after Fumadocs' remark-llms pass (imports
 * removed) and turns the parts only our renderer understands into plain
 * Markdown, so an agent reads it without knowing our components:
 * <Callout> becomes a blockquote, <Steps> and <Checklist> numbered lists, UI
 * previews are dropped, heading ids and
 * fence-only meta are dropped, and site links become absolute URLs.
 */
import { SITE, canonicalUrl, type DocsPage } from './source';

function plainProse(text: string, pageUrl: string): string {
  return text
    // <Callout type="note" title="Version scope">body</Callout>
    .replace(/<Callout(?:\s+type="(\w+)")?(?:\s+title="([^"]*)")?\s*>([\s\S]*?)<\/Callout>/g, (_m, type = 'note', title, body: string) => {
      const label = title ?? ({ note: 'Note', tip: 'Tip', warning: 'Warning' } as Record<string, string>)[type] ?? 'Note';
      const lines = body.trim().split('\n').map((l) => l.trim());
      return [`> **${label}:** ${lines[0]}`, ...lines.slice(1).map((l) => `> ${l}`)].join('\n');
    })
    // Pictures of the UI and the home's indexes have no Markdown form.
    .replace(/<(Preview|WalletStrip|StackGrid|ComponentCards)\b[^>]*\/>\n?/g, '')
    // Layout wrappers keep only their content; the hero's heading is the page's # title.
    .replace(/<\/?(HomeHero|HomeStart|Features)\b[^>]*>\n?/g, '')
    .replace(/<Feature title="([^"]*)">([\s\S]*?)<\/Feature>/g, '- **$1:** $2')
    // <Pairs> only lays out the list inside it.
    .replace(/<\/?Pairs>\n?/g, '')
    // <Steps><Step>a</Step>…</Steps> and <Checklist><Check>a</Check>…</Checklist>
    .replace(/<(Steps|Checklist)>([\s\S]*?)<\/\1>/g, (_m, _tag: string, inner: string) =>
      [...inner.matchAll(/<(?:Step|Check)>([\s\S]*?)<\/(?:Step|Check)>/g)]
        .map((s, i) => `${i + 1}. ${s[1].trim().split('\n').map((l) => l.trim()).join(' ')}`)
        .join('\n'))
    // ## Heading [#id]
    .replace(/^(#{2,6} .*?) \[#[^\]]+\]$/gm, '$1')
    // Site links become absolute, so the text stands alone.
    .replace(/\]\(#([^)]+)\)/g, `](${pageUrl}#$1)`)
    .replace(/\]\((\/[^)]*)\)/g, `](${SITE}$1)`);
}

function plainFence(open: string): string {
  // ```tsx tab="Next.js" title="app/x.tsx" tab-group="framework" {1,4}
  const lang = /^```(\S*)/.exec(open)?.[1] ?? '';
  const title = /title="([^"]*)"/.exec(open)?.[1];
  const tab = /tab="([^"]*)"/.exec(open)?.[1];
  const label = [tab, title].filter(Boolean).join(': ');
  return `\`\`\`${lang === 'npm' ? 'bash' : lang}${label ? ` title="${label}"` : ''}`;
}

export function toPlainMarkdown(mdx: string, pageUrl: string): string {
  const out: string[] = [];
  let prose: string[] = [];
  let inFence = false;
  const flush = () => { if (prose.length) out.push(plainProse(prose.join('\n'), pageUrl)); prose = []; };
  for (const line of mdx.split('\n')) {
    if (line.startsWith('```')) {
      if (!inFence) { flush(); out.push(plainFence(line)); } else out.push('```');
      inFence = !inFence;
    } else if (inFence) out.push(line);
    else prose.push(line);
  }
  flush();
  return out.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

/**
 * The first line of every /docs/<slug>.md response, so an agent that fetched
 * one page alone can find the full index.
 */
export const INDEX_POINTER = '> For the complete documentation index, see [llms.txt](https://partylayer.xyz/llms.txt)';

export async function pageMarkdown(page: DocsPage): Promise<string> {
  const url = canonicalUrl(page);
  const body = toPlainMarkdown(await page.data.getText('processed'), url);
  const modified = page.data.lastModified;
  const meta = [
    `Source: ${url}`,
    `Applies to: ${page.data.appliesTo.join(', ')}`,
    modified ? `Last updated: ${modified.toISOString().slice(0, 10)}` : undefined,
  ].filter(Boolean);
  return `# ${page.data.heading ?? page.data.title}\n\n> ${page.data.description}\n\n${meta.join('  \n')}\n\n${body}\n`;
}
