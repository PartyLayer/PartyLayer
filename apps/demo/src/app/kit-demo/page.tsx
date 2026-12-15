'use client';

/**
 * /kit-demo, the PartyLayerKit playground: a studio. The live stage (the real
 * ConnectButton in an app bar, the open picker beside it as a preview) sits
 * next to a narrow options rail; the code for the current options updates
 * under the stage. Session tools and the wallet catalog follow.
 *
 * No mount gate: PartyLayerKit renders server-side in its disconnected state,
 * so the heading, intro and every control paint from the server at their
 * final size. Staged pictures arrive after hydration into fixed-size slots.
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
import a from './studio.module.css';

// Devnet showcases opt into beta so newly integrated wallets are usable before
// stable promotion. The shared set supplies their official factories.
const DEMO_ADDITIONAL_ADAPTERS = buildDemoAdapters();
const DEMO_WALLET_CONNECT = { projectId: wcProjectId(), metadata: WC_METADATA };

export default function KitDemoPage() {
  const networkControl = useDemoNetwork();
  const { network } = networkControl;
  const p = usePlayground();
  const code = buildCode(p, network);

  return (
    <div className={`${s.root} ${a.page}`} data-theme={p.isDark ? 'dark' : 'light'} data-kit-demo="">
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
        <header className={a.top}>
          <a href="/" className={a.brand}>
            <img src={p.isDark ? '/partylayer-wordmark-dark.svg' : '/partylayer-wordmark.svg'} alt="PartyLayer"
              width={144} height={30} draggable={false} />
          </a>
          <nav aria-label="Playground" className={a.nav}>
            <a href="/docs">Docs</a>
            <a href="/docs/quick-start">Quick start</a>
            <a href="/wallets">Wallets</a>
            <a href="https://github.com/PartyLayer/PartyLayer" rel="noopener noreferrer">GitHub</a>
          </nav>
        </header>

        <main className={a.main}>
          <section className={a.intro} aria-labelledby="kd-title">
            <div className={a.introHead}>
              <p className={a.eyebrow}>PartyLayerKit playground</p>
              <h1 id="kd-title" className={a.h1}>Canton wallet connection playground</h1>
            </div>
            <div className={a.introBody}>
              <p className={a.lede}>
                Theme the Connect Wallet button and picker, switch layout and language, and copy the code.
                Choose Devnet, Testnet or Mainnet to see the available wallets, including beta listings.
                Real connections require your own wallet account and approval.
              </p>
              <nav aria-label="Playground setup guides" className={a.guides}>
                <a href="/docs/quick-start">React and Next.js quick start</a>
                <a href="/wallets">Wallet networks and capabilities</a>
              </nav>
            </div>
          </section>

          <div className={a.bench}>
            <section className={a.stage} aria-label="Live preview">
              <div className={a.appBar}>
                <span className={a.appName}>
                  <span className={a.appGlyph} aria-hidden="true" />
                  My dApp
                </span>
                <code className={a.liveLabel}>{'<ConnectButton />'}</code>
                <div className={a.liveButton}>
                  <LiveConnectButton p={p} network={network} />
                </div>
              </div>
              <div className={a.canvas} data-layout={p.layout}>
                <StagedPicker layout={p.layout} className={a.picker} />
                <p className={a.canvasNote}>
                  Preview of the picker with these options. The button above opens the real one.
                </p>
              </div>
              <div className={a.states}>
                <span className={a.statesLabel}>Connected button</span>
                <ul className={a.stateList}>
                  {ACCOUNT_STATUSES.map((st) => (
                    <li key={st} className={a.state} data-active={p.accountStatus === st || undefined}>
                      <StagedAccount status={st} />
                      <code>{st}</code>
                    </li>
                  ))}
                </ul>
              </div>
            </section>

            <aside className={a.rail} aria-label="Kit options">
              <div className={a.railHead}>
                <h2 className={a.railTitle}>Options</h2>
                <ResetButton p={p} />
              </div>
              <div className={a.railGroup}>
                <DemoNetworkSelector {...networkControl} dark={p.isDark} />
              </div>
              <div className={a.railGroup}>
                <h3 className={a.groupTitle}>Theme</h3>
                <Field label="Mode" api="theme"><ModeControl p={p} /></Field>
                <Field label="Family" api="themes"><FamilyTiles p={p} /></Field>
                <Field label="Accent" api="accentPresets"><AccentSwatches p={p} /></Field>
                <Field label="Corners" api="borderRadius"><RadiusTiles p={p} /></Field>
                <Field label="Font" api="fontStack"><FontChips p={p} /></Field>
              </div>
              <div className={a.railGroup}>
                <h3 className={a.groupTitle}>Picker</h3>
                <Field label="Layout" api="layout"><LayoutControl p={p} /></Field>
                <Field label="Footer" api="showAttribution"><AttributionControl p={p} /></Field>
                <Field label="Language" api="locale, direction"><LanguageControl p={p} /></Field>
              </div>
              <div className={a.railGroup}>
                <h3 className={a.groupTitle}>Account</h3>
                <Field label="Connected button" api="accountStatus"><AccountStatusControl p={p} /></Field>
                <Field label="Avatars" api="PartyAvatar"><SampleAvatars /></Field>
              </div>
            </aside>

            <section className={a.export} aria-labelledby="kd-code">
              <div className={a.exportHead}>
                <h2 id="kd-code" className={a.h2}>Your configuration</h2>
                <p className={a.exportText}>Only what you changed from the defaults. It updates as you go.</p>
              </div>
              <CodePanel lines={code} />
            </section>
          </div>

          <section className={a.section} aria-labelledby="kd-tools">
            <div className={a.sectionHead}>
              <h2 id="kd-tools" className={a.h2}>Session tools</h2>
              <p className={a.sectionText}>
                Connect with the button on the stage, then sign a message or query the CIP-0103 provider.
              </p>
            </div>
            <div className={a.tools}>
              <SessionPanel className={a.session} />
              <ConnectedTools className={a.connected} />
              <TransferTest control={networkControl} className={a.transfer} />
            </div>
          </section>

          <section className={a.section} aria-labelledby="kd-wallets">
            <div className={a.sectionHead}>
              <h2 id="kd-wallets" className={a.h2}>Wallets on {networkControl.networkLabel}</h2>
              <p className={a.sectionText}>
                What the picker lists for this network: CIP-0103 wallets it discovers and registry entries.
              </p>
            </div>
            <WalletStats className={a.stats} />
            <WalletCatalog />
          </section>
        </main>

        <footer className={a.footer}>
          <span>PartyLayer SDK for the Canton Network</span>
          <span>CIP-0103 wallets are discovered automatically</span>
        </footer>
      </PartyLayerKit>
    </div>
  );
}
