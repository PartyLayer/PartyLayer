'use client';

/**
 * The staged kit: the shipped WalletModal and ConnectButton on scripted
 * clients (the mock client the /ui-states review page uses), so every state
 * of the picker and the account can be shown without a wallet. Staged pieces
 * are inert and hidden from assistive technology; they inherit the page kit's
 * theme, language, layout, order and footer, so every option applies to them.
 *
 * Every staged wallet is a real one: the wallet list the page's client loaded
 * for this network and channel, with its real name, logo and capabilities.
 * Only the outcome is staged, and each state is played by a wallet whose
 * declared connection type makes it plausible (an extension for "not
 * installed", a phone pairing wallet for the QR). Errors carry only a code, so
 * the picker shows its own generic message, never invented wallet text.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ConnectButton, PartyLayerProvider, ThemeProvider, WalletModal, useAccount, useWallets,
  type ConnectLayout, type ThemeInput, type WalletInfo,
} from '@partylayer/react';
import { isCip0103Native } from '@partylayer/sdk';
import { createMockClient, PARTY, type Outcome, type Scenario } from '../ui-states/mock-client';
import type { AccountStatus, ConnectedLabel } from './config';
import type { Sim } from './use-studio';
import { SIMULATED_PAIRING_URL, simulatedPairingQrSvg } from './simulated-qr';
import s from './playground.module.css';

type Kind = 'extension' | 'extensionMobile' | 'mobile' | 'popup' | 'relay' | 'scan' | 'enterprise' | 'other';

/** The connection type the registry declares, read the way the picker reads it. */
export function walletKind(w: WalletInfo): Kind {
  const declared = w.metadata?.transport;
  if (declared && ['extension', 'extensionMobile', 'mobile', 'popup', 'relay', 'scan', 'enterprise'].includes(declared)) return declared as Kind;
  const c = w.capabilities as readonly string[];
  if (c.includes('injected') && (c.includes('deeplink') || c.includes('remoteSigner'))) return 'extensionMobile';
  if (c.includes('injected')) return 'extension';
  if (c.includes('deeplink')) return 'mobile';
  return 'other';
}

/** Which kinds of wallet can plausibly play each outcome, best first. */
const CAST: Partial<Record<Sim, Kind[]>> = {
  connecting: ['popup', 'extension', 'extensionMobile'],
  pairing: ['relay', 'mobile'],
  notInstalled: ['extension', 'extensionMobile'],
  rejected: ['popup', 'extension', 'extensionMobile'],
  error: ['extensionMobile', 'extension', 'popup', 'relay'],
  success: ['extension', 'extensionMobile', 'popup'],
};

const KIND_LABEL: Record<Kind, string> = {
  extension: 'browser extension', extensionMobile: 'extension', mobile: 'mobile', popup: 'popup',
  relay: 'phone pairing', scan: 'scan', enterprise: 'enterprise', other: 'matching',
};

/** The real wallet that plays a state, or null when this network lists none that fits. */
export function castFor(sim: Sim, wallets: readonly WalletInfo[]): WalletInfo | null {
  const kinds = CAST[sim];
  if (!kinds) return null;
  // A rejection is played by a different wallet than the wait, when the list allows it.
  const avoid = sim === 'rejected' ? castFor('connecting', wallets) : null;
  for (const kind of kinds) {
    const fits = wallets.filter((x) => walletKind(x) === kind);
    const w = fits.find((x) => x !== avoid) ?? fits[0];
    if (w) return w;
  }
  return null;
}

/** The wallet a staged connected account belongs to: the first CIP-0103 wallet listed. */
export function accountWallet(wallets: readonly WalletInfo[]): WalletInfo | null {
  return wallets.find((w) => isCip0103Native(w)) ?? wallets[0] ?? null;
}

