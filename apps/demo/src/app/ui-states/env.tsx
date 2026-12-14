'use client';

/**
 * Shared pieces of the /ui-states page: the look (theme, mode, accent, RTL,
 * motion) encoded in the URL, a provider stack around a scripted mock client,
 * and the small step runner that clicks a frame into its state.
 */
import { useEffect, useMemo, useState, type ReactNode } from 'react';
import {
  PartyLayerProvider,
  PartyLayerLocaleProvider,
  ThemeProvider,
  themes,
  accentPresets,
  type PartyLayerTheme,
  type TransactionJournal,
  type AccountHoldings,
  type ConnectLayout,
} from '@partylayer/react';
import { createMockClient, PARTY, type NetworkName, type Scenario } from './mock-client';
import type { Step, UiState } from './states';

export type Family = keyof typeof themes;
export type Accent = '' | keyof typeof accentPresets;

export interface Look {
  family: Family;
  mode: 'light' | 'dark';
  accent: Accent;
  rtl: boolean;
  reduced: boolean;
  radius: '' | 'none' | 'small' | 'large';
  /** The direction under review: 'previous' renders the base look (no layout class). */
  layout: Direction;
}

export type Direction = 'wide' | 'compact' | 'previous';

/**
 * The value for the components' `layout` prop. 'previous' is not a layout the
 * library offers: the components then render their base look, which this page
 * keeps for side-by-side review.
 */
export function layoutProp(direction: Direction): ConnectLayout {
  return direction as ConnectLayout;
}

export const DEFAULT_LOOK: Look = { family: 'default', mode: 'light', accent: '', rtl: false, reduced: false, radius: '', layout: 'compact' };

export function lookToQuery(look: Look): string {
  const q = new URLSearchParams();
  if (look.family !== 'default') q.set('t', look.family);
  if (look.mode !== 'light') q.set('m', look.mode);
  if (look.accent) q.set('a', look.accent);
  if (look.rtl) q.set('d', 'rtl');
  if (look.reduced) q.set('r', '1');
  if (look.radius) q.set('rad', look.radius);
  if (look.layout !== 'compact') q.set('l', look.layout);
  return q.toString();
}

export function lookFromQuery(params: URLSearchParams): Look {
  const family = (params.get('t') ?? 'default') as Family;
  const accent = (params.get('a') ?? '') as Accent;
  return {
    family: family in themes ? family : 'default',
    mode: params.get('m') === 'dark' ? 'dark' : 'light',
    accent: accent && accent in accentPresets ? accent : '',
    rtl: params.get('d') === 'rtl',
    reduced: params.get('r') === '1',
    radius: (['none', 'small', 'large'] as const).find((r) => r === params.get('rad')) ?? '',
    layout: (['wide', 'previous'] as const).find((l) => l === params.get('l')) ?? 'compact',
  };
}

export function buildTheme(look: Look): PartyLayerTheme {
  return themes[look.family][look.mode]({
    ...(look.accent ? accentPresets[look.accent] : {}),
    ...(look.reduced ? { motion: 'reduced' as const } : {}),
    ...(look.radius ? { borderRadius: look.radius } : {}),
  });
}

/** The page behind the UI: a neutral app surface for each mode. */
export function pageColors(look: Look) {
  return look.mode === 'dark'
    ? { bg: '#07090E', card: '#11151F', line: 'rgba(255,255,255,0.06)', text: '#E5E7EB', muted: '#8B93A7' }
    : { bg: '#F4F5F7', card: '#FFFFFF', line: 'rgba(15,23,42,0.07)', text: '#0F172A', muted: '#64748B' };
}

const caip = (network: NetworkName) => `canton:da-${network}`;

/** A read-only journal holding fixture activity for the connected account. */
function fixtureJournal(statuses: NonNullable<UiState['journal']>, partyId: string, network: NetworkName): TransactionJournal {
  const now = Date.now();
  const records = statuses.map((status, i) => ({
    id: `ui-${i}`,
    walletId: 'lumen',
    partyId,
    networkId: caip(network),
    status,
    createdAt: now - i * 90_000,
    updatedAt: now - i * 90_000,
    commandId: `cmd-transfer-${4121 + i}`,
    receipt: { submittedAt: now - i * 90_000, commandId: `cmd-transfer-${4121 + i}` },
    updateId: status === 'confirmed' ? `1220${'4be29c0d7a'.repeat(6)}aa` : undefined,
    error: status === 'failed' ? new Error('Insufficient funds for the transfer') : undefined,
  }));
  return { load: () => records as never, save: () => {}, clear: () => {} };
}

