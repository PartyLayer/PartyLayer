'use client';

/**
 * /kit-demo, the PartyLayerKit playground: a device showcase. On the brand
 * band, a desktop browser frame holds a dApp whose header carries the live
 * ConnectButton, with the picker open over the page in the chosen layout;
 * beside it a phone shows the same picker as the sheet it becomes on a phone.
 * A console of every option sits on the band's edge, and the code for the
 * current options follows, then session tools and the wallet catalog.
 *
 * No mount gate: PartyLayerKit renders server-side in its disconnected state,
 * so the heading, frames and controls paint from the server at their final
 * size. Staged pictures arrive after hydration into fixed-size slots.
 */
import { PartyLayerKit } from '@partylayer/react';
import { buildDemoAdapters } from '../../lib/canton-demo-adapter';
import { WC_METADATA, wcProjectId } from '../../lib/walletconnect-demo';
import { CANONICAL_WALLET_ORDER } from '../../lib/wallet-order';
import { DEMO_WALLET_ICONS } from '../../lib/demo-registry';
import { DemoNetworkSelector, useDemoNetwork } from '../components/DemoNetworkSelector';
import {
  AccentSwatches, AccountStatusControl, AttributionControl, CodePanel, ConnectedTools, FamilyTiles,
  Field, FontChips, LanguageControl, LayoutControl, LiveConnectButton, ModeControl, RadiusTiles,
  ResetButton, SampleAvatars, SessionPanel, StagedAccount, StagedPicker, TransferTest, WalletCatalog,
  WalletStats, ACCOUNT_STATUSES, buildCode, usePlayground, playgroundStyles as s,
} from './playground';
import d from './devices.module.css';

// Devnet showcases opt into beta so newly integrated wallets are usable before
// stable promotion. The shared set supplies their official factories.
const DEMO_ADDITIONAL_ADAPTERS = buildDemoAdapters();
const DEMO_WALLET_CONNECT = { projectId: wcProjectId(), metadata: WC_METADATA };

/** Neutral page content behind the open picker: the visitor's own app. */
function PagePlaceholder() {
  return (
    <div className={d.pageBody} aria-hidden="true">
      <span className={d.ph} style={{ width: '46%', height: 22 }} />
      <span className={d.ph} style={{ width: '72%' }} />
      <span className={d.ph} style={{ width: '64%' }} />
      <div className={d.phRow}>
        <span className={d.phCard} />
        <span className={d.phCard} />
        <span className={d.phCard} />
      </div>
    </div>
  );
}

