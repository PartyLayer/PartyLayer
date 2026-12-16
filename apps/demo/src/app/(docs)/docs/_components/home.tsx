/**
 * The blocks of the docs home (/docs, content/docs/index.mdx). The page's own
 * text stays in the MDX; these frame it: the hero with search and a picture
 * of the connect UI, the start band, the stack and component indexes. The
 * indexes are navigation, marked as page chrome.
 */
import Link from 'next/link';
import type { ReactNode } from 'react';
import styles from '../docs.module.css';
import {
  ArrowRightIcon, BoxIcon, CheckIcon, CodeIcon, LayersIcon, TerminalIcon, WalletIcon,
} from './icons';
import { AccountPicture, ConnectButtonPicture, ModalPicture, WalletLogos } from './previews';
import { SearchTrigger } from './search';

const QUICK = [
  ['Quick start', '/docs/quick-start'],
  ['ConnectButton', '/docs/connect-button'],
  ['React hooks', '/docs/hooks'],
  ['Theming', '/docs/theming'],
  ['CIP-0103', '/docs/cip-0103'],
] as const;

export function HomeHero({ heading, children }: { heading: string; children: ReactNode }) {
  return (
    <section className={styles.hHero}>
      <div className={styles.hCopy}>
        <p className={styles.eyebrow} data-docs-chrome="">PartyLayer docs</p>
        <h1 className={styles.hTitle}>{heading}</h1>
        <div className={styles.hLead}>{children}</div>
        <div className={styles.hSearch} data-docs-chrome="">
          <SearchTrigger variant="hero" label="Search docs, components and hooks" />
          <ul className={styles.quick}>
            {QUICK.map(([t, u]) => <li key={u}><Link prefetch={false} href={u}>{t}</Link></li>)}
          </ul>
        </div>
      </div>
      <div className={styles.hStage} data-docs-chrome="" role="img" aria-label="The PartyLayer connect UI: the wallet picker, the Connect Wallet button and the connected account">
        <span className={styles.hSlab} />
        <span className={styles.hModal}><ModalPicture count={5} /></span>
        <span className={styles.hFloat}><ConnectButtonPicture /><AccountPicture /></span>
      </div>
    </section>
  );
}

/** Install and mount: the first two code windows side by side with their note. */
export function HomeStart({ children }: { children: ReactNode }) {
  return <section className={styles.hStart}>{children}</section>;
}

const STACKS = [
  ['React + Vite', '/docs/quick-start', TerminalIcon],
  ['Next.js', '/docs/quick-start#step-2', LayersIcon],
  ['Vue', '/docs/vue', BoxIcon],
  ['React Native', '/docs/react-native', WalletIcon],
  ['Vanilla JS', '/docs/vanilla-js', CodeIcon],
] as const;

export function StackGrid() {
  return (
    <section className={styles.hSec} data-docs-chrome="" aria-labelledby="home-stack">
      <div className={styles.hHead}>
        <h2 id="home-stack">Start with your stack</h2>
        <Link prefetch={false} href="/docs/installation">Installation<ArrowRightIcon /></Link>
      </div>
      <ul className={styles.stackGrid}>
        {STACKS.map(([t, u, Icon]) => (
          <li key={t}>
            <Link prefetch={false} href={u}><span className={styles.stackIcon}><Icon /></span><b>{t}</b><ArrowRightIcon /></Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

export function Features({ children }: { children: ReactNode }) {
  return <div className={styles.features}>{children}</div>;
}

export function Feature({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className={styles.feature}>
      <p className={styles.featureTitle}>{title}</p>
      <p className={styles.featureText}>{children}</p>
    </div>
  );
}

const METHODS = ['connect', 'disconnect', 'status', 'listAccounts', 'signMessage', 'prepareExecute'];

export function ComponentCards() {
  const cards: [string, string, string, ReactNode][] = [
    ['ConnectButton', '/docs/connect-button', 'Opens the wallet picker; connected, the account panel.', <span key="b" className={styles.miniStack}><ConnectButtonPicture /><AccountPicture /></span>],
    ['WalletModal', '/docs/wallet-modal', 'Compact or wide, and a bottom sheet on phones.', <span key="m" className={styles.miniModal}><ModalPicture count={3} /></span>],
    ['Theming', '/docs/theming', 'Light, dark and auto modes, six theme families, accent presets.', <span key="t" className={styles.miniTheme}><span className={styles.kitBtn}>Light</span><span className={`${styles.kitBtn} ${styles.kitBtnDark}`}>Dark</span></span>],
    ['React hooks', '/docs/hooks', 'useAccount and the optional data hooks.', <span key="h" className={styles.miniCode}><span>const</span> {'{ party, networkId }'} =<br />{'  '}<span>useAccount</span>();</span>],
    ['CIP-0103 provider', '/docs/cip-0103', 'The provider methods, events and errors.', <span key="c" className={styles.miniMethods}>{METHODS.map((m) => <span key={m}><CheckIcon />{m}</span>)}</span>],
    ['Wallets', '/docs/wallets', 'Networks, capabilities and setup for every registry wallet.', <WalletLogos key="w" />],
  ];
  return (
    <section className={styles.hSec} data-docs-chrome="" aria-labelledby="home-components">
      <div className={styles.hHead}>
        <h2 id="home-components">Components and APIs</h2>
        <Link prefetch={false} href="/docs/partylayer-kit">PartyLayerKit<ArrowRightIcon /></Link>
      </div>
      <ul className={styles.ccards}>
        {cards.map(([title, href, text, picture]) => (
          <li key={title}>
            <Link prefetch={false} href={href} className={styles.cc}>
              <span className={styles.ccPicture} aria-hidden="true">{picture}</span>
              <span className={styles.ccTitle}>{title}</span>
              <span className={styles.ccText}>{text}</span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
