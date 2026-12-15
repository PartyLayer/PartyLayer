'use client';

/**
 * /kit-demo, the PartyLayerKit playground: a studio on the brand band. The
 * band carries the live kit twice, a desktop browser frame whose header holds
 * the real ConnectButton with the picker open over the page, and a phone with
 * the picker as its bottom sheet. A sticky options rail beside the band sets
 * both at once; the code for the current options sits under the frames. Every
 * option is kept in the URL.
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
  ResetButton, SampleAvatars, SessionPanel, ShareButton, StagedAccount, StagedPicker, TransferTest,
  WalletCatalog, WalletStats, ACCOUNT_STATUSES, buildCode, usePlayground, playgroundStyles as s,
} from './playground';
import b from './bench.module.css';

// Devnet showcases opt into beta so newly integrated wallets are usable before
// stable promotion. The shared set supplies their official factories.
const DEMO_ADDITIONAL_ADAPTERS = buildDemoAdapters();
const DEMO_WALLET_CONNECT = { projectId: wcProjectId(), metadata: WC_METADATA };

/** Neutral page content behind the open picker: the visitor's own app. */
function PagePlaceholder() {
  return (
    <div className={b.pageBody} aria-hidden="true">
      <span className={b.ph} style={{ width: '42%', height: 20 }} />
      <span className={b.ph} style={{ width: '70%' }} />
      <span className={b.ph} style={{ width: '58%' }} />
      <div className={b.phRow}>
        <span className={b.phCard} />
        <span className={b.phCard} />
        <span className={b.phCard} />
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
    <div className={`${s.root} ${b.page}`} data-theme={p.isDark ? 'dark' : 'light'} data-kit-demo="">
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
        <header className={`${b.wrap} ${b.top}`}>
          <a href="/" className={b.brand}>
            <img src={p.isDark ? '/partylayer-wordmark-dark.svg' : '/partylayer-wordmark.svg'} alt="PartyLayer"
              width={144} height={30} draggable={false} />
          </a>
          <nav aria-label="Playground" className={b.nav}>
            <a href="/docs">Docs</a>
            <a href="/docs/quick-start">Quick start</a>
            <a href="/wallets">Wallets</a>
            <a href="https://github.com/PartyLayer/PartyLayer" rel="noopener noreferrer">GitHub</a>
          </nav>
        </header>

        <main>
          <section className={`${b.wrap} ${b.intro}`} aria-labelledby="kd-title">
            <h1 id="kd-title" className={b.h1}>Canton wallet connection playground</h1>
            <div className={b.introSide}>
              <p className={b.lede}>Choose Devnet, Testnet or Mainnet, style the kit, copy the code.</p>
              <nav aria-label="Playground setup guides" className={b.guides}>
                <a href="/docs/quick-start">React and Next.js quick start</a>
                <a href="/wallets">Wallet networks and capabilities</a>
              </nav>
            </div>
          </section>

          <div className={b.bench}>
            <div className={b.band} aria-hidden="true" />

            <section className={b.stage} aria-label="Live preview">
              <figure className={b.desktop} aria-label="Live preview on a desktop">
                <div className={b.frameBox}>
                  <div className={b.chrome} aria-hidden="true">
                    <span className={b.url}>my-dapp.app</span>
                  </div>
                  <div className={b.viewport}>
                    <div className={b.appBar}>
                      <span className={b.appName}><span className={b.appGlyph} aria-hidden="true" />My dApp</span>
                      <span className={b.appLinks} aria-hidden="true"><i /><i /><i /></span>
                      <div className={b.liveButton}>
                        <LiveConnectButton p={p} network={network} />
                      </div>
                    </div>
                    <div className={b.stageArea}>
                      <PagePlaceholder />
                      <div className={b.scrim} aria-hidden="true" />
                      <StagedPicker layout={p.layout} className={b.picker} />
                    </div>
                  </div>
                </div>
                <figcaption className={b.caption}>
                  <span>Desktop</span><code>layout=&quot;{p.layout}&quot;</code>
                </figcaption>
              </figure>

              <figure className={b.phone} aria-label="Preview on a phone">
                <div className={b.phoneBox}>
                  <div className={b.bezel}>
                    <div className={b.screen}>
                      <div className={b.phoneBar} aria-hidden="true">
                        <span className={b.appName}><span className={b.appGlyph} />My dApp</span>
                      </div>
                      <div className={b.phoneArea}>
                        <PagePlaceholder />
                        <div className={b.scrim} aria-hidden="true" />
                        <StagedPicker layout="compact" frame="sheet" className={b.sheet} />
                      </div>
                    </div>
                  </div>
                </div>
                <figcaption className={b.caption}>
                  <span>Phone</span><code>sheet</code>
                </figcaption>
              </figure>
            </section>

            <aside className={b.rail} aria-labelledby="kd-options">
              <h2 id="kd-options" className={s.srOnly}>Kit options</h2>
              <div className={b.railNetwork}>
                <DemoNetworkSelector {...networkControl} dark={p.isDark} />
              </div>
              <div className={b.group}>
                <h3 className={b.groupTitle}>Theme</h3>
                <Field label="Mode" api="theme"><ModeControl p={p} /></Field>
                <Field label="Family" api="themes"><FamilyTiles p={p} /></Field>
                <Field label="Accent" api="accentPresets"><AccentSwatches p={p} /></Field>
                <Field label="Corners" api="borderRadius"><RadiusTiles p={p} /></Field>
                <Field label="Font" api="fontStack"><FontChips p={p} /></Field>
              </div>
              <div className={b.group}>
                <h3 className={b.groupTitle}>Picker</h3>
                <Field label="Layout" api="layout"><LayoutControl p={p} /></Field>
                <Field label="Footer" api="showAttribution"><AttributionControl p={p} /></Field>
                <Field label="Language" api="locale, direction"><LanguageControl p={p} /></Field>
              </div>
              <div className={b.group}>
                <h3 className={b.groupTitle}>Account</h3>
                <Field label="Connected button" api="accountStatus"><AccountStatusControl p={p} /></Field>
              </div>
              <div className={b.railFoot}>
                <ShareButton />
                <ResetButton p={p} />
              </div>
            </aside>

            <section className={b.export} aria-labelledby="kd-code">
              <div className={b.head}>
                <h2 id="kd-code" className={b.h2}>Your code</h2>
                <p className={b.headText}>Only the props you changed.</p>
              </div>
              <code className={b.install}>npm install @partylayer/react @tanstack/react-query</code>
              <CodePanel lines={code} />
            </section>
          </div>

          <section className={`${b.wrap} ${b.section}`} aria-labelledby="kd-account">
            <div className={b.head}>
              <h2 id="kd-account" className={b.h2}>Connected button</h2>
              <p className={b.headText}>After connecting, the button becomes the account.</p>
            </div>
            <div className={b.accounts}>
              <ul className={b.states}>
                {ACCOUNT_STATUSES.map((st) => (
                  <li key={st} className={b.state} data-active={p.accountStatus === st || undefined}>
                    <StagedAccount status={st} />
                    <code>accountStatus=&quot;{st}&quot;</code>
                  </li>
                ))}
              </ul>
              <div className={b.avatars}>
                <Field label="Avatars" api="PartyAvatar"><SampleAvatars /></Field>
              </div>
            </div>
          </section>

          <section className={`${b.wrap} ${b.section}`} aria-labelledby="kd-tools">
            <div className={b.head}>
              <h2 id="kd-tools" className={b.h2}>Session tools</h2>
              <p className={b.headText}>Connect your own wallet above, then sign or query.</p>
            </div>
            <div className={b.tools}>
              <SessionPanel className={b.session} />
              <ConnectedTools className={b.connected} />
              <TransferTest control={networkControl} className={b.transfer} />
            </div>
          </section>

          <section className={`${b.wrap} ${b.section}`} aria-labelledby="kd-wallets">
            <div className={b.head}>
              <h2 id="kd-wallets" className={b.h2}>Wallets on {networkControl.networkLabel}</h2>
              <p className={b.headText}>What the picker lists on this network.</p>
            </div>
            <WalletStats className={b.stats} />
            <WalletCatalog />
          </section>
        </main>

        <footer className={`${b.wrap} ${b.footer}`}>
          <span>PartyLayer SDK for the Canton Network</span>
          <span>CIP-0103 wallets are discovered automatically</span>
        </footer>
      </PartyLayerKit>
    </div>
  );
}
