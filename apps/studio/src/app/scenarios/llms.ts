// The llms.txt files: plain Markdown built from the same catalog and code the
// pages render, so they cannot drift from the site.
import { DOCS_URL, GROUPS, MAIN_SITE, SCENARIOS, SITE_URL, docsUrl, scenarioUrl } from './catalog';
import { variantsOf } from './definitions';
import { PACKAGE_VERSIONS } from './versions';

const INTRO = `# PartyLayer Studio

> Runnable, editable examples of Canton wallet integration with PartyLayer. Each scenario is a small app that runs in the browser (Sandpack) on the published PartyLayer packages, against a mock CIP-0103 wallet from @partylayer/testing whose answers (approve, reject, or a PartyLayer error code) the page controls.

- Packages: @partylayer/react ${PACKAGE_VERSIONS['@partylayer/react']}, @partylayer/sdk ${PACKAGE_VERSIONS['@partylayer/sdk']}, @partylayer/vue ${PACKAGE_VERSIONS['@partylayer/vue']}, @partylayer/testing ${PACKAGE_VERSIONS['@partylayer/testing']}.
- The mock wallet is announced with announceMockWallet() and discovered over CIP-0103 like a browser extension; a real app uses PartyLayerKit with no mock and no Studio file.
- The full documentation index: ${MAIN_SITE}/llms.txt. Docs: ${DOCS_URL}.
`;

export function llmsTxt(): string {
  const sections = GROUPS.map((group) => {
    const items = SCENARIOS.filter((s) => s.group === group).map(
      (s) => `- [${s.title}](${scenarioUrl(s.slug)}): ${s.summary}`,
    );
    return `## ${group}\n\n${items.join('\n')}`;
  });
  return `${INTRO}\n${sections.join('\n\n')}\n\n## Optional\n\n- [Every scenario with its full source](${SITE_URL}/llms-full.txt)\n`;
}

export function llmsFullTxt(): string {
  const parts = SCENARIOS.map((s) => {
    const variants = variantsOf(s.slug);
    const code = variants
      .map((variant) => {
        const files = Object.entries(variant.files)
          .filter(([path, file]) => !file.hidden && !path.includes('studio.'))
          .map(([path, file]) => {
            const language = path.endsWith('.vue') ? 'vue' : path.endsWith('.js') ? 'js' : path.endsWith('.tsx') ? 'tsx' : 'ts';
            return `#### ${variant.label}: ${path.replace(/^\//, '')}\n\n\`\`\`${language}\n${file.code.trimEnd()}\n\`\`\``;
          });
        return files.join('\n\n');
      })
      .join('\n\n');
    const docs = s.docs.map((d) => `- [${d.label}](${docsUrl(d.path)})`).join('\n');
    const steps = s.steps.map((step, index) => `${index + 1}. ${step}`).join('\n');
    return `## ${s.title}\n\nURL: ${scenarioUrl(s.slug)}\n\n${s.intro}\n\nTry it:\n\n${steps}\n\nDocs:\n\n${docs}\n\n${code}`;
  });
  return `${INTRO}\nThe studio file each sandbox also contains (the mock wallet and the link to the Studio page) is left out: an app does not need it.\n\n${parts.join('\n\n')}\n`;
}
