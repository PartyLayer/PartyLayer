import type { Metadata } from 'next';
import Link from 'next/link';
import { getRegistrySnapshot, CAPABILITY_API } from '../../lib/wallet-directory';
import { socialMetadata } from '../../lib/og/card';
import { WALLETS_DIRECTORY } from '../../lib/wallet-seo';
import { getLandingWallets } from '../../lib/landing-registry';
import { NETWORK_ORDER, walletKinds, type WalletKind } from '../../lib/landing-wallets';
import { WalletDirectory, type DirectoryRow } from './directory';
import styles from './wallets.module.css';

/**
 * /wallets, the Canton wallet directory, generated from the registry.
 *
 * Nothing on this page enumerates wallets by hand. Every row comes from
 * getRegistrySnapshot(), which reads the registry the demo itself serves, so a
 * new registry entry produces a new row on the next build.
 */

const { title, description } = WALLETS_DIRECTORY;
const url = 'https://partylayer.xyz/wallets';

export const metadata: Metadata = {
  title,
  description,
  alternates: { canonical: url },
  ...socialMetadata({ title, description, url, image: '/og/wallets', alt: 'Canton wallets in the PartyLayer registry' }),
};

const KIND_LABELS: Record<WalletKind, string> = {
  extension: 'Extension',
  popup: 'Popup',
  mobile: 'Mobile',
  remote: 'Remote',
  script: 'Script',
};

const COLUMN_LABELS: Record<string, string> = {
  signTransaction: 'Sign tx',
  submitTransaction: 'Submit tx',
  transactionStatus: 'Tx status',
};

function formatDate(iso: string): string {
  // Fixed locale and UTC: this renders at build time, so a machine-dependent
  // format would make the output differ between builds.
  return new Date(iso).toLocaleDateString('en-GB', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    timeZone: 'UTC',
  });
}

