// One scenario: its own URL, title, description and canonical; the text on
// the server (what it shows, what to try, the APIs, the docs); the live
// workbench as a client island.
import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import { ArrowIcon, ScenarioNav } from '../../components/Chrome';
import { CopyLinkButton } from '../../components/CopyLinkButton';
import { Workbench } from '../../components/Workbench';
import {
  MAIN_SITE,
  SCENARIOS,
  SITE_URL,
  docsUrl,
  scenarioBySlug,
  scenarioUrl,
} from '../../scenarios/catalog';
import { variantsOf } from '../../scenarios/definitions';

type Props = { params: Promise<{ slug: string }> };

export const dynamicParams = false;

export function generateStaticParams() {
  return SCENARIOS.map((scenario) => ({ slug: scenario.slug }));
}

export async function generateMetadata({ params }: Props): Promise<Metadata> {
  const scenario = scenarioBySlug((await params).slug);
  if (!scenario) return {};
  const url = scenarioUrl(scenario.slug);
  return {
    title: scenario.title,
    description: scenario.summary,
    alternates: { canonical: url },
    openGraph: { url, title: `${scenario.title} | PartyLayer Studio`, description: scenario.summary, type: 'article' },
    // Restated: a page's own twitter object replaces the layout's, card included.
    twitter: { card: 'summary_large_image', title: `${scenario.title} | PartyLayer Studio`, description: scenario.summary },
  };
}

export default async function ScenarioPage({ params }: Props) {
  const scenario = scenarioBySlug((await params).slug);
  if (!scenario) notFound();
  const index = SCENARIOS.indexOf(scenario);
  const previous = SCENARIOS[index - 1];
  const next = SCENARIOS[index + 1];
  const variants = variantsOf(scenario.slug);
  const url = scenarioUrl(scenario.slug);

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'BreadcrumbList',
      itemListElement: [
        { '@type': 'ListItem', position: 1, name: 'PartyLayer', item: MAIN_SITE },
        { '@type': 'ListItem', position: 2, name: 'Studio', item: SITE_URL },
        { '@type': 'ListItem', position: 3, name: scenario.title, item: url },
      ],
    },
    {
      '@context': 'https://schema.org',
      '@type': 'SoftwareSourceCode',
      name: `${scenario.title}: PartyLayer Studio example`,
      description: scenario.summary,
      url,
      codeSampleType: 'full solution',
      programmingLanguage: variants.map((v) => (v.template === 'vue' ? 'Vue' : 'TypeScript')).filter((v, i, a) => a.indexOf(v) === i),
      runtimePlatform: 'Web browser',
      codeRepository: 'https://github.com/PartyLayer/PartyLayer/tree/main/apps/studio',
      license: 'https://opensource.org/licenses/MIT',
      isPartOf: { '@type': 'WebApplication', name: 'PartyLayer Studio', url: SITE_URL },
      about: scenario.apis.map((api) => ({ '@type': 'Thing', name: api })),
      softwareRequirements: Object.entries(variants[0].dependencies).map(([name, version]) => `${name}@${version}`),
    },
  ];

  return (
    <div className="st-layout">
      <ScenarioNav current={scenario.slug} />
      <main id="main" className="st-main">
        <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(jsonLd) }} />

        <nav aria-label="Breadcrumb" className="st-breadcrumb">
          <ol>
            <li><Link href="/">Studio</Link></li>
            <li><span>{scenario.group}</span></li>
            <li><span aria-current="page">{scenario.title}</span></li>
          </ol>
        </nav>

        <header className="st-scenario-head">
          <div>
            <h1>{scenario.title}</h1>
            <p className="st-lead">{scenario.summary}</p>
          </div>
          <div className="st-head-actions">
            <CopyLinkButton />
            <a href={docsUrl(scenario.docs[0].path)} className="st-button">
              Open in docs <ArrowIcon />
            </a>
          </div>
        </header>

        <Workbench slug={scenario.slug} driver={scenario.driver} />

        <div className="st-details">
          <section aria-labelledby="try-title" className="st-detail">
            <h2 id="try-title">Try it</h2>
            <ol className="st-steps">
              {scenario.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          </section>
          <section aria-labelledby="shows-title" className="st-detail">
            <h2 id="shows-title">What it shows</h2>
            <p>{scenario.intro}</p>
            <h3>APIs in the code</h3>
            <p className="st-card-apis">
              {scenario.apis.map((api) => (
                <code key={api}>{api}</code>
              ))}
            </p>
          </section>
          <section aria-labelledby="docs-title" className="st-detail">
            <h2 id="docs-title">Read in the docs</h2>
            <ul className="st-doc-links">
              {scenario.docs.map((doc) => (
                <li key={doc.path}>
                  <a href={docsUrl(doc.path)}>
                    {doc.label} <ArrowIcon />
                  </a>
                </li>
              ))}
            </ul>
            <h3>Runs on</h3>
            <p className="st-card-apis">
              {Object.entries(variants[0].dependencies)
                .filter(([name]) => name.startsWith('@partylayer/'))
                .map(([name, version]) => (
                  <code key={name}>
                    {name} {version}
                  </code>
                ))}
            </p>
          </section>
        </div>

        <nav className="st-pager" aria-label="More scenarios">
          {previous ? (
            <Link href={`/s/${previous.slug}`} className="st-pager-link">
              <span className="st-pager-label">Previous</span>
              <span>{previous.title}</span>
            </Link>
          ) : (
            <Link href="/" className="st-pager-link">
              <span className="st-pager-label">Back to</span>
              <span>All scenarios</span>
            </Link>
          )}
          {next && (
            <Link href={`/s/${next.slug}`} className="st-pager-link st-pager-link--next">
              <span className="st-pager-label">Next</span>
              <span>{next.title}</span>
            </Link>
          )}
        </nav>
      </main>
    </div>
  );
}
