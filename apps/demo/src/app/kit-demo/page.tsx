'use client';

/**
 * /kit-demo, the PartyLayerKit playground: a walkthrough. A sticky stage on
 * the brand band holds the live ConnectButton in an app bar and a scene that
 * follows the chapter being read: the picker, the connected states, the code.
 * Numbered chapters beside it explain each option and hold its controls.
 * Session tools and the wallet catalog close the walkthrough.
 *
 * No mount gate: PartyLayerKit renders server-side in its disconnected state,
 * so the heading, chapters and controls paint from the server at their final
 * size. Staged pictures arrive after hydration into fixed-size slots, and the
 * stage's scenes share one fixed-size box.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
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
  WalletStats, ACCOUNT_STATUSES, buildCode, usePlayground, playgroundStyles as s, type Playground,
} from './playground';
import e from './walkthrough.module.css';

// Devnet showcases opt into beta so newly integrated wallets are usable before
// stable promotion. The shared set supplies their official factories.
const DEMO_ADDITIONAL_ADAPTERS = buildDemoAdapters();
const DEMO_WALLET_CONNECT = { projectId: wcProjectId(), metadata: WC_METADATA };

type Scene = 'picker' | 'account' | 'code';

/** The chapter crossing the middle of the viewport picks the stage's scene. */
function useScene(): [Scene, (el: HTMLElement | null) => void] {
  const [scene, setScene] = useState<Scene>('picker');
  const els = useRef(new Set<HTMLElement>());
  const io = useRef<IntersectionObserver | null>(null);
  useEffect(() => {
    io.current = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (entry.isIntersecting) setScene((entry.target as HTMLElement).dataset.scene as Scene);
      }
    }, { rootMargin: '-45% 0px -45% 0px' });
    els.current.forEach((el) => io.current?.observe(el));
    return () => io.current?.disconnect();
  }, []);
  const register = (el: HTMLElement | null) => {
    if (!el || els.current.has(el)) return;
    els.current.add(el);
    io.current?.observe(el);
  };
  return [scene, register];
}

function Chapter({ n, title, scene, register, children, lede }: {
  n: string; title: string; scene: Scene; lede: ReactNode;
  register: (el: HTMLElement | null) => void; children: ReactNode;
}) {
  const id = `kd-ch-${n}`;
  return (
    <section ref={register} data-scene={scene} className={e.chapter} aria-labelledby={id}>
      <span className={e.num} aria-hidden="true">{n}</span>
      <h2 id={id} className={e.h2}>{title}</h2>
      <p className={e.chapterLede}>{lede}</p>
      <div className={e.controls}>{children}</div>
    </section>
  );
}

function AccountScene({ p }: { p: Playground }) {
  return (
    <ul className={e.accounts}>
      {ACCOUNT_STATUSES.map((st) => (
        <li key={st} className={e.accountRow} data-active={p.accountStatus === st || undefined}>
          <StagedAccount status={st} />
          <code>accountStatus=&quot;{st}&quot;</code>
        </li>
      ))}
    </ul>
  );
}

