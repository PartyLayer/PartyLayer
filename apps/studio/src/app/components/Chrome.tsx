// Studio's page chrome: header, scenario navigation and footer. Server
// components: only the theme toggle is a client island.
import Link from 'next/link';
import {
  DOCS_URL,
  GITHUB_URL,
  GROUPS,
  KIT_PLAYGROUND_URL,
  MAIN_SITE,
  SCENARIOS,
} from '../scenarios/catalog';
import { ThemeToggle } from './ThemeToggle';

function GitHubIcon() {
  return (
    <svg width="18" height="18" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 0C5.37 0 0 5.37 0 12c0 5.31 3.435 9.795 8.205 11.385.6.105.825-.255.825-.57 0-.285-.015-1.23-.015-2.235-3.015.555-3.795-.735-4.035-1.41-.135-.345-.72-1.41-1.23-1.695-.42-.225-1.02-.78-.015-.795.945-.015 1.62.87 1.845 1.23 1.08 1.815 2.805 1.305 3.495.99.105-.78.42-1.305.765-1.605-2.67-.3-5.46-1.335-5.46-5.925 0-1.305.465-2.385 1.23-3.225-.12-.3-.54-1.53.12-3.18 0 0 1.005-.315 3.3 1.23.96-.27 1.98-.405 3-.405s2.04.135 3 .405c2.295-1.56 3.3-1.23 3.3-1.23.66 1.65.24 2.88.12 3.18.765.84 1.23 1.905 1.23 3.225 0 4.605-2.805 5.625-5.475 5.925.435.375.81 1.095.81 2.22 0 1.605-.015 2.895-.015 3.3 0 .315.225.69.825.57A12.02 12.02 0 0024 12c0-6.63-5.37-12-12-12z" />
    </svg>
  );
}

export function ArrowIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M7 17L17 7M9 7h8v8" />
    </svg>
  );
}

export function SiteHeader() {
  return (
    <header className="st-header">
      <div className="st-brand">
        <a href={MAIN_SITE} className="st-logo" aria-label="PartyLayer home">
          <img className="st-logo-light" src="/partylayer-wordmark.svg" alt="" width={124} height={26} />
          <img className="st-logo-dark" src="/partylayer-wordmark-dark.svg" alt="" width={124} height={26} />
        </a>
        <Link href="/" className="st-product">Studio</Link>
      </div>
      <nav className="st-header-nav" aria-label="PartyLayer">
        <a href={DOCS_URL} className="st-header-link">Docs</a>
        <a href={KIT_PLAYGROUND_URL} className="st-header-link st-hide-narrow">Kit playground</a>
        <a href={GITHUB_URL} className="st-icon-button" aria-label="PartyLayer on GitHub">
          <GitHubIcon />
        </a>
        <ThemeToggle />
      </nav>
    </header>
  );
}

/** The scenario list, grouped. On narrow screens it folds into a disclosure. */
export function ScenarioNav({ current }: { current?: string }) {
  const currentTitle = SCENARIOS.find((s) => s.slug === current)?.nav;
  const list = (
    <>
      <Link href="/" className="st-nav-overview" aria-current={current ? undefined : 'page'}>
        Overview
      </Link>
      {GROUPS.map((group) => (
        <div key={group} className="st-nav-group">
          <p className="st-nav-heading">{group}</p>
          <ul>
            {SCENARIOS.filter((s) => s.group === group).map((s) => (
              <li key={s.slug}>
                <Link href={`/s/${s.slug}`} className="st-nav-link" aria-current={s.slug === current ? 'page' : undefined}>
                  {s.nav}
                </Link>
              </li>
            ))}
          </ul>
        </div>
      ))}
    </>
  );
  return (
    <nav className="st-nav" aria-label="Scenarios">
      <div className="st-nav-wide">{list}</div>
      <details className="st-nav-narrow">
        <summary>
          <span className="st-nav-heading">Scenario</span>
          <span className="st-nav-current">{currentTitle ?? 'Overview'}</span>
          <svg width="14" height="14" viewBox="0 0 12 12" fill="none" aria-hidden="true">
            <path d="M3 4.5L6 7.5L9 4.5" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        </summary>
        <div className="st-nav-sheet">{list}</div>
      </details>
    </nav>
  );
}

export function SiteFooter() {
  return (
    <footer className="st-footer">
      <p>
        PartyLayer Studio runs the published PartyLayer packages against a mock CIP-0103 wallet. Open source under the MIT license.
      </p>
      <nav aria-label="More from PartyLayer" className="st-footer-links">
        <a href={MAIN_SITE}>partylayer.xyz</a>
        <a href={DOCS_URL}>Docs</a>
        <a href={KIT_PLAYGROUND_URL}>Kit playground</a>
        <a href={GITHUB_URL}>GitHub</a>
        <a href="/llms.txt">llms.txt</a>
      </nav>
    </footer>
  );
}