export const SIM_STATES: ReadonlyArray<{ key: Sim; label: string; hint: string }> = [
  { key: 'idle', label: 'Idle', hint: 'The network’s wallet list' },
  { key: 'loading', label: 'Loading registry', hint: 'The registry has not answered yet' },
  { key: 'connecting', label: 'Connecting', hint: 'Waiting for the wallet to approve' },
  { key: 'pairing', label: 'Phone pairing', hint: 'A QR code for a phone wallet' },
  { key: 'notInstalled', label: 'Not installed', hint: 'The extension is not in this browser' },
  { key: 'rejected', label: 'Rejected', hint: 'The request was declined in the wallet' },
  { key: 'error', label: 'Error', hint: 'The connection failed' },
  { key: 'success', label: 'Success', hint: 'Connected' },
  { key: 'search', label: 'Empty search', hint: 'A search with no match' },
  { key: 'failed', label: 'Registry failed', hint: 'The wallet list could not load' },
  { key: 'empty', label: 'No wallets', hint: 'Nothing listed' },
  { key: 'account', label: 'Account panel', hint: 'The menu of a connected account' },
];

/** Why a state cannot be staged on this network, if it cannot. */
export function simUnavailable(sim: Sim, wallets: readonly WalletInfo[]): string | null {
  const kinds = CAST[sim];
  if (!kinds || castFor(sim, wallets)) return null;
  return `No ${KIND_LABEL[kinds[0]]} wallet is listed on this network`;
}

type Step = { click: string } | { type: string } | { wait: number };

interface Script { scenario: Scenario; steps: Step[]; cast: WalletInfo | null }

/**
 * A pairing URI in the WalletConnect shape, only so the picker opens its QR
 * view. The QR it draws is replaced before paint (see useSimulatedQr) by one
 * that encodes a page URL, so a scan never reaches a wallet.
 */
const SAMPLE_URI = 'wc:00000000000000000000000000000000000000000000000000000000kitdemo0@2?relay-protocol=irn&symKey=0000000000000000000000000000000000000000000000000000000000000000';

function script(sim: Sim, wallets: readonly WalletInfo[]): Script {
  const real = [...wallets];
  const cast = castFor(sim, wallets);
  const play = (outcome: Outcome): Script => cast
    ? { scenario: { wallets: real, outcomes: { [String(cast.walletId)]: outcome } }, steps: [{ click: cast.name }], cast }
    : { scenario: { wallets: real }, steps: [], cast: null };
  switch (sim) {
    case 'loading': return { scenario: { wallets: 'loading' }, steps: [], cast: null };
    case 'failed': return { scenario: { wallets: 'fail' }, steps: [], cast: null };
    case 'empty': return { scenario: { wallets: [] }, steps: [], cast: null };
    case 'search': return { scenario: { wallets: real }, steps: [{ type: 'zzz' }], cast: null };
    case 'connecting': return play({ kind: 'pending' });
    case 'pairing': return play({ kind: 'qr', uri: SAMPLE_URI });
    case 'notInstalled': return play({ kind: 'error', code: 'WALLET_NOT_INSTALLED', after: 150 });
    case 'rejected': return play({ kind: 'error', code: 'USER_REJECTED', after: 150 });
    case 'error': return play({ kind: 'error', code: 'TRANSPORT_ERROR', after: 150 });
    case 'success': return play({ kind: 'success', after: 150 });
    default: return { scenario: { wallets: real }, steps: [], cast: null };
  }
}

/** Press a staged control whose text starts with `text`. Programmatic clicks reach inert content; people cannot. */
function press(root: HTMLElement, text: string): boolean {
  const candidates = root.querySelectorAll<HTMLElement>('button, summary, [role="button"]');
  for (const el of candidates) {
    if ((el.textContent ?? '').trim().startsWith(text)) {
      el.click();
      return true;
    }
  }
  return false;
}

function type(root: HTMLElement, value: string): boolean {
  const input = root.querySelector<HTMLInputElement>('input');
  if (!input) return false;
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
  setter?.call(input, value);
  input.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}

