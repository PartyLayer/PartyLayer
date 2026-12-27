import type { Metadata } from 'next';
import Link from 'next/link';
import { notFound } from 'next/navigation';
import {
  getAllWalletIds,
  getRegistrySnapshot,
  getWallet,
  CAPABILITY_API,
} from '../../../lib/wallet-directory';
import { baseName, walletSeo } from '../../../lib/wallet-seo';
import { socialMetadata } from '../../../lib/og/card';
import styles from '../wallets.module.css';

/**
 * /wallets/<id>, one integration page per registry wallet, from one template.
 *
 * generateStaticParams reads the registry, so adding a wallet to the registry
 * produces its page on the next build with no file written here. Whether that
 * page is indexable is decided by the content gate in lib/wallet-notes.ts: a
 * wallet with hand-written notes is indexed and listed in the sitemap, a wallet
 * without them renders for anyone who follows a link but is marked noindex,
 * because a page whose only content is its own registry row says nothing the
 * directory table does not already say.
 */

export function generateStaticParams(): { id: string }[] {
  return getAllWalletIds().map((id) => ({ id }));
}

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }): Promise<Metadata> {
  const { id } = await params;
  const w = getWallet(id);
  if (!w) return {};

  const url = `https://partylayer.xyz/wallets/${w.id}`;
  const { title, description } = walletSeo(w);
  const social = socialMetadata({ title, description, url, image: `/og/wallets/${w.id}`, alt: `${title} | PartyLayer` });

  if (w.documentedAt) {
    // Already documented elsewhere. Point the canonical at that page so the two
    // URLs never compete, and keep this one out of the index.
    return {
      title: { absolute: `${title} · PartyLayer` },
      description,
      alternates: { canonical: `https://partylayer.xyz${w.documentedAt}` },
      robots: { index: false, follow: true },
      ...social,
    };
  }

  if (!w.indexable) {
    return {
      title: { absolute: `${title} · PartyLayer` },
      description,
      alternates: { canonical: url },
      // No integration notes written yet, so nothing here earns a place in the
      // index. See lib/wallet-notes.ts.
      robots: { index: false, follow: true },
      ...social,
    };
  }

  return {
    title: { absolute: `${title} · PartyLayer` },
    description,
    alternates: { canonical: url },
    ...social,
  };
}

const t = {
  fg: 'var(--lp-fg)',
  border: 'var(--lp-line)',
  muted: 'var(--lp-muted)',
  slate500: 'var(--lp-fg-3)',
  slate600: 'var(--lp-fg-2)',
  slate700: 'var(--lp-fg-2)',
  warnBg: 'var(--lp-brand-50)',
  warnBorder: 'var(--lp-brand-line)',
  codeBg: '#0d1016',
  codeFg: '#e6edf3',
  mono: 'var(--lp-mono)',
};

function CodeBlock({ children }: { children: string }) {
  return (
    <pre
      tabIndex={0}
      style={{
        background: t.codeBg,
        color: t.codeFg,
        padding: '14px 16px',
        overflowX: 'auto',
        fontFamily: t.mono,
        fontSize: 13,
        lineHeight: 1.6,
        margin: '0 0 20px',
      }}
    >
      <code>{children}</code>
    </pre>
  );
}