export default function WalletsDirectoryPage() {
  const snapshot = getRegistrySnapshot();
  const byId = new Map(snapshot.wallets.map((w) => [w.id, w]));
  // The landing page's list carries the display order and how each wallet connects.
  const wallets = getLandingWallets().flatMap((entry) => {
    const wallet = byId.get(entry.id);
    return wallet ? [{ entry, wallet }] : [];
  });

  // A column only where wallets differ or at least one supports it.
  const capabilities = CAPABILITY_API.filter((cap) => wallets.some(({ wallet }) => wallet.capabilities[cap.key]));
  const rows: DirectoryRow[] = wallets.map(({ entry, wallet }) => ({
    id: wallet.id,
    name: wallet.name,
    icon: wallet.icon,
    beta: wallet.beta,
    href: wallet.documentedAt ?? `/wallets/${wallet.id}`,
    connects: walletKinds(entry).map((kind) => KIND_LABELS[kind]),
    native: wallet.cip0103Native,
    evidence: wallet.cip0103Evidence,
    networks: wallet.networks,
    capabilities: capabilities.filter((cap) => wallet.capabilities[cap.key]).map((cap) => cap.key),
  }));
  const nativeCount = rows.filter((row) => row.native).length;
  const betaCount = rows.filter((row) => row.beta).length;

  const questions = [
    {
      question: 'How many wallets support Canton through PartyLayer?',
      answer: `The directory lists ${rows.length} wallets and connection options, including WalletConnect. ${betaCount} of them are beta integrations, and ${nativeCount} declare native CIP-0103 support.`,
    },
    {
      question: 'How does a dApp reach each wallet?',
      answer: 'Through a browser extension, a popup hosted by the wallet, a mobile connection, a remote signer or relay, or a script the dApp loads. PartyLayer derives this from the registry entry, so the picker and this page agree.',
    },
    {
      question: 'Is this list verified?',
      answer: 'Each entry is checked against a JSON Schema on every build, and a gate asserts that wallets recorded as CIP-0103 native keep that flag. The registry is not cryptographically signed today. The columns describe what works through PartyLayer, not everything a wallet offers through its own SDK.',
    },
    {
      question: 'Where does the data come from?',
      answer: `This page is generated from the wallet registry in the PartyLayer repository on every deploy. ${snapshot.channels.map((c) => `The ${c.channel} channel is at sequence ${c.sequence}, published ${formatDate(c.publishedAt)}`).join('. ')}.`,
    },
  ];

  const itemListJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    name: 'Canton wallets in the PartyLayer registry',
    description,
    numberOfItems: rows.length,
    itemListOrder: 'https://schema.org/ItemListUnordered',
    // Each wallet's documented page, so the list never advertises a URL that
    // is canonicalised elsewhere.
    itemListElement: rows.map((row, i) => ({ '@type': 'ListItem', position: i + 1, name: row.name, url: `https://partylayer.xyz${row.href}` })),
  };
  // The same questions and answers the page shows.
  const faqJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: questions.map((q) => ({ '@type': 'Question', name: q.question, acceptedAnswer: { '@type': 'Answer', text: q.answer } })),
  };
  const breadcrumbJsonLd = {
    '@context': 'https://schema.org',
    '@type': 'BreadcrumbList',
    itemListElement: [
      { '@type': 'ListItem', position: 1, name: 'Home', item: 'https://partylayer.xyz/' },
      { '@type': 'ListItem', position: 2, name: 'Wallets' },
    ],
  };

  return (
    <div className={styles.container}>
      {[itemListJsonLd, faqJsonLd, breadcrumbJsonLd].map((data, i) => (
        <script key={i} type="application/ld+json" dangerouslySetInnerHTML={{ __html: JSON.stringify(data) }} />
      ))}

      <div className={styles.head}>
        <h1>Supported Canton wallets</h1>
        <p>
          {rows.length} wallets, one integration. Compare how each one connects, which networks it
          covers and what your dApp can ask it to do, then open a wallet for its setup.
        </p>
      </div>

      <WalletDirectory rows={rows} networks={[...NETWORK_ORDER]} capabilities={capabilities.map(({ key, label }) => ({ key, label: COLUMN_LABELS[key] ?? label }))} />
      <p className={styles.note}>
        Beta wallets are available and still being validated. A dash means PartyLayer has no path
        for that call today, not that the wallet lacks the feature.
      </p>

      <section className={styles.section}>
        <div>
          <h2>Connect all of them with one button</h2>
          <p>
            Install the kit once and render ConnectButton. Your network choice decides which wallets
            appear. Follow the <Link href="/docs/quick-start">React and Next.js quick start</Link>, or
            start from <Link href="/docs/rainbowkit-for-canton">Coming from RainbowKit</Link>.
          </p>
        </div>
        <pre className={styles.code} tabIndex={0}><code>{`npm install @partylayer/react @tanstack/react-query

import { PartyLayerKit, ConnectButton } from '@partylayer/react';

export default function App() {
  return (
    <PartyLayerKit network="mainnet" appName="My dApp">
      <ConnectButton />
    </PartyLayerKit>
  );
}`}</code></pre>
      </section>

      <section className={styles.section}>
        <div>
          <h2>The call behind each column</h2>
          <p>Check the column before you offer a wallet for a flow that depends on it.</p>
        </div>
        <dl className={styles.calls}>
          {capabilities.map((cap) => <div key={cap.key}><dt>{cap.label}</dt><dd>{cap.api}</dd></div>)}
        </dl>
      </section>

      <section className={styles.section}>
        <div>
          <h2>About this list</h2>
          <p>
            Building a wallet? See <Link href="/docs/generic-bridge">how a CIP-0103 wallet appears
            here</Link>, or get <Link href="/docs/integration-support">Integration help</Link>.
          </p>
        </div>
        <div className={styles.answers}>
          {questions.map((q, i) => (
            <details key={q.question} open={i === 0}>
              <summary>{q.question}</summary>
              <p>{q.answer}</p>
            </details>
          ))}
        </div>
      </section>
    </div>
  );
}