/** Runs a state's steps once its wallets are on screen; retries briefly while the list renders. */
function useSteps(root: React.RefObject<HTMLElement | null>, steps: Step[], ready: boolean) {
  useEffect(() => {
    if (!ready || steps.length === 0) return;
    let cancelled = false;
    let timer = 0;
    const run = async () => {
      for (const step of steps) {
        if (cancelled) return;
        if ('wait' in step) {
          await new Promise((r) => { timer = window.setTimeout(r, step.wait); });
          continue;
        }
        for (let tries = 0; tries < 40 && !cancelled; tries += 1) {
          const el = root.current;
          const ok = el && ('click' in step ? press(el, step.click) : type(el, step.type));
          if (ok) break;
          await new Promise((r) => { timer = window.setTimeout(r, 100); });
        }
      }
    };
    void run();
    return () => { cancelled = true; window.clearTimeout(timer); };
  }, [root, steps, ready]);
}

/** Mount after hydration only, so staged pictures never affect the first paint. */
export function useMounted(): boolean {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}

function Themed({ theme, children }: { theme?: ThemeInput; children: ReactNode }) {
  return theme ? <ThemeProvider theme={theme}>{children}</ThemeProvider> : <>{children}</>;
}

/**
 * The open picker in one simulated state, on this network's real wallets.
 * `theme` pins a mode for the compare view; otherwise it follows the page kit.
 */
export function SimPicker({ sim, layout, frame = 'stage', theme, className }: {
  sim: Sim; layout: ConnectLayout; frame?: 'stage' | 'sheet'; theme?: ThemeInput; className?: string;
}) {
  const { wallets, isLoading } = useWallets();
  const mounted = useMounted();
  const ready = mounted && !isLoading;
  const key = wallets.map((w) => String(w.walletId)).join(',');
  return (
    <div className={`${s.picker} ${className ?? ''}`} data-layout={layout} data-frame={frame} inert aria-hidden="true">
      {ready && (
        <div className={s.pickerIn}>
          {sim === 'account'
            ? <SimAccountScene key={key} wallets={wallets} theme={theme} />
            : <PickerRun key={`${sim}-${key}`} sim={sim} layout={layout} wallets={wallets} theme={theme} />}
        </div>
      )}
    </div>
  );
}

function PickerRun({ sim, layout, wallets, theme }: { sim: Sim; layout: ConnectLayout; wallets: readonly WalletInfo[]; theme?: ThemeInput }) {
  const [{ client, steps }] = useState(() => {
    const sc = script(sim, wallets);
    return { client: createMockClient({ ...sc.scenario, network: 'devnet' }), steps: sc.steps };
  });
  const root = useRef<HTMLDivElement>(null);
  useSteps(root, steps, true);
  useSimulatedQr(root, sim === 'pairing');
  return (
    <div ref={root} className={s.simRoot}>
      <Themed theme={theme}>
        <PartyLayerProvider client={client} network="devnet">
          <WalletModal isOpen layout={layout} rememberLastWallet={false} onClose={() => {}} />
        </PartyLayerProvider>
      </Themed>
    </div>
  );
}

/**
 * Swaps the picker's pairing QR for the simulated one, in the colour the
 * picker chose. A MutationObserver callback runs before the next paint, so
 * the pairing URI's QR is never shown.
 */