export default async function WalletIntegrationPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const w = getWallet(id);
  if (!w) notFound();

  const snapshot = getRegistrySnapshot();
  const siblings = snapshot.wallets.filter((x) => x.indexable && x.id !== w.id);
  const note = w.note;

  const articleJsonLd = note
    ? {
        '@context': 'https://schema.org',
        '@type': 'TechArticle',
        headline: `${baseName(w.name)} wallet integration for Canton dApps`,
        description: `Connect ${w.name} with PartyLayer's React wallet kit, included wallet runtimes and explicit network and capability requirements.`,
        url: `https://partylayer.xyz/wallets/${w.id}`,
        proficiencyLevel: 'Beginner',
        author: { '@type': 'Organization', name: 'PartyLayer', url: 'https://partylayer.xyz/' },
        publisher: { '@type': 'Organization', name: 'PartyLayer', url: 'https://partylayer.xyz/' },
        about: { '@type': 'SoftwareApplication', name: w.name, url: w.homepage || undefined },
      }
    : null;

  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://partylayer.xyz/' },
      { '@type': 'ListItem', position: 2, name: 'Canton wallets', item: 'https://partylayer.xyz/wallets' },
      { '@type': 'ListItem', position: 3, name: w.name },
    ],
  };

  return (
    <div className={styles.detail}>
      {articleJsonLd ? (
        <script
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: JSON.stringify(articleJsonLd) }}
        />
      ) : null}
      <script
        type="application/ld+json"
        dangerouslySetInnerHTML={{ __html: JSON.stringify(breadcrumbJsonLd) }}
      />

      <p style={{ fontSize: 13, color: t.slate500, margin: '0 0 12px' }}>
        <Link href="/wallets" style={{ color: t.slate600 }}>
          Canton wallets
        </Link>{' '}
        / {w.name}
      </p>

      {w.icon && <img src={w.icon} alt={`${w.name} logo`} width={64} height={64} style={{ borderRadius: 12, marginBottom: 16 }} />}
      <h1 style={{ fontSize: 34, lineHeight: 1.15, margin: '0 0 16px', letterSpacing: '-0.02em' }}>
        {note ? `${baseName(w.name)} wallet integration` : `${w.name} registry entry`}
      </h1>
      {w.beta && (
        <p style={{ fontSize: 15, color: t.slate600, margin: '0 0 16px' }}>
          Beta integration · {w.networks.join(', ')}
        </p>
      )}

      {note ? (
        <p style={{ fontSize: 18, color: t.slate600, maxWidth: '62ch', margin: '0 0 28px' }}>
          {note.summary}
        </p>
      ) : (
        <div
          style={{
            border: `1px solid ${t.warnBorder}`,
            background: t.warnBg,
            padding: '14px 16px',
            fontSize: 14,
            lineHeight: 1.6,
            color: t.slate700,
            margin: '0 0 28px',
          }}
        >
          {w.documentedAt ? (
            <p style={{ margin: 0 }}>
              The {w.name} integration guide lives at{' '}
              <Link href={w.documentedAt}>{w.documentedAt}</Link>. This page carries only the
              registry entry and defers to that one, so the two never compete for the same subject.
            </p>
          ) : (
            <p style={{ margin: 0 }}>
              This page summarizes the {w.name} registry entry. See the{' '}
              <Link href="/docs/generic-bridge">Generic bridge guide</Link> for wallet discovery and{' '}
              <Link href="/wallets">the directory</Link> for other wallet integrations.
            </p>
          )}
        </div>
      )}

      <nav aria-label="Try wallet by network" style={{ display: 'flex', flexWrap: 'wrap', gap: 16, margin: '0 0 24px' }}>
        {w.networks.map((network) => (
          <Link key={network} href={`/kit-demo?network=${encodeURIComponent(network)}`} style={{ color: t.slate700, fontWeight: 600 }}>
            Try on {network[0].toUpperCase() + network.slice(1)}
          </Link>
        ))}
      </nav>

      {/* Registry facts. Always shown, generated. */}
      <h2 style={{ fontSize: 22, margin: '0 0 12px' }}>What the registry declares</h2>
      <div tabIndex={0} style={{ overflowX: 'auto', border: `1px solid ${t.border}`, marginBottom: 28 }}>
        <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 14 }}>
          <tbody>
            {[
              ['Transport', w.transportLabel],
              ['Release channel', w.channel],
              ['Integration', w.integrationLabel],
              ...(w.sdkVersion ? [['SDK version', w.sdkVersion]] : []),
              ['Networks', w.networks.join(', ')],
              [
                'CIP-0103',
                w.cip0103Native === true
                  ? `Native${w.cip0103Since ? `, since ${w.cip0103Since}` : ''}`
                  : w.cip0103Native === false
                    ? 'Declared not native'
                    : 'Not declared',
              ],
            ].map(([k, v]) => (
              <tr key={k}>
                <th
                  style={{
                    textAlign: 'left',
                    padding: '9px 12px',
                    borderBottom: `1px solid ${t.border}`,
                    background: t.muted,
                    width: 180,
                    fontSize: 13,
                    color: t.slate600,
                    fontWeight: 600,
                  }}
                >
                  {k}
                </th>
                <td
                  style={{
                    padding: '9px 12px',
                    borderBottom: `1px solid ${t.border}`,
                    fontFamily: k === 'Networks' ? t.mono : undefined,
                    fontSize: k === 'Adapter package' || k === 'Networks' ? 13 : 14,
                  }}
                >
                  {v}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {w.cip0103Evidence ? (
        <p style={{ fontSize: 14, color: t.slate600, margin: '0 0 28px' }}>
          The CIP-0103 marker is recorded with its evidence:{' '}
          <a href={w.cip0103Evidence}>{w.cip0103Evidence}</a>. That link is the source; this page
          does not restate what it says.
        </p>
      ) : null}

      {note ? (
        <>
          <h2 style={{ fontSize: 22, margin: '0 0 12px' }}>Install</h2>
          <CodeBlock>{`npm install @partylayer/react @tanstack/react-query${note.separateInstall ? ` ${note.installPackage}` : ''}`}</CodeBlock>

          {note.separateInstall ? (
            <>
              <h2 style={{ fontSize: 22, margin: '0 0 12px' }}>Add it to the kit</h2>
              <p style={{ fontSize: 15, color: t.slate700, maxWidth: '62ch', margin: '0 0 16px' }}>
                {w.name} is not included in the kit. Install its package, then pass it to
                PartyLayerKit as shown.
              </p>
              <CodeBlock>{note.construct}</CodeBlock>
            </>
          ) : (
            <>
              <h2 style={{ fontSize: 22, margin: '0 0 12px' }}>Connect with the default catalog</h2>
              <p style={{ fontSize: 15, color: t.slate700, maxWidth: '62ch', margin: '0 0 16px' }}>
                Supported wallet SDKs are included. Choose a supported network and channel;
                no wallet-specific import or registration is required.
              </p>
              <CodeBlock>{`import { PartyLayerKit, ConnectButton } from '@partylayer/react';

export default function App() {
  return (
    <PartyLayerKit network="${w.networks[0]}" appName="My dApp"${w.channel === 'beta' ? ' channel="beta"' : ''}>
      <ConnectButton />
    </PartyLayerKit>
  );
}`}</CodeBlock>
            </>
          )}

          {note.construct && !note.separateInstall && (
            <details style={{ marginBottom: 24 }}>
              <summary>Advanced: custom provider construction</summary>
              <p>Only for applications replacing the default catalog.</p>
              <CodeBlock>{note.construct}</CodeBlock>
            </details>
          )}

          <h2 style={{ fontSize: 22, margin: '0 0 12px' }}>Connection flow</h2>
          <p style={{ fontSize: 15, color: t.slate700, maxWidth: '62ch', margin: '0 0 24px', lineHeight: 1.7 }}>
            {note.connectionFlow}
          </p>

          <h2 style={{ fontSize: 22, margin: '0 0 12px' }}>What the transport means for you</h2>
          <p style={{ fontSize: 15, color: t.slate700, maxWidth: '62ch', margin: '0 0 24px', lineHeight: 1.7 }}>
            {note.transportImplication}
          </p>

          <h2 style={{ fontSize: 22, margin: '0 0 12px' }}>What this adapter supports</h2>
          <div tabIndex={0} style={{ overflowX: 'auto', border: `1px solid ${t.border}`, marginBottom: 24 }}>
            <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 14 }}>
              <thead>
                <tr style={{ background: t.muted }}>
                  {['Capability', 'Call', 'Through this adapter'].map((h) => (
                    <th
                      key={h}
                      style={{ textAlign: 'left', padding: '9px 12px', borderBottom: `1px solid ${t.border}`, fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.05em', color: t.slate500 }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {CAPABILITY_API.map((cap) => (
                  <tr key={cap.key}>
                    <td style={{ padding: '9px 12px', borderBottom: `1px solid ${t.border}` }}>{cap.label}</td>
                    <td style={{ padding: '9px 12px', borderBottom: `1px solid ${t.border}`, fontFamily: t.mono, fontSize: 13, color: t.slate600 }}>
                      {cap.api}
                    </td>
                    <td style={{ padding: '9px 12px', borderBottom: `1px solid ${t.border}` }}>
                      {w.capabilities[cap.key] ? 'Yes' : <span style={{ color: t.slate500 }}>Not available</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {note.notAvailable.length > 0 ? (
            <>
              <h2 style={{ fontSize: 22, margin: '0 0 12px' }}>Not available, and why</h2>
              <dl style={{ margin: '0 0 28px', fontSize: 15, color: t.slate700, lineHeight: 1.7 }}>
                {note.notAvailable.map((na) => (
                  <div key={na.what} style={{ marginBottom: 12 }}>
                    <dt style={{ fontWeight: 600, fontFamily: t.mono, fontSize: 14 }}>{na.what}</dt>
                    <dd style={{ margin: '2px 0 0', maxWidth: '62ch' }}>{na.why}</dd>
                  </div>
                ))}
              </dl>
            </>
          ) : null}

          {note.gotchas.length > 0 ? (
            <>
              <h2 style={{ fontSize: 22, margin: '0 0 12px' }}>Things that will catch you out</h2>
              {note.gotchas.map((g) => (
                <div
                  key={g.title}
                  style={{
                    border: `1px solid ${t.warnBorder}`,
                    background: t.warnBg,
                    padding: '13px 16px',
                    marginBottom: 12,
                    fontSize: 15,
                    lineHeight: 1.7,
                    color: t.slate700,
                    maxWidth: '72ch',
                  }}
                >
                  <strong style={{ display: 'block', marginBottom: 4 }}>{g.title}</strong>
                  {g.body}
                </div>
              ))}
              <div style={{ marginBottom: 28 }} />
            </>
          ) : null}
        </>
      ) : null}

      {note && note.troubleshooting.length > 0 ? (
        <>
          <h2 style={{ fontSize: 22, margin: '0 0 12px' }}>Troubleshooting</h2>
          <p style={{ fontSize: 15, color: t.slate700, maxWidth: '62ch', margin: '0 0 16px' }}>
            These examples cover the adapter in the advanced setup above,{' '}
            <code style={{ fontFamily: t.mono, fontSize: 13 }}>{w.adapterPackage}</code>.
          </p>
          <div tabIndex={0} style={{ overflowX: 'auto', border: `1px solid ${t.border}`, marginBottom: 28 }}>
            <table style={{ borderCollapse: 'collapse', width: '100%', fontSize: 14, minWidth: 680 }}>
              <thead>
                <tr style={{ background: t.muted }}>
                  {['Symptom', 'Cause', 'What to do'].map((h) => (
                    <th
                      key={h}
                      style={{ textAlign: 'left', padding: '9px 12px', borderBottom: `1px solid ${t.border}`, fontSize: 12, textTransform: 'uppercase', letterSpacing: '0.05em', color: t.slate500, whiteSpace: 'nowrap' }}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {note.troubleshooting.map((tr) => (
                  <tr key={tr.symptom}>
                    <td style={{ padding: '10px 12px', borderBottom: `1px solid ${t.border}`, verticalAlign: 'top', fontFamily: t.mono, fontSize: 12.5, width: '32%' }}>
                      {tr.symptom}
                    </td>
                    <td style={{ padding: '10px 12px', borderBottom: `1px solid ${t.border}`, verticalAlign: 'top', color: t.slate700 }}>
                      {tr.cause}
                    </td>
                    <td style={{ padding: '10px 12px', borderBottom: `1px solid ${t.border}`, verticalAlign: 'top', color: t.slate700 }}>
                      {tr.fix}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : null}

      <h2 style={{ fontSize: 22, margin: '0 0 12px' }}>Related</h2>
      <ul style={{ fontSize: 15, color: t.slate700, lineHeight: 1.8, paddingLeft: 20, margin: '0 0 24px' }}>
        <li>
          <Link href="/docs/quick-start">Quick Start</Link> builds a working app around this adapter.
        </li>
        <li>
          <Link href="/docs/wallets">Wallets and adapters</Link> covers registration, discovery and
          custom adapters.
        </li>
        <li>
          <Link href="/docs/cip-0103">CIP-0103 provider</Link> is the standard behind the transports
          above.
        </li>
        {w.homepage ? (
          <li>
            <a href={w.homepage}>{w.name} homepage</a> for anything about the wallet itself. This
            page describes the PartyLayer adapter, not the wallet&apos;s own SDK.
          </li>
        ) : null}
      </ul>

      {siblings.length > 0 ? (
        <>
          <h2 style={{ fontSize: 22, margin: '0 0 12px' }}>Other wallets</h2>
          <p style={{ fontSize: 15, margin: 0, lineHeight: 1.9 }}>
            {siblings.map((s, i) => (
              <span key={s.id}>
                <Link href={`/wallets/${s.id}`}>{s.name}</Link>
                {i < siblings.length - 1 ? ' · ' : ''}
              </span>
            ))}
          </p>
        </>
      ) : null}
    </div>
  );
}
