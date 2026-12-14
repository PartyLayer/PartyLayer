/**
 * Every state the /ui-states page renders, with the scripted client and the
 * clicks that reach it. Shared by the gallery (labels, grouping) and the frame
 * (which renders one state in its own viewport).
 */
import { FIVE, MANY, PARTY, WALLETS, WC_URI, LIVE_OUTCOMES, type Scenario } from './mock-client';

export type Step =
  | { click: string } // a button, link or menu item whose accessible text contains this
  | { css: string } // a CSS selector to click
  | { type: string } // typed into the focused or first text input
  | { wait: number }
  | { clipboard: 'ok' | 'fail' }
  | { open: string }; // open a <details> by its summary text

export interface UiState {
  id: string;
  title: string;
  phase: 'P0' | 'P1';
  kind: 'modal' | 'menu' | 'live';
  scenario: Scenario;
  steps?: Step[];
  /** Extra notes for the reviewer. */
  note?: string;
  /** Props for the modal tile. */
  disclaimer?: boolean;
  lastWallet?: string;
  holdings?: boolean;
  journal?: Array<'confirmed' | 'failed' | 'unknown' | 'submitted' | 'awaitingApproval'>;
  /** A stubbed WalletConnect setup check (the dev-only "setup needed" row). */
  wcSetup?: 'not-configured' | 'empty-project-id' | 'placeholder-project-id';
  /** Put the button at the start of the header (the account panel then flips). */
  buttonAtStart?: boolean;
  /** App name and icon for the brand header. */
  brand?: boolean;
}

const click = (text: string): Step => ({ click: text });
const wait = (ms: number): Step => ({ wait: ms });
const pick = (name: string): Step[] => [click(name), wait(450)];
const LONG_HINT = 'treasury-operations-desk-emea';