export default function KitDemoPage() {
  const networkControl = useDemoNetwork();
  const { network } = networkControl;
  const p = usePlayground();
  const code = buildCode(p, network);

  return (
    <div className={`${s.root} ${d.page}`} data-theme={p.isDark ? 'dark' : 'light'} data-kit-demo="">
      <PartyLayerKit
        locale={p.locale}
        direction={p.direction}
        network={network}
        channel="beta"
        appName="PartyLayer Kit Demo"
        appIcon="/favicon-new.svg"
        theme={p.kitTheme}
        layout={p.layout}
        showAttribution={p.showAttribution}
        walletOrder={CANONICAL_WALLET_ORDER}
        walletIcons={DEMO_WALLET_ICONS}
        additionalAdapters={DEMO_ADDITIONAL_ADAPTERS}
        walletConnect={DEMO_WALLET_CONNECT}
        registryUrl="/registry"
      >
        <header className={d.top}>
          <a href="/" className={d.brand}>
            <img src={p.isDark ? '/partylayer-wordmark-dark.svg' : '/partylayer-wordmark.svg'} alt="PartyLayer"
              width={144} height={30} draggable={false} />
          </a>
          <nav aria-label="Playground" className={d.nav}>
            <a href="/docs">Docs</a>
            <a href="/docs/quick-start">Quick start</a>
            <a href="/wallets">Wallets</a>
            <a href="https://github.com/PartyLayer/PartyLayer" rel="noopener noreferrer">GitHub</a>
          </nav>
        </header>

        <main>
          <section className={d.hero} aria-labelledby="kd-title">
            <div>
              <p className={d.eyebrow}>PartyLayerKit playground</p>
              <h1 id="kd-title" className={d.h1}>Canton wallet connection playground</h1>
            </div>
            <div className={d.heroSide}>
              <p className={d.lede}>
                See the Connect Wallet button and picker on a desktop and a phone, set every option below, and copy
                the code. Choose Devnet, Testnet or Mainnet to see the available wallets, including beta listings.
                Real connections require your own wallet account and approval.
              </p>
              <nav aria-label="Playground setup guides" className={d.guides}>
                <a href="/docs/quick-start">React and Next.js quick start</a>
                <a href="/wallets">Wallet networks and capabilities</a>
              </nav>
            </div>
          </section>

          <div className={d.band}>
            <div className={d.frames}>
              <figure className={d.desktop} aria-label="Live preview on a desktop">
                <div className={d.frameBox}>
                <div className={d.chrome} aria-hidden="true">
                  <span className={d.url}>my-dapp.app</span>
                </div>
                <div className={d.viewport}>
                  <div className={d.appBar}>
                    <span className={d.appName}><span className={d.appGlyph} aria-hidden="true" />My dApp</span>
                    <span className={d.appLinks} aria-hidden="true"><i /><i /><i /></span>
                    <div className={d.liveButton}>
                      <LiveConnectButton p={p} network={network} />
                    </div>
                  </div>
                  <div className={d.stageArea}>
                    <PagePlaceholder />
                    <div className={d.scrim} aria-hidden="true" />
                    <StagedPicker layout={p.layout} className={d.picker} />
                  </div>
                </div>
                </div>
                <figcaption className={d.caption}>
                  <span>Desktop</span><code>layout=&quot;{p.layout}&quot;</code>
                </figcaption>
              </figure>

              <figure className={d.phone} aria-label="Preview on a phone">
                <div className={d.phoneBox}>
                <div className={d.bezel}>
                  <div className={d.screen}>
                    <div className={d.phoneBar} aria-hidden="true">
                      <span className={d.appName}><span className={d.appGlyph} />My dApp</span>
                    </div>
                    <div className={d.phoneArea}>
                      <PagePlaceholder />
                      <div className={d.scrim} aria-hidden="true" />
                      <StagedPicker layout="compact" frame="sheet" className={d.sheet} />
                    </div>
                  </div>
                </div>
                </div>
                <figcaption className={d.caption}>
                  <span>Phone</span><code>sheet</code>
                </figcaption>
              </figure>
            </div>
          </div>

          <section className={d.console} aria-label="Kit options">
            <div className={d.col}>
              <h2 className={d.colTitle}>Setup</h2>
              <DemoNetworkSelector {...networkControl} dark={p.isDark} />
              <Field label="Mode" api="theme"><ModeControl p={p} /></Field>
              <ResetButton p={p} />
            </div>
            <div className={d.col}>
              <h2 className={d.colTitle}>Theme</h2>
              <Field label="Family" api="themes"><FamilyTiles p={p} /></Field>
              <Field label="Accent" api="accentPresets"><AccentSwatches p={p} /></Field>
            </div>
            <div className={d.col}>
              <h2 className={d.colTitle}>Details</h2>
              <Field label="Corners" api="borderRadius"><RadiusTiles p={p} /></Field>
              <Field label="Font" api="fontStack"><FontChips p={p} /></Field>
              <Field label="Footer" api="showAttribution"><AttributionControl p={p} /></Field>
            </div>
            <div className={d.col}>
              <h2 className={d.colTitle}>Picker</h2>
              <Field label="Layout" api="layout"><LayoutControl p={p} /></Field>
              <Field label="Language" api="locale, direction"><LanguageControl p={p} /></Field>
            </div>
          </section>

          <section className={d.accountBand} aria-labelledby="kd-account">
            <div className={d.accountText}>
              <h2 id="kd-account" className={d.h2}>The connected button</h2>
              <p className={d.text}>
                After connecting, the button becomes the account. Pick what it shows; each avatar is drawn from its
                party id.
              </p>
              <Field label="Connected button" api="accountStatus"><AccountStatusControl p={p} /></Field>
              <Field label="Avatars" api="PartyAvatar"><SampleAvatars /></Field>
            </div>
            <ul className={d.accounts}>
              {ACCOUNT_STATUSES.map((st) => (
                <li key={st} className={d.account} data-active={p.accountStatus === st || undefined}>
                  <StagedAccount status={st} />
                  <code>{st}</code>
                </li>
              ))}
            </ul>
          </section>

          <section className={d.codeSection} aria-labelledby="kd-code">
            <div className={d.codeText}>
              <h2 id="kd-code" className={d.h2}>Ship this configuration</h2>
              <p className={d.text}>
                Only what you changed from the defaults. Install the kit, then paste this inside your React tree.
              </p>
              <code className={d.install}>npm install @partylayer/react @tanstack/react-query</code>
              <a className={d.more} href="/docs/quick-start">Read the quick start</a>
            </div>
            <CodePanel lines={code} />
          </section>

          <section className={d.section} aria-labelledby="kd-tools">
            <div className={d.sectionHead}>
              <h2 id="kd-tools" className={d.h2}>Session tools</h2>
              <p className={d.text}>
                Connect with the button in the desktop frame, then sign a message or query the CIP-0103 provider.
              </p>
            </div>
            <div className={d.tools}>
              <SessionPanel className={d.session} />
              <ConnectedTools className={d.connected} />
              <TransferTest control={networkControl} className={d.transfer} />
            </div>
          </section>

          <section className={d.section} aria-labelledby="kd-wallets">
            <div className={d.sectionHead}>
              <h2 id="kd-wallets" className={d.h2}>Wallets on {networkControl.networkLabel}</h2>
              <p className={d.text}>
                What the picker lists for this network: CIP-0103 wallets it discovers and registry entries.
              </p>
            </div>
            <WalletStats className={d.stats} />
            <WalletCatalog />
          </section>
        </main>

        <footer className={d.footer}>
          <span>PartyLayer SDK for the Canton Network</span>
          <span>CIP-0103 wallets are discovered automatically</span>
        </footer>
      </PartyLayerKit>
    </div>
  );
}