export function fixtureHoldings(network: NetworkName, partyId = PARTY): AccountHoldings {
  const admin = `registry::1220${'9c0d4be27a'.repeat(6)}bb`;
  return {
    partyId,
    networkId: caip(network),
    holdings: [
      { cid: 'h1', holding: { owner: partyId, amount: '1250.5', instrumentId: { admin, id: 'Amulet' } } },
      { cid: 'h2', holding: { owner: partyId, amount: '310', instrumentId: { admin, id: 'Amulet' },
        lock: { holders: ['escrow::1220ab'], expiresAt: '2027-01-01T00:00:00.000Z' } } },
      { cid: 'h3', holding: { owner: partyId, amount: '42000', instrumentId: { admin, id: 'USDx' } } },
    ],
  } as unknown as AccountHoldings;
}

/** Providers around one scripted client. The client is created once per mount. */
export function MockEnv({ look, scenario, journal, children }: {
  look: Look;
  scenario: Scenario;
  journal?: UiState['journal'];
  children: ReactNode;
}) {
  // One client per mount: a new client would reset the provider (and the state shown).
  const [client] = useState(() => createMockClient(scenario));
  const network = scenario.network ?? 'devnet';
  const partyId = String(scenario.session?.partyId ?? PARTY);
  const [tx] = useState(() => (journal ? fixtureJournal(journal, partyId, network) : undefined));
  const theme = useMemo(() => buildTheme(look), [look]);
  return (
    <PartyLayerLocaleProvider locale={look.rtl ? 'ar' : 'en'}>
      <ThemeProvider theme={theme}>
        <PartyLayerProvider client={client} network={network} transactionJournal={tx}>
          {children}
        </PartyLayerProvider>
      </ThemeProvider>
    </PartyLayerLocaleProvider>
  );
}

// ─── Step runner ─────────────────────────────────────────────────────────────

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

async function waitFor<T>(find: () => T | null | undefined, timeout = 4000): Promise<T | null> {
  const end = Date.now() + timeout;
  for (;;) {
    const found = find();
    if (found) return found;
    if (Date.now() > end) return null;
    await sleep(40);
  }
}

function byText(text: string): HTMLElement | null {
  const candidates = Array.from(document.querySelectorAll<HTMLElement>('button, a[href], [role="menuitem"], summary'));
  const visible = candidates.filter((el) => !el.closest('[aria-hidden="true"]'));
  return visible.find((el) => el.textContent?.trim() === text)
    ?? visible.find((el) => el.textContent?.includes(text))
    ?? visible.find((el) => el.getAttribute('aria-label')?.includes(text))
    ?? null;
}

function stubClipboard(result: 'ok' | 'fail') {
  const writeText = result === 'ok' ? async () => {} : async () => { throw new Error('Clipboard denied'); };
  Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
}

export async function runSteps(steps: Step[]): Promise<void> {
  for (const step of steps) {
    if ('wait' in step) await sleep(step.wait);
    else if ('clipboard' in step) stubClipboard(step.clipboard);
    else if ('click' in step) (await waitFor(() => byText(step.click)))?.click();
    else if ('css' in step) (await waitFor(() => document.querySelector<HTMLElement>(step.css)))?.click();
    else if ('open' in step) {
      const summary = await waitFor(() => byText(step.open));
      if (summary?.parentElement instanceof HTMLDetailsElement) summary.parentElement.open = true;
    } else if ('type' in step) {
      const input = await waitFor(() => document.querySelector<HTMLInputElement>('.pl-search input'));
      if (input) {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, step.type);
        input.dispatchEvent(new Event('input', { bubbles: true }));
      }
    }
  }
}

/** True after mount: everything here is client-only (mock clients, timers, storage). */
export function useMounted(): boolean {
  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  return mounted;
}
