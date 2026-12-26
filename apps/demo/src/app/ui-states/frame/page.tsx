'use client';

/**
 * One state of the connect UI in its own viewport, for the /ui-states gallery's
 * iframes (so the modal's fixed overlay, the sheet breakpoint and the menu's
 * focus handling each live in their own window). `?s=<state id>` picks the
 * state; the look comes from the same query as the gallery.
 */
import { useEffect, useState } from 'react';
import { ConnectButton, WalletModal } from '@partylayer/react';
import { ALL_STATES, type UiState } from '../states';
import { fixtureHoldings, layoutProp, lookFromQuery, MockEnv, pageColors, runSteps, useMounted, type Look } from '../env';
import { LAST_WALLET_KEY_FOR_DEMO } from '../shared';

/** The app's icon in the brand-header state: a neutral shape, no real brand. */
const APP_ICON = `data:image/svg+xml,${encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 64"><defs><linearGradient id="g" x1="0" y1="0" x2="1" y2="1"><stop stop-color="#0EA5E9"/><stop offset="1" stop-color="#6366F1"/></linearGradient></defs><rect width="64" height="64" fill="url(#g)"/><path d="M18 40l10-16 8 11 5-6 7 11z" fill="#fff" fill-opacity=".9"/></svg>')}`;

const WC_MESSAGE = 'WalletConnect is off: no project id is configured. Create a free project id at https://dashboard.reown.com, add your site\'s domain to its allowed domains, and pass walletConnect: walletConnect({ projectId }) with walletConnect from @partylayer/adapter-walletconnect.';

function AppChrome({ look, children, start }: { look: Look; children?: React.ReactNode; start?: boolean }) {
  const c = pageColors(look);
  return (
    <div dir={look.rtl ? 'rtl' : 'ltr'} style={{ minHeight: '100vh', background: c.bg, color: c.text, fontFamily: 'system-ui, sans-serif' }}>
      <header style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16, padding: '14px 20px',
        borderBottom: `1px solid ${c.line}`, background: c.card }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, fontWeight: 700, fontSize: 15, whiteSpace: 'nowrap' }}>
          <span style={{ width: 22, height: 22, borderRadius: 6, background: 'linear-gradient(135deg,#94A3B8,#475569)' }} />
          Example App
        </div>
        {start && <div style={{ marginInlineEnd: 'auto' }}>{children}</div>}
        {!start && children}
      </header>
      <main style={{ maxWidth: 960, margin: '0 auto', padding: 24, display: 'grid', gap: 16, gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}>
        {[0, 1, 2, 3, 4, 5].map((i) => (
          <div key={i} style={{ height: 120, borderRadius: 14, background: c.card, border: `1px solid ${c.line}`, padding: 16 }}>
            <div style={{ width: '50%', height: 10, borderRadius: 5, background: c.line, marginBottom: 12 }} />
            <div style={{ width: '80%', height: 8, borderRadius: 4, background: c.line, marginBottom: 8 }} />
            <div style={{ width: '65%', height: 8, borderRadius: 4, background: c.line }} />
          </div>
        ))}
      </main>
    </div>
  );
}

function StateView({ state, look }: { state: UiState; look: Look }) {
  useEffect(() => {
    const timer = setTimeout(() => { void runSteps(state.steps ?? []); }, 150);
    return () => clearTimeout(timer);
  }, [state]);

  const network = state.scenario.network ?? 'devnet';
  if (state.kind === 'modal') {
    return (
      <AppChrome look={look}>
        <ConnectButton layout={layoutProp(look.layout)} />
        <WalletModal
          isOpen
          onClose={() => {}}
          layout={layoutProp(look.layout)}
          appName={state.brand ? 'Example App' : undefined}
          appIcon={state.brand ? APP_ICON : undefined}
          walletConnectSetup={state.wcSetup ? { status: 'needs-setup', issue: state.wcSetup, message: WC_MESSAGE, setupUrl: 'https://dashboard.reown.com' } : undefined}
          rememberLastWallet={!!state.lastWallet}
          disclaimer={state.disclaimer ? <>By connecting you agree to the <a href="#terms" style={{ color: 'inherit' }}>Terms</a> and <a href="#privacy" style={{ color: 'inherit' }}>Privacy Policy</a>.</> : undefined}
        />
      </AppChrome>
    );
  }
  return (
    <AppChrome look={look} start={state.buttonAtStart}>
      <ConnectButton layout={layoutProp(look.layout)} explorerUrl={(party) => `https://explorer.example/party/${encodeURIComponent(party)}`} holdings={state.holdings ? fixtureHoldings(network, String(state.scenario.session?.partyId ?? '') || undefined) : undefined} />
    </AppChrome>
  );
}

export default function UiStateFrame() {
  const mounted = useMounted();
  const [ready, setReady] = useState<{ state: UiState; look: Look } | null>(null);

  useEffect(() => {
    // Embedded in the gallery, many frames would take focus from each other, and
    // the account menu closes when focus leaves it. Inside the gallery only,
    // programmatic focus is a no-op; open a tile on its own ("open ↗") for the
    // real focus behaviour.
    if (window.self !== window.top) HTMLElement.prototype.focus = function focus() {};
    const params = new URLSearchParams(window.location.search);
    const state = ALL_STATES.find((s) => s.id === params.get('s')) ?? ALL_STATES[0];
    const look = lookFromQuery(params);
    document.documentElement.style.colorScheme = look.mode;
    // Only the last-used tile reads the stored wallet; put back whatever was there
    // so the live demo keeps the reviewer's own last wallet.
    if (state.lastWallet) {
      const previous = localStorage.getItem(LAST_WALLET_KEY_FOR_DEMO);
      localStorage.setItem(LAST_WALLET_KEY_FOR_DEMO, JSON.stringify({ walletId: state.lastWallet, network: state.scenario.network ?? 'devnet' }));
      setTimeout(() => {
        if (previous === null) localStorage.removeItem(LAST_WALLET_KEY_FOR_DEMO);
        else localStorage.setItem(LAST_WALLET_KEY_FOR_DEMO, previous);
      }, 1500);
    }
    setReady({ state, look });
  }, []);

  if (!mounted || !ready) return null;
  return (
    <MockEnv look={ready.look} scenario={ready.state.scenario} journal={ready.state.journal}>
      <StateView state={ready.state} look={ready.look} />
    </MockEnv>
  );
}