export const MODAL_STATES: UiState[] = [
  { id: 'v1a-loading', title: 'V1a Loading (skeleton)', phase: 'P0', kind: 'modal', scenario: { wallets: 'loading' } },
  { id: 'v1b-failed', title: 'V1b List failed', phase: 'P0', kind: 'modal', scenario: { wallets: 'fail' } },
  { id: 'v1c-empty', title: 'V1c Empty', phase: 'P0', kind: 'modal', scenario: { wallets: [] } },
  { id: 'v1d-nomatch', title: 'V1d Search, no match', phase: 'P0', kind: 'modal', scenario: { wallets: MANY }, steps: [{ type: 'zzz' }, wait(100)] },
  { id: 'v1-sections', title: 'V1 Natives + available + Beta, guide, disclaimer, attribution (5 wallets, no search)', phase: 'P0', kind: 'modal', scenario: { wallets: FIVE }, disclaimer: true },
  { id: 'v1e-lastused', title: 'V1e Last used hoisted', phase: 'P0', kind: 'modal', scenario: { wallets: FIVE }, lastWallet: 'quill' },
  { id: 'v1-brand', title: 'V1 Brand header (appName + appIcon)', phase: 'P1', kind: 'modal', scenario: { wallets: FIVE }, brand: true },
  { id: 'v1-wcsetup', title: 'V1 WalletConnect: setup needed (development builds only, stubbed check)', phase: 'P1', kind: 'modal', scenario: { wallets: FIVE }, wcSetup: 'not-configured', note: 'Never shown in production or test builds.' },
  { id: 'v1-search', title: 'V1 More than 5 wallets (search shown) + Detected chip', phase: 'P0', kind: 'modal', scenario: { wallets: MANY } },
  { id: 'v2-guide', title: 'V2 Wallet guide (badge explanations)', phase: 'P0', kind: 'modal', scenario: { wallets: FIVE }, steps: pick("Don't have a wallet?") },
  { id: 'v2-get', title: 'V2 Get a Wallet (from the explainer)', phase: 'P1', kind: 'modal', scenario: { wallets: FIVE }, steps: [...pick("Don't have a wallet?"), click('Get a Wallet'), wait(450)] },
  { id: 'v3a-default', title: 'V3a Connecting (default)', phase: 'P0', kind: 'modal', scenario: { wallets: FIVE, outcomes: { atlas: { kind: 'pending' } } }, steps: pick('Atlas') },
  { id: 'v3b-extension', title: 'V3b Connecting (extension, CIP-0103 explanation)', phase: 'P0', kind: 'modal', scenario: { wallets: FIVE, outcomes: { harbor: { kind: 'pending' } } }, steps: pick('Harbor') },
  { id: 'v3c-stall', title: 'V3c Stall hint (after 8 s)', phase: 'P1', kind: 'modal', scenario: { wallets: FIVE, outcomes: { lumen: { kind: 'pending' } } }, steps: [...pick('Lumen Wallet'), wait(8200)], note: 'Appears 8 s after the click.' },
  { id: 'v3h-popup', title: 'V3h Hosted popup wallet', phase: 'P1', kind: 'modal', scenario: { wallets: FIVE, outcomes: { quill: { kind: 'pending' } } }, steps: pick('Quill') },
  { id: 'v3d-timeout', title: 'V3d Extension timed out (after 15 s)', phase: 'P0', kind: 'modal', scenario: { wallets: FIVE, outcomes: { harbor: { kind: 'pending' } } }, steps: [...pick('Harbor'), wait(15300)], note: 'Appears 15 s after the click.' },
  { id: 'v3e-qr-loading', title: 'V3e QR loading', phase: 'P0', kind: 'modal', scenario: { wallets: FIVE, outcomes: { harbor: { kind: 'pending' } } }, steps: [...pick('Harbor'), click('Use your phone instead'), wait(400)] },
  { id: 'v3f-qr-ready', title: 'V3f QR ready with Copy link', phase: 'P0', kind: 'modal', scenario: { wallets: FIVE, outcomes: { relay: { kind: 'qr', uri: WC_URI } } }, steps: [...pick('Relay Connect'), wait(500)] },
  { id: 'v3g-copied', title: 'V3g Link copied', phase: 'P0', kind: 'modal', scenario: { wallets: FIVE, outcomes: { relay: { kind: 'qr', uri: WC_URI } } }, steps: [{ clipboard: 'ok' }, ...pick('Relay Connect'), wait(500), click('Copy Link'), wait(50)], note: 'Returns to "Copy link" after 1.5 s; reload the tile to see it again.' },
  { id: 'v3g-copy-failed', title: "V3g Couldn't copy", phase: 'P0', kind: 'modal', scenario: { wallets: FIVE, outcomes: { relay: { kind: 'qr', uri: WC_URI } } }, steps: [{ clipboard: 'fail' }, ...pick('Relay Connect'), wait(500), click('Copy Link'), wait(50)] },
  { id: 'v4-success', title: 'V4 Success', phase: 'P0', kind: 'modal', scenario: { wallets: FIVE, outcomes: { lumen: { kind: 'success', after: 400 } } }, steps: [...pick('Lumen Wallet'), wait(600)] },
  { id: 'v5-cancelled', title: 'V5 Cancelled', phase: 'P0', kind: 'modal', scenario: { wallets: FIVE, outcomes: { quill: { kind: 'error', code: 'USER_REJECTED', message: 'User rejected the request', after: 200 } } }, steps: [...pick('Quill'), wait(300)] },
  { id: 'v5-failed', title: 'V5 Failed with Details', phase: 'P0', kind: 'modal', scenario: { wallets: FIVE, outcomes: { atlas: { kind: 'error', code: 'TRANSPORT_ERROR', message: 'WebSocket closed (1006) while waiting for approve_session', after: 200 } } }, steps: [...pick('Atlas'), wait(300), { open: 'Details' }] },
  { id: 'v5-popup', title: 'V5 Popup blocked', phase: 'P0', kind: 'modal', scenario: { wallets: FIVE, outcomes: { quill: { kind: 'error', code: 'POPUP_BLOCKED', message: 'The approval window was blocked', after: 200 } } }, steps: [...pick('Quill'), wait(300)] },
  { id: 'v5-authtimeout', title: 'V5 Auth timeout', phase: 'P0', kind: 'modal', scenario: { wallets: FIVE, outcomes: { quill: { kind: 'error', code: 'TIMEOUT', name: 'SendAuthTimeoutError', after: 200 } } }, steps: [...pick('Quill'), wait(300)] },
  { id: 'v6-mismatch', title: 'V6 Network mismatch with chip row', phase: 'P0', kind: 'modal', scenario: { wallets: FIVE, outcomes: { lumen: { kind: 'error', code: 'NETWORK_MISMATCH', after: 200, extra: { expected: 'canton:da-mainnet', actual: 'canton:da-testnet' } } } }, steps: [...pick('Lumen Wallet'), wait(300)] },
  { id: 'v7-notinstalled', title: 'V7 Not installed', phase: 'P0', kind: 'modal', scenario: { wallets: [WALLETS.vanta, ...FIVE], outcomes: { vanta: { kind: 'error', code: 'WALLET_NOT_INSTALLED', after: 200 } } }, steps: [...pick('Vanta'), wait(300)] },
  { id: 'v8-deeplink', title: 'V8 Unavailable: mobile deep link', phase: 'P0', kind: 'modal', scenario: { wallets: [WALLETS.meridian, ...FIVE], outcomes: { meridian: { kind: 'error', code: 'WALLET_NOT_INSTALLED', after: 200 } } }, steps: [...pick('Meridian'), wait(300)] },
  { id: 'v8-pairing', title: 'V8 Unavailable: pairing', phase: 'P0', kind: 'modal', scenario: { wallets: [WALLETS.pair, ...FIVE], outcomes: { pair: { kind: 'error', code: 'WALLET_NOT_INSTALLED', after: 200 } } }, steps: [...pick('Paircode'), wait(300)] },
  { id: 'v8-config', title: 'V8 Unavailable: app configuration', phase: 'P0', kind: 'modal', scenario: { wallets: [WALLETS.config, ...FIVE], outcomes: { config: { kind: 'error', code: 'WALLET_NOT_INSTALLED', after: 200 } } }, steps: [...pick('Configured Wallet'), wait(300)] },
];

