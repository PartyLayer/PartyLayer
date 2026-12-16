'use client';

/**
 * The staged kit: the shipped WalletModal and ConnectButton on scripted
 * clients (the mock client the /ui-states review page uses), so every state
 * of the picker and the account can be shown without a wallet. Staged pieces
 * are inert and hidden from assistive technology; they inherit the page kit's
 * theme, language, layout, order and footer, so every option applies to them.
 *
 * States that need an outcome (connecting, not installed, rejected, error,
 * success) run on fictional sample wallets, so no real wallet is ever shown
 * doing something it did not do.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  ConnectButton, PartyLayerProvider, ThemeProvider, WalletModal, useAccount, useWallets,
  type ConnectLayout, type ThemeInput, type WalletInfo,
} from '@partylayer/react';
import { createMockClient, FIVE, MANY, PARTY, WALLETS, type Scenario } from '../ui-states/mock-client';
import type { AccountStatus, ConnectedLabel } from './config';
import type { Sim } from './use-studio';
import s from './playground.module.css';

export const SIM_STATES: ReadonlyArray<{ key: Sim; label: string; hint: string }> = [
  { key: 'idle', label: 'Idle', hint: 'The network’s real wallet list' },
  { key: 'loading', label: 'Loading registry', hint: 'The registry has not answered yet' },
  { key: 'connecting', label: 'Connecting', hint: 'Waiting for the wallet to approve' },
  { key: 'notInstalled', label: 'Not installed', hint: 'The extension is not in this browser' },
  { key: 'rejected', label: 'Rejected', hint: 'The user declined in the wallet' },
  { key: 'error', label: 'Error', hint: 'The connection failed, with details' },
  { key: 'success', label: 'Success', hint: 'Connected' },
  { key: 'search', label: 'Empty search', hint: 'A search with no match' },
  { key: 'failed', label: 'Registry failed', hint: 'The wallet list could not load' },
  { key: 'empty', label: 'No wallets', hint: 'Nothing listed on this network' },
  { key: 'account', label: 'Account panel', hint: 'The menu of a connected account' },
];

type Step = { click: string } | { type: string } | { wait: number };

interface Script { scenario: Scenario; steps: Step[]; sample: boolean }

function script(sim: Sim, wallets: readonly WalletInfo[]): Script {
  const real = { wallets: [...wallets] };
  switch (sim) {
    case 'loading': return { scenario: { wallets: 'loading' }, steps: [], sample: false };
    case 'failed': return { scenario: { wallets: 'fail' }, steps: [], sample: false };
    case 'empty': return { scenario: { wallets: [] }, steps: [], sample: false };
    case 'search': return { scenario: { wallets: MANY }, steps: [{ type: 'zzz' }], sample: true };
    case 'connecting': return { scenario: { wallets: FIVE, outcomes: { lumen: { kind: 'pending' } } }, steps: [{ click: 'Lumen Wallet' }], sample: true };
    case 'notInstalled': return {
      scenario: { wallets: [WALLETS.vanta, ...FIVE], outcomes: { vanta: { kind: 'error', code: 'WALLET_NOT_INSTALLED', after: 150 } } },
      steps: [{ click: 'Vanta' }], sample: true,
    };
    case 'rejected': return {
      scenario: { wallets: FIVE, outcomes: { quill: { kind: 'error', code: 'USER_REJECTED', message: 'User rejected the request', after: 150 } } },
      steps: [{ click: 'Quill' }], sample: true,
    };
    case 'error': return {
      scenario: { wallets: FIVE, outcomes: { atlas: { kind: 'error', code: 'TRANSPORT_ERROR', message: 'WebSocket closed (1006) while waiting for approve_session', after: 150 } } },
      steps: [{ click: 'Atlas' }, { wait: 400 }, { click: 'Details' }], sample: true,
    };
    case 'success': return { scenario: { wallets: FIVE, outcomes: { lumen: { kind: 'success', after: 150 } } }, steps: [{ click: 'Lumen Wallet' }], sample: true };
    default: return { scenario: real, steps: [], sample: false };
  }
}

/** Press a staged control by its text. Programmatic clicks reach inert content; people cannot. */
function press(root: HTMLElement, text: string): boolean {
  const candidates = root.querySelectorAll<HTMLElement>('button, summary, [role="button"]');
  for (const el of candidates) {
    if ((el.textContent ?? '').includes(text)) {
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
 * The open picker in one simulated state. `theme` pins a mode for the compare
 * view; otherwise it follows the page kit.
 */
export function SimPicker({ sim, layout, frame = 'stage', theme, className }: {
  sim: Sim; layout: ConnectLayout; frame?: 'stage' | 'sheet'; theme?: ThemeInput; className?: string;
}) {
  const { wallets, isLoading } = useWallets();
  const mounted = useMounted();
  const ready = mounted && !isLoading;
  return (
    <div className={`${s.picker} ${className ?? ''}`} data-layout={layout} data-frame={frame} inert aria-hidden="true">
      {ready && (
        <div className={s.pickerIn}>
          {sim === 'account'
            ? <SimAccountScene theme={theme} />
            : <PickerRun key={`${sim}-${wallets.length}`} sim={sim} layout={layout} wallets={wallets} theme={theme} />}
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

/** A connected account with its panel open. The panel closes on any outside click, so it reopens. */
function SimAccountScene({ theme }: { theme?: ThemeInput }) {
  const [client] = useState(() => createMockClient({ wallets: FIVE, session: { walletId: 'lumen', partyId: PARTY } as never, network: 'devnet' }));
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

/** A connected ConnectButton as a picture, for one accountStatus. */
export function StagedAccount({ status, connectedLabel, showDisconnect, theme, className }: {
  status: AccountStatus; connectedLabel?: ConnectedLabel; showDisconnect?: boolean; theme?: ThemeInput; className?: string;
}) {
  const mounted = useMounted();
  const [client] = useState(() => createMockClient({ wallets: FIVE, session: { walletId: 'lumen', partyId: PARTY } as never, network: 'devnet' }));
  return (
    <div className={`${s.account} ${className ?? ''}`} inert aria-hidden="true">
      {mounted && (
        <Themed theme={theme}>
          <PartyLayerProvider client={client} network="devnet">
            <ConnectedOnly>
              <ConnectButton showNetwork="never" accountStatus={status} connectedLabel={connectedLabel}
                showDisconnect={showDisconnect} />
            </ConnectedOnly>
          </PartyLayerProvider>
        </Themed>
      )}
    </div>
  );
}

/** A disconnected ConnectButton as a picture (frames other than the live one). */
export function StagedButton({ label, theme }: { label?: string; theme?: ThemeInput }) {
  const mounted = useMounted();
  const [client] = useState(() => createMockClient({ wallets: FIVE, network: 'devnet' }));
  return (
    <div className={s.account} inert aria-hidden="true">
      {mounted && (
        <Themed theme={theme}>
          <PartyLayerProvider client={client} network="devnet">
            <ConnectButton showNetwork="never" label={label || undefined} />
          </PartyLayerProvider>
        </Themed>
      )}
    </div>
  );
}

export function simUsesSamples(sim: Sim): boolean {
  return script(sim, []).sample;
}