function useSimulatedQr(root: React.RefObject<HTMLDivElement | null>, on: boolean) {
  useEffect(() => {
    const el = root.current;
    if (!on || !el) return;
    const swap = () => {
      // The picker shows its QR as an <img> of an SVG data URL.
      for (const img of el.querySelectorAll<HTMLImageElement>('.pl-qr > img')) {
        if (img.dataset.kdSimulated && img.getAttribute('src') === img.dataset.kdSimulated) continue;
        const svg = decodeURIComponent((img.getAttribute('src') ?? '').replace(/^data:image\/svg\+xml;charset=utf-8,/, ''));
        const color = /fill="([^"]+)"/.exec(svg)?.[1] ?? '#000';
        const src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(simulatedPairingQrSvg(color))}`;
        img.dataset.kdSimulated = src;
        img.setAttribute('src', src);
        img.setAttribute('data-kd-qr', SIMULATED_PAIRING_URL);
      }
    };
    swap();
    const observer = new MutationObserver(swap);
    observer.observe(el, { childList: true, subtree: true, attributes: true, attributeFilter: ['src'] });
    return () => observer.disconnect();
  }, [root, on]);
}

/** A staged session for a real wallet, with a sample party id. */
function useStagedClient(wallets: readonly WalletInfo[], connected: boolean) {
  const [client] = useState(() => {
    const owner = accountWallet(wallets);
    return createMockClient({
      wallets: [...wallets],
      session: connected && owner ? { walletId: owner.walletId, partyId: PARTY } as never : null,
      network: 'devnet',
    });
  });
  return client;
}

/** A connected account with its panel open. The panel closes on any outside click, so it reopens. */
function SimAccountScene({ wallets, theme }: { wallets: readonly WalletInfo[]; theme?: ThemeInput }) {
  const client = useStagedClient(wallets, true);
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = root.current;
    if (!el) return;
    const open = () => {
      if (!el.querySelector('.pl-menu')) el.querySelector<HTMLElement>('.pl-cb-account')?.click();
    };
    const timer = window.setInterval(open, 400);
    open();
    return () => window.clearInterval(timer);
  }, []);
  return (
    <div ref={root} className={s.simAccount}>
      <Themed theme={theme}>
        <PartyLayerProvider client={client} network="devnet">
          <ConnectedOnly><ConnectButton showNetwork="never" /></ConnectedOnly>
        </PartyLayerProvider>
      </Themed>
    </div>
  );
}

function ConnectedOnly({ children }: { children: ReactNode }) {
  const { status } = useAccount();
  return status === 'connected' ? <>{children}</> : null;
}

/** Renders once the page's wallet list is in, so staged sessions use a real wallet. */
function WithWallets({ children }: { children: (wallets: readonly WalletInfo[]) => ReactNode }) {
  const { wallets, isLoading } = useWallets();
  const mounted = useMounted();
  if (!mounted || isLoading || wallets.length === 0) return null;
  return <>{children(wallets)}</>;
}

function StagedAccountInner({ wallets, status, connectedLabel, showDisconnect, theme }: {
  wallets: readonly WalletInfo[]; status: AccountStatus; connectedLabel?: ConnectedLabel; showDisconnect?: boolean; theme?: ThemeInput;
}) {
  const client = useStagedClient(wallets, true);
  return (
    <Themed theme={theme}>
      <PartyLayerProvider client={client} network="devnet">
        <ConnectedOnly>
          <ConnectButton showNetwork="never" accountStatus={status} connectedLabel={connectedLabel} showDisconnect={showDisconnect} />
        </ConnectedOnly>
      </PartyLayerProvider>
    </Themed>
  );
}

/** A connected ConnectButton as a picture, for one accountStatus, on a real wallet. */
export function StagedAccount({ status, connectedLabel, showDisconnect, theme, className }: {
  status: AccountStatus; connectedLabel?: ConnectedLabel; showDisconnect?: boolean; theme?: ThemeInput; className?: string;
}) {
  return (
    <div className={`${s.account} ${className ?? ''}`} inert aria-hidden="true">
      <WithWallets>
        {(wallets) => <StagedAccountInner key={String(accountWallet(wallets)?.walletId)} wallets={wallets} status={status}
          connectedLabel={connectedLabel} showDisconnect={showDisconnect} theme={theme} />}
      </WithWallets>
    </div>
  );
}

function StagedButtonInner({ wallets, label, theme }: { wallets: readonly WalletInfo[]; label?: string; theme?: ThemeInput }) {
  const client = useStagedClient(wallets, false);
  return (
    <Themed theme={theme}>
      <PartyLayerProvider client={client} network="devnet">
        <ConnectButton showNetwork="never" label={label || undefined} />
      </PartyLayerProvider>
    </Themed>
  );
}

/** A disconnected ConnectButton as a picture (frames other than the live one). */
export function StagedButton({ label, theme }: { label?: string; theme?: ThemeInput }) {
  return (
    <div className={s.account} inert aria-hidden="true">
      <WithWallets>{(wallets) => <StagedButtonInner wallets={wallets} label={label} theme={theme} />}</WithWallets>
    </div>
  );
}

/** The real wallet a state is played by, for the "Simulated" captions. */
export function simCast(sim: Sim, wallets: readonly WalletInfo[]): WalletInfo | null {
  if (sim === 'account') return accountWallet(wallets);
  return script(sim, wallets).cast;
}