export default function KitDemoPage() {
  const networkControl = useDemoNetwork();
  const { network } = networkControl;
  const p = usePlayground();
  const code = buildCode(p, network);
  const [scene, register] = useScene();

  return (
    <div className={`${s.root} ${e.page}`} data-theme={p.isDark ? 'dark' : 'light'} data-kit-demo="">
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
        <header className={e.top}>
          <a href="/" className={e.brand}>
            <img src={p.isDark ? '/partylayer-wordmark-dark.svg' : '/partylayer-wordmark.svg'} alt="PartyLayer"
              width={144} height={30} draggable={false} />
          </a>
          <nav aria-label="Playground" className={e.nav}>
            <a href="/docs">Docs</a>
            <a href="/docs/quick-start">Quick start</a>
            <a href="/wallets">Wallets</a>
            <a href="https://github.com/PartyLayer/PartyLayer" rel="noopener noreferrer">GitHub</a>
          </nav>
        </header>

        <main>
          <section className={e.hero} aria-labelledby="kd-title">
            <p className={e.eyebrow}>PartyLayerKit playground</p>
            <h1 id="kd-title" className={e.h1}>Canton wallet connection playground</h1>
            <p className={e.lede}>
              Walk through the Connect Wallet button and picker one option at a time, and copy the code at the end.
              Choose Devnet, Testnet or Mainnet to see the available wallets, including beta listings.
              Real connections require your own wallet account and approval.
            </p>
            <nav aria-label="Playground setup guides" className={e.guides}>
              <a href="/docs/quick-start">React and Next.js quick start</a>
              <a href="/wallets">Wallet networks and capabilities</a>
            </nav>
          </section>

          <div className={e.walk}>
            <div className={e.stageCol}>
              <section className={e.stage} aria-label="Live preview" data-scene={scene}>
                <div className={e.appBar}>
                  <span className={e.appName}><span className={e.appGlyph} aria-hidden="true" />My dApp</span>
                  <div className={e.liveButton}>
                    <LiveConnectButton p={p} network={network} />
                  </div>
                </div>
                <div className={e.scenes}>
                  <div className={e.scene} data-on={scene === 'picker' || undefined} data-layout={p.layout}>
                    <StagedPicker layout={p.layout} className={e.picker} />
                  </div>
                  <div className={e.scene} data-on={scene === 'account' || undefined} aria-hidden={scene !== 'account'}>
                    <AccountScene p={p} />
                  </div>
                  {scene === 'code' && (
                    <div className={e.scene} data-on>
                      <CodePanel lines={code} className={e.stageCode} />
                    </div>
                  )}
                </div>
                <p className={e.caption}>
                  {scene === 'picker' && 'The picker with your options. The button above opens the real one.'}
                  {scene === 'account' && 'The connected button in each accountStatus. Connect above to see yours.'}
                  {scene === 'code' && 'Only what you changed from the defaults. It updates as you go.'}
                </p>
              </section>
            </div>

            <div className={e.chapters}>
              <Chapter n="01" title="Choose a network" scene="picker" register={register}
                lede="The picker lists the wallets available on the Canton network your app uses. Switching reloads the page, as some wallet SDKs bind to one network per page.">
                <DemoNetworkSelector {...networkControl} dark={p.isDark} />
                <TransferTest control={networkControl} className={e.transfer} />
              </Chapter>

              <Chapter n="02" title="Make it yours" scene="picker" register={register}
                lede="Start from a theme family, then compose an accent, corner radius and font on top. Light, dark, or following the system.">
                <Field label="Mode" api="theme"><ModeControl p={p} /></Field>
                <Field label="Family" api="themes"><FamilyTiles p={p} /></Field>
                <Field label="Accent" api="accentPresets"><AccentSwatches p={p} /></Field>
                <Field label="Corners" api="borderRadius"><RadiusTiles p={p} /></Field>
                <Field label="Font" api="fontStack"><FontChips p={p} /></Field>
              </Chapter>

              <Chapter n="03" title="Shape the picker" scene="picker" register={register}
                lede="One column, or a list with a short wallet explainer beside it. Choose the footer line and the language; right-to-left follows the language.">
                <Field label="Layout" api="layout"><LayoutControl p={p} /></Field>
                <Field label="Footer" api="showAttribution"><AttributionControl p={p} /></Field>
                <Field label="Language" api="locale, direction"><LanguageControl p={p} /></Field>
              </Chapter>

              <Chapter n="04" title="After connecting" scene="account" register={register}
                lede="Once a wallet connects, the button becomes the account. Show the avatar and party id, the avatar alone, or the id alone. Each avatar is drawn from its party id.">
                <Field label="Connected button" api="accountStatus"><AccountStatusControl p={p} /></Field>
                <div className={e.inlineScene}><AccountScene p={p} /></div>
                <Field label="Avatars" api="PartyAvatar"><SampleAvatars /></Field>
              </Chapter>

              <Chapter n="05" title="Copy the code" scene="code" register={register}
                lede="The configuration for everything you chose, ready for your app.">
                <div className={e.inlineScene}><CodePanel lines={code} /></div>
                <div className={e.ship}>
                  <a className={e.shipLink} href="/docs/quick-start">Read the quick start</a>
                  <ResetButton p={p} />
                </div>
              </Chapter>
            </div>
          </div>

          <section className={e.section} aria-labelledby="kd-tools">
            <div className={e.sectionHead}>
              <span className={e.num} aria-hidden="true">06</span>
              <h2 id="kd-tools" className={e.h2}>Try a real session</h2>
              <p className={e.chapterLede}>
                Connect with the button on the stage, then sign a message or query the CIP-0103 provider.
              </p>
            </div>
            <div className={e.tools}>
              <SessionPanel className={e.session} />
              <ConnectedTools className={e.connected} />
            </div>
          </section>

          <section className={e.section} aria-labelledby="kd-wallets">
            <div className={e.sectionHead}>
              <span className={e.num} aria-hidden="true">07</span>
              <h2 id="kd-wallets" className={e.h2}>Wallets on {networkControl.networkLabel}</h2>
              <p className={e.chapterLede}>
                What the picker lists for this network: CIP-0103 wallets it discovers and registry entries.
              </p>
            </div>
            <WalletStats className={e.stats} />
            <WalletCatalog />
          </section>
        </main>

        <footer className={e.footer}>
          <span>PartyLayer SDK for the Canton Network</span>
          <span>CIP-0103 wallets are discovered automatically</span>
        </footer>
      </PartyLayerKit>
    </div>
  );
}
