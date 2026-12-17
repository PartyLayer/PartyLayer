// Studio's home: what Studio is, every scenario with a sentence on what it
// shows, and how a sandbox is put together. All server-rendered text.
import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowIcon, ScenarioNav } from './components/Chrome';
import {
  DOCS_URL,
  GROUPS,
  KIT_PLAYGROUND_URL,
  MAIN_SITE,
  SCENARIOS,
  SITE_URL,
  docsUrl,
  scenarioUrl,
} from './scenarios/catalog';
import { PACKAGE_VERSIONS } from './scenarios/versions';

const TITLE = 'PartyLayer Studio: runnable Canton wallet patterns';
const DESCRIPTION =
  'Edit and run Canton wallet examples on the current PartyLayer packages: connect, sign, submit, sessions, TanStack Query, Vue and vanilla TypeScript.';

export const metadata: Metadata = {
  title: { absolute: TITLE },
  description: DESCRIPTION,
  alternates: { canonical: SITE_URL },
  openGraph: { url: SITE_URL, title: TITLE, description: DESCRIPTION },
  // Restated: a page's own twitter object replaces the layout's, card included.
  twitter: { card: 'summary_large_image', title: TITLE, description: DESCRIPTION },
};

const KIT_SNIPPET = `import { PartyLayerKit, ConnectButton } from '@partylayer/react';

export default function App() {
  return (
    <PartyLayerKit network="devnet" appName="My dApp">
      <ConnectButton />
    </PartyLayerKit>
  );
}`;

export default function StudioHome() {
  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'WebApplication',
      name: 'PartyLayer Studio',
      url: SITE_URL,
      description: DESCRIPTION,
      applicationCategory: 'DeveloperApplication',
      operatingSystem: 'Web browser',
      browserRequirements: 'Requires JavaScript.',
      isAccessibleForFree: true,
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'USD' },
      creator: { '@type': 'Organization', name: 'PartyLayer', url: MAIN_SITE },
      softwareHelp: { '@type': 'CreativeWork', url: DOCS_URL },
    },
    {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: 'PartyLayer Studio scenarios',
      itemListElement: SCENARIOS.map((scenario, index) => ({
        '@type': 'ListItem',
        position: index + 1,
        name: scenario.title,
        url: scenarioUrl(scenario.slug),
      })),
    },
  ];

  return (
    <div className="st-layout">
      <ScenarioNav />
      <main id="main" className="st-main st-home">
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />

        <section className="st-hero" aria-labelledby="studio-title">
          <p className="st-eyebrow">PartyLayer Studio</p>
          <h1 id="studio-title">Runnable Canton wallet patterns</h1>
          <p className="st-lead">
            Each scenario is a small app you can edit and run in the browser. It uses the published PartyLayer packages
            and a mock CIP-0103 wallet you control: approve a request, reject it, or make it fail with a real PartyLayer
            error code, then read how the app handles each answer.
          </p>
          <div className="st-hero-actions">
            <Link href="/s/connect" className="st-button st-button--primary">
              Start with Connect a wallet
            </Link>
            <a href={docsUrl('/docs/quick-start')} className="st-button">
              Read the quick start
            </a>
          </div>
          <dl className="st-facts">
            <div>
              <dt>Packages</dt>
              <dd className="st-fact-list">
                <code>@partylayer/react {PACKAGE_VERSIONS['@partylayer/react']}</code>{' '}
                <code>@partylayer/vue {PACKAGE_VERSIONS['@partylayer/vue']}</code>
              </dd>
            </div>
            <div>
              <dt>Wallet</dt>
              <dd>
                Mock Wallet, from <code>@partylayer/testing {PACKAGE_VERSIONS['@partylayer/testing']}</code>
              </dd>
            </div>
            <div>
              <dt>Network</dt>
              <dd>
                <code>network=&quot;devnet&quot;</code> in the code. The mock needs no funds and no extension.
              </dd>
            </div>
          </dl>
        </section>

        {GROUPS.map((group) => (
          <section key={group} className="st-group" aria-labelledby={`group-${group}`}>
            <h2 id={`group-${group}`}>{group}</h2>
            <ul className="st-cards">
              {SCENARIOS.filter((s) => s.group === group).map((s) => (
                <li key={s.slug}>
                  <Link href={`/s/${s.slug}`} className="st-card">
                    <h3>{s.title}</h3>
                    <p>{s.summary}</p>
                    <p className="st-card-apis" aria-label="APIs used">
                      {s.apis.slice(0, 4).map((api) => (
                        <code key={api}>{api}</code>
                      ))}
                    </p>
                  </Link>
                </li>
              ))}
            </ul>
          </section>
        ))}

        <section className="st-group" aria-labelledby="how-title">
          <h2 id="how-title">How a scenario runs</h2>
          <ol className="st-how">
            <li>
              <h3>The published packages</h3>
              <p>
                Sandpack installs the PartyLayer versions this repository last released. Every release moves Studio with
                it, and a gate compiles every scenario against the packages before it ships.
              </p>
            </li>
            <li>
              <h3>A wallet you control</h3>
              <p>
                <code>announceMockWallet</code> from <code>@partylayer/testing</code> announces a CIP-0103 wallet in the
                preview, as an extension does. PartyLayer discovers it next to the real wallets in the public registry.
                The panel above the code sets its answer per method.
              </p>
            </li>
            <li>
              <h3>Code you can take</h3>
              <p>
                The code in the editor is the integration code. Edit it and the preview recompiles; copy it, share a link
                to the same setup, or open it in CodeSandbox.
              </p>
            </li>
          </ol>
        </section>

        <section className="st-group st-takeaway" aria-labelledby="app-title">
          <div>
            <h2 id="app-title">In your app</h2>
            <p>
              Install <code>@partylayer/react</code> with <code>@tanstack/react-query</code>, mount one kit and add the
              button. Users pick their own wallet; there is no mock and no Studio file.
            </p>
            <div className="st-hero-actions">
              <a href={docsUrl('/docs/quick-start')} className="st-button st-button--primary">
                Quick start <ArrowIcon />
              </a>
              <a href={KIT_PLAYGROUND_URL} className="st-button">
                Try the kit playground <ArrowIcon />
              </a>
            </div>
          </div>
          <pre className="st-snippet" tabIndex={0} aria-label="PartyLayerKit example">
            <code>{KIT_SNIPPET}</code>
          </pre>
        </section>
      </main>
    </div>
  );
}