const connected = (network: 'devnet' | 'testnet' | 'mainnet' = 'devnet', extra: Scenario['session'] = {}): Scenario => ({
  wallets: FIVE, network, session: { walletId: 'lumen', partyId: PARTY, network, ...extra } as Scenario['session'],
});
const openMenu: Step[] = [{ css: '.pl-cb-account' }, wait(250)];

export const MENU_STATES: UiState[] = [
  { id: 'm-default', title: 'Menu: default', phase: 'P0', kind: 'menu', scenario: connected('devnet'), steps: openMenu },
  { id: 'm-longhint', title: 'Menu: 30-character hint', phase: 'P0', kind: 'menu', scenario: connected('testnet', { partyId: `${LONG_HINT}::${PARTY.split('::')[1]}` } as Scenario['session']), steps: openMenu },
  { id: 'm-copied', title: 'Menu: party ID copied', phase: 'P0', kind: 'menu', scenario: connected('devnet'), steps: [{ clipboard: 'ok' }, ...openMenu, click('Copy party ID'), wait(50)], note: 'Shows "Copied" for 1.5 s; open the tile to see it.' },
  { id: 'm-holdings', title: 'Menu: with holdings', phase: 'P0', kind: 'menu', scenario: connected('devnet'), holdings: true, steps: openMenu },
  { id: 'm-recent', title: 'Menu: recent transactions (confirmed, failed, unknown) + unknown-outcome callout', phase: 'P0', kind: 'menu', scenario: connected('devnet'), journal: ['unknown', 'failed', 'confirmed'], steps: openMenu },
  { id: 'm-pending', title: 'Menu: awaiting approval callout', phase: 'P1', kind: 'menu', scenario: connected('devnet'), journal: ['awaitingApproval', 'confirmed'], steps: openMenu },
  { id: 'm-wrongnet', title: 'Menu: wrong-network callout', phase: 'P0', kind: 'menu', scenario: connected('mainnet', { networkMismatch: { expected: 'canton:da-devnet', actual: 'canton:da-mainnet' } } as Scenario['session']), steps: openMenu },
  { id: 'm-switch', title: 'Menu: Switch Wallet opens the picker over the connected app', phase: 'P1', kind: 'menu', scenario: connected('devnet'), steps: [...openMenu, click('Switch Wallet'), wait(600)] },
  { id: 'm-flip', title: 'Menu: button at the start of a narrow header (panel flips to open toward the inline end)', phase: 'P1', kind: 'menu', scenario: connected('devnet'), buttonAtStart: true, steps: openMenu },
  { id: 'm-confirm', title: 'Menu: guarded disconnect (transaction open)', phase: 'P1', kind: 'menu', scenario: connected('devnet'), journal: ['submitted'], steps: [...openMenu, click('Disconnect'), wait(50)] },
];

export const LIVE_STATE: UiState = {
  id: 'live', title: 'Live', phase: 'P0', kind: 'live', scenario: { wallets: MANY, outcomes: LIVE_OUTCOMES },
};

export const ALL_STATES: UiState[] = [...MODAL_STATES, ...MENU_STATES, LIVE_STATE];

/** What each fictional wallet does in the live demo. */
export const LIVE_GUIDE: Array<[string, string]> = [
  ['Lumen Wallet', 'connects after 1.4 s (connecting, then success)'],
  ['Harbor', 'extension that never answers: wait 8 s for the hint, 15 s for the timeout; "Use your phone instead" shows a QR'],
  ['Quill', 'popup wallet: the first attempt is cancelled, Try Again connects'],
  ['Relay Connect', 'QR with Copy link; connects after 20 s'],
  ['Atlas (Beta)', 'first attempt fails with Details, Try Again connects'],
  ['Meridian', 'mobile-only wallet that is not here: the honest "mobile wallet" view'],
  ['Swift', 'answers in 80 ms: no connecting flash, straight to success'],
  ['Vanta', 'browser extension that is not installed'],
];
