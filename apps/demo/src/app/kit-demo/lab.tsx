'use client';

/**
 * The Actions lab: real requests through the session the Live button opens.
 * Every card names the capability it needs, reads it from the connected
 * session (the capabilities the SDK connected with, from the wallet's registry
 * entry), and stays disabled with the reason when the wallet does not declare
 * it. Results and errors are the wallet's own answers, with the error code;
 * the client's events land in the dock's Events log. Nothing runs without a
 * connection, and nothing here is staged.
 */
import dynamic from 'next/dynamic';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import {
  TokenBalances, formatPartyId, useClientSession, useDisconnect, useLedgerApi, usePartyLayer, useSignMessage, useWallets,
} from '@partylayer/react';
import type { AnyTokenHoldingRef } from '@partylayer/core';
import { readLedgerOffset } from '@partylayer/sdk';
import type { DemoNetworkControl } from '../components/DemoNetworkSelector';
import { registryIconUrl } from '../../lib/registry-icon';
import { holdingsRequest, parseHoldingsSnapshot, type CantonCoinNetwork } from '../../lib/canton-coin-transfer';
import { CopyIcon, useCopy } from './playground';
import l from './lab.module.css';

// The transfer test is the same component as /kit-demo/transfer/[network],
// loaded only when a reader starts it.
const TransferPanel = dynamic(() => import('./transfer/transfer-lab').then((m) => m.TransferPanel), {
  ssr: false,
  loading: () => <p className={l.note} role="status">Loading the transfer test…</p>,
});

type Gate = { ok: true } | { ok: false; reason: string };

function useConnected() {
  const session = useClientSession();
  const { wallets } = useWallets();
  const wallet = session ? wallets.find((w) => String(w.walletId) === String(session.walletId)) : undefined;
  const caps = new Set<string>(session ? (session.capabilitiesSnapshot as readonly string[]) : []);
  const name = wallet?.name ?? (session ? String(session.walletId) : '');
  return { session, wallet, caps, name };
}

function gateFor(c: ReturnType<typeof useConnected>, needs: string | null, why = 'so the SDK would refuse the call.'): Gate {
  if (!c.session) return { ok: false, reason: 'Connect a wallet with the Live button to run this.' };
  if (needs && !c.caps.has(needs)) return { ok: false, reason: `${c.name} does not declare ${needs} for this session, ${why}` };
  return { ok: true };
}

function errorCode(e: unknown): string | null {
  const code = (e as { code?: unknown } | null)?.code;
  return typeof code === 'string' || typeof code === 'number' ? String(code) : null;
}

/** An error as the wallet or SDK reported it: the code, then the message. */
function ErrorResult({ error }: { error: unknown }) {
  const code = errorCode(error);
  const message = error instanceof Error ? error.message : String(error);
  return (
    <div className={l.result} data-tone="error" role="alert">
      <span className={l.resultLabel}>Error{code ? <> <code className={l.code}>{code}</code></> : null}</span>
      <span className={l.resultValue}>{message}</span>
    </div>
  );
}

/** The code for one card. Rendered only while open, so its text never doubles a result on the page. */
function Snippet({ code }: { code: string }) {
  const [copied, copy] = useCopy();
  const [open, setOpen] = useState(false);
  return (
    <details className={l.snippet} onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary>Show the code</summary>
      {open && (
        <div className={l.snippetBody}>
          <code tabIndex={0} aria-label="Code for this action">{code}</code>
          <button type="button" className={l.snippetCopy} onClick={() => copy(code)} aria-label={copied ? 'Code copied' : 'Copy this code'}>
            <CopyIcon done={copied} />
          </button>
        </div>
      )}
    </details>
  );
}

/** `span`: "two" spans two of three columns, "full" the whole row. */
type Span = 'two' | 'full';

function Card({ title, api, needs, gate, snippet, span, children, label, footer, fillOnTwo, showsOwnGate }: {
  title: string; api: string; needs: string | null; gate: Gate; snippet: string; span?: Span; children?: ReactNode; label?: string; footer?: ReactNode;
  /** Fills its row when the grid has two columns, so no row is left half empty. */
  fillOnTwo?: boolean;
  /** The card renders its own reason in place, beside content that stays useful. */
  showsOwnGate?: boolean;
}) {
  const c = useConnected();
  const declared = needs && c.session ? c.caps.has(needs) : null;
  return (
    <section className={l.card} data-span={span} data-fill2={fillOnTwo || undefined} data-off={!gate.ok || undefined} aria-label={label ?? title}>
      <header className={l.cardHead}>
        <h3 className={l.cardTitle}>{title}</h3>
        <code className={l.api}>{api}</code>
      </header>
      <div className={l.needs}>
        <span className={l.needsLabel}>Needs</span>
        {needs ? <code className={l.cap} data-state={declared === null ? undefined : declared ? 'yes' : 'no'}>{needs}</code>
          : <span className={l.capNone}>a connected session</span>}
        {declared === true && <span className={l.capNote}>declared by {c.name}</span>}
        {declared === false && <span className={l.capNote}>not declared by {c.name}</span>}
      </div>
      {gate.ok || showsOwnGate ? children : <p className={l.reason}>{gate.reason}</p>}
      {footer}
      <Snippet code={snippet} />
    </section>
  );
}

// ─── Cards ──────────────────────────────────────────────────────────────────

function SessionCard() {
  const c = useConnected();
  const { disconnect, isDisconnecting } = useDisconnect();
  const [copied, copy] = useCopy();
  const s = c.session;
  const logo = c.wallet?.icons?.sm ? registryIconUrl(c.wallet.icons.sm) : null;
  return (
    <section className={l.card} data-span="two" aria-labelledby="kd-session">
      <header className={l.cardHead}>
        <h3 id="kd-session" className={l.cardTitle}>{s ? 'Active Session' : 'Session'}</h3>
        <code className={l.api}>useClientSession()</code>
      </header>
      {s ? (
        <div className={l.session}>
          <div className={l.walletRow}>
            {logo ? <img className={l.walletLogo} src={logo} alt="" width={36} height={36} /> : <span className={l.walletLogo} aria-hidden="true" />}
            <div className={l.walletText}>
              <span className={l.walletName}>{c.name}</span>
              <span className={l.walletMeta}>{formatPartyId(String(s.partyId)).short}</span>
            </div>
            <div className={l.sessionActions}>
              <button type="button" className={l.btn} onClick={() => copy(String(s.partyId))}>
                <CopyIcon done={copied} /><span>{copied ? 'Copied' : 'Copy party ID'}</span>
              </button>
              <button type="button" className={l.btn} onClick={() => void disconnect()} disabled={isDisconnecting}>End session</button>
              <span className={l.srOnly} role="status">{copied ? 'Party ID copied' : ''}</span>
            </div>
          </div>
          <dl className={l.facts}>
            <div><dt>Party ID</dt><dd className={l.mono}>{String(s.partyId)}</dd></div>
            <div><dt>Wallet</dt><dd>{String(s.walletId)}</dd></div>
            <div><dt>Session ID</dt><dd className={l.mono}>{String(s.sessionId)}</dd></div>
            <div><dt>Network</dt><dd>{s.network || 'devnet'}</dd></div>
          </dl>
          <div className={l.capsRow}>
            <span className={l.needsLabel}>Session capabilities</span>
            <ul className={l.capList} aria-label="Capabilities this session declares">
              {[...c.caps].sort().map((cap) => <li key={cap}><code className={l.cap} data-state="yes">{cap}</code></li>)}
            </ul>
          </div>
        </div>
      ) : (
        <div className={l.connect}>
          <p className={l.empty}>Connect a wallet to start your session</p>
          <p className={l.note}>Use the Live button in the studio above. Each card here shows what it needs from the wallet before you try it; nothing runs until you connect.</p>
          <a className={l.calloutLink} href="#kd-live">Go to the Live button</a>
        </div>
      )}
    </section>
  );
}

const SIGN_SNIPPET = `import { useSignMessage } from '@partylayer/react';

const { signMessage, isSigning, error } = useSignMessage();
const signed = await signMessage({ message: 'Hello Canton from PartyLayerKit!' });
// signed?.signature, or null with \`error\` set`;

function SignCard() {
  const c = useConnected();
  const gate = gateFor(c, 'signMessage');
  const { signMessage, isSigning, error } = useSignMessage();
  const [result, setResult] = useState<string | null>(null);
  const sign = async () => {
    setResult(null);
    const r = await signMessage({ message: 'Hello Canton from PartyLayerKit!' });
    if (r) setResult(String(r.signature));
  };
  return (
    <Card title="Sign Message" api="useSignMessage()" needs="signMessage" gate={gate} snippet={SIGN_SNIPPET}>
      <p className={l.note}>Your wallet shows the message and asks you to approve it.</p>
      <button type="button" className={l.primary} onClick={sign} disabled={isSigning}>
        {isSigning ? 'Signing…' : 'Sign "Hello Canton"'}
      </button>
      {result && (
        <div className={l.result} data-tone="ok">
          <span className={l.resultLabel}>Signature</span>
          <span className={l.resultValue}>{result}</span>
        </div>
      )}
      {error && <ErrorResult error={error} />}
    </Card>
  );
}

const LEDGER_SNIPPET = `import { useLedgerApi } from '@partylayer/react';
import { readLedgerOffset } from '@partylayer/sdk';

const { ledgerApi } = useLedgerApi();
const result = await ledgerApi({ requestMethod: 'GET', resource: '/v2/state/ledger-end' });
const offset = result ? readLedgerOffset(result.response) : null;`;

function LedgerCard() {
  const c = useConnected();
  const gate = gateFor(c, 'ledgerApi');
  const { ledgerApi, isLoading, error } = useLedgerApi();
  const [offset, setOffset] = useState<number | null>(null);
  const [parseError, setParseError] = useState<unknown>(null);
  const read = async () => {
    setOffset(null);
    setParseError(null);
    const r = await ledgerApi({ requestMethod: 'GET', resource: '/v2/state/ledger-end' });
    if (!r) return;
    try { setOffset(readLedgerOffset(r.response)); } catch (e) { setParseError(e); }
  };
  return (
    <Card title="Ledger API read" api="useLedgerApi()" needs="ledgerApi" gate={gate} snippet={LEDGER_SNIPPET}>
      <p className={l.note}>Reads the ledger end through the wallet. A read, nothing is sent.</p>
      <button type="button" className={l.primary} onClick={read} disabled={isLoading}>
        {isLoading ? 'Reading…' : 'Read /v2/state/ledger-end'}
      </button>
      {offset !== null && (
        <div className={l.result} data-tone="ok">
          <span className={l.resultLabel}>Ledger end offset</span>
          <span className={l.resultValue}>{offset}</span>
        </div>
      )}
      {(error || parseError) ? <ErrorResult error={error ?? parseError} /> : null}
    </Card>
  );
}

const BRIDGE_SNIPPET = `import { usePartyLayer } from '@partylayer/react';

const client = usePartyLayer();
const status = await client.asProvider().request({ method: 'status' });`;

function BridgeCard() {
  const c = useConnected();
  const gate = gateFor(c, null);
  const client = usePartyLayer();
  const [out, setOut] = useState<string | null>(null);
  const [failure, setFailure] = useState<unknown>(null);
  const [loading, setLoading] = useState(false);
  const query = async () => {
    setLoading(true);
    setOut(null);
    setFailure(null);
    try {
      const provider = (client as unknown as { asProvider: () => { request: (a: { method: string }) => Promise<unknown> } }).asProvider();
      setOut(JSON.stringify(await provider.request({ method: 'status' }), null, 2));
    } catch (err) {
      setFailure(err);
    } finally {
      setLoading(false);
    }
  };
  return (
    <Card title="CIP-0103 Bridge" api="client.asProvider()" needs={null} gate={gate} snippet={BRIDGE_SNIPPET} fillOnTwo>
      <p className={l.note}>Asks the provider for its status, the way a CIP-0103 dApp would.</p>
      <button type="button" className={l.secondary} onClick={query} disabled={loading}>
        {loading ? 'Querying…' : 'Query provider.request("status")'}
      </button>
      {out && (
        <div className={l.result}>
          <span className={l.resultLabel}>Response</span>
          <pre className={l.pre} tabIndex={0} aria-label="Provider status response">{out}</pre>
        </div>
      )}
      {failure ? <ErrorResult error={failure} /> : null}
    </Card>
  );
}

const HOLDINGS_SNIPPET = `import { TokenBalances, useLedgerApi } from '@partylayer/react';
import { readLedgerOffset } from '@partylayer/sdk';

const { ledgerApi } = useLedgerApi();
const end = await ledgerApi({ requestMethod: 'GET', resource: '/v2/state/ledger-end' });
const acs = await ledgerApi({
  requestMethod: 'POST', resource: '/v2/state/active-contracts', query: { limit: 1000 },
  body: {
    activeAtOffset: readLedgerOffset(end!.response),
    eventFormat: { verbose: false, filtersByParty: { [partyId]: { cumulative: [{ identifierFilter: {
      InterfaceFilter: { value: {
        interfaceId: '#splice-api-token-holding-v1:Splice.Api.Token.HoldingV1:Holding',
        includeInterfaceView: true,
      } },
    } }] } } },
  },
});
// Map each row's Holding view to { cid, holding }, then:
<TokenBalances owner={partyId} holdings={holdings} />`;

function HoldingsCard() {
  const c = useConnected();
  const gate = gateFor(c, 'ledgerApi', 'so there is no ledger read path to ask.');
  const { ledgerApi, isLoading, error } = useLedgerApi();
  const [holdings, setHoldings] = useState<AnyTokenHoldingRef[] | null>(null);
  const [parseError, setParseError] = useState<Error | null>(null);
  const sessionId = c.session?.sessionId;
  useEffect(() => { setHoldings(null); setParseError(null); }, [sessionId]);
  const read = async () => {
    const s = c.session;
    if (!s) return;
    setHoldings(null);
    setParseError(null);
    const party = String(s.partyId);
    try {
      const end = await ledgerApi({ requestMethod: 'GET', resource: '/v2/state/ledger-end' });
      if (!end) return;
      const acs = await ledgerApi(holdingsRequest(party, readLedgerOffset(end.response)));
      if (!acs) return;
      setHoldings(parseHoldingsSnapshot(acs, party));
    } catch (e) {
      setParseError(e instanceof Error ? e : new Error(String(e)));
    }
  };
  const failure = error ?? parseError;
  return (
    <Card title="Token holdings" api="useLedgerApi() + TokenBalances" needs="ledgerApi" gate={gate} snippet={HOLDINGS_SNIPPET} fillOnTwo>
      <p className={l.note}>Reads the party’s token standard holdings through the wallet’s Ledger API. A read, nothing is sent.</p>
      <button type="button" className={l.secondary} onClick={read} disabled={isLoading}>
        {isLoading ? 'Reading…' : 'Read holdings'}
      </button>
      {holdings && c.session && (
        <div className={l.balances}>
          <TokenBalances owner={String(c.session.partyId)} holdings={holdings} />
        </div>
      )}
      {failure ? <ErrorResult error={failure} /> : null}
    </Card>
  );
}

const TRANSFER_SNIPPET = `import { TransferForm } from '@partylayer/react/operations';
import { useTransactionFlow } from '@partylayer/react';

// Review, approve in the wallet, then confirm on the ledger.
const flow = useTransactionFlow({ confirm, blockWhileUnknown: true });
<TransferForm networkId="canton:da-devnet" instrumentId={instrument}
  tokenName="Devnet Canton Coin" prepare={prepare} confirm={confirm} blockWhileUnknown />`;

function TransferCard({ control }: { control: DemoNetworkControl }) {
  const c = useConnected();
  const { network, networkLabel } = control;
  const [started, setStarted] = useState(false);
  const sessionId = c.session?.sessionId;
  useEffect(() => setStarted(false), [sessionId]);
  const mainnet = network === 'mainnet';
  const gate: Gate = mainnet
    ? { ok: false, reason: 'Mainnet transfers move real Canton Coin. This lab does not start them; it runs the test on Devnet and Testnet only.' }
    : gateFor(c, 'submitTransaction', 'so the transfer could not be submitted.');
  return (
    <Card title={`${networkLabel} transfer test`} label="Transfer test" api="TransferForm" needs="submitTransaction" span="full"
      snippet={TRANSFER_SNIPPET} gate={gate} showsOwnGate
      footer={mainnet ? null : <a className={l.link} href={`/kit-demo/transfer/${network}`}>Open {networkLabel} transfer test</a>}>
      <div className={l.transferGrid}>
        <div className={l.transferBrief}>
          <dl className={l.terms}>
            <div><dt>Amount</dt><dd>Up to 1 CC of {networkLabel} Canton Coin</dd></div>
            <div><dt>Recipient</dt><dd>The party ID of a second wallet you control</dd></div>
            <div><dt>Funds</dt><dd>{mainnet ? 'Real Canton Coin' : network === 'testnet' ? 'Testnet test funds' : 'Devnet test funds'}</dd></div>
          </dl>
          <ol className={l.steps}>
            <li>Connect a funded {networkLabel} wallet that declares <code>submitTransaction</code>.</li>
            <li>Enter the recipient and the amount, then review the transfer.</li>
            <li>Approve it in your wallet. Nothing is sent before you approve.</li>
            <li>The test checks the result on the ledger; each status change appears in Transaction status.</li>
          </ol>
        </div>
        <div className={l.transferRun}>
          {!gate.ok ? <p className={l.reason}>{gate.reason}</p>
            : started ? <div className={l.transfer}><TransferPanel network={network as CantonCoinNetwork} /></div>
              : (
                <>
                  <p className={l.note}>{networkLabel} Scan receives the details needed to prepare the command. Keep this page open until the ledger result arrives.</p>
                  <button type="button" className={l.primary} onClick={() => setStarted(true)}>Start the {networkLabel} transfer test</button>
                </>
              )}
        </div>
      </div>
    </Card>
  );
}

const TIMELINE_SNIPPET = `import { usePartyLayer } from '@partylayer/react';

const client = usePartyLayer();
useEffect(() => client.on('tx:status', (event) => {
  // event.status, event.commandId, event.txId
}), [client]);`;

interface TxEntry { id: number; at: number; status: string; commandId?: string; txId?: string }

function TimelineCard() {
  const c = useConnected();
  const gate = gateFor(c, null);
  const client = usePartyLayer();
  const [entries, setEntries] = useState<TxEntry[]>([]);
  const next = useRef(1);
  useEffect(() => client.on('tx:status', (event) => {
    const e = event as { status?: unknown; commandId?: unknown; txId?: unknown };
    setEntries((list) => [{ id: next.current++, at: Date.now(), status: String(e.status ?? ''),
      commandId: e.commandId ? String(e.commandId) : undefined, txId: e.txId ? String(e.txId) : undefined }, ...list].slice(0, 50));
  }), [client]);
  return (
    <Card title="Transaction status" api="client.on('tx:status')" needs={null} gate={gate} snippet={TIMELINE_SNIPPET} span="full">
      {entries.length === 0 ? (
        <p className={l.note}>No transaction yet. The transfer test reports each status change here as the wallet sends it.</p>
      ) : (
        <ol className={l.timeline} aria-label="Transaction status events">
          {entries.map((x) => (
            <li key={x.id}>
              <time dateTime={new Date(x.at).toISOString()}>{new Date(x.at).toLocaleTimeString()}</time>
              <code>{x.status}</code>
              <span className={l.mono}>{x.commandId ?? x.txId ?? ''}</span>
            </li>
          ))}
        </ol>
      )}
    </Card>
  );
}

// ─── The lab ────────────────────────────────────────────────────────────────

export function ActionsLab({ control }: { control: DemoNetworkControl }) {
  const c = useConnected();
  return (
    <section id="actions-lab" className={l.lab} aria-labelledby="kd-lab-title">
      <div className={l.inner}>
        <header className={l.head}>
          <div>
            <h2 id="kd-lab-title" className={l.title}>Actions lab</h2>
            <p className={l.lede}>Real requests through the session you open with the Live button. Your wallet asks before anything is signed or sent; results and errors are its own answers.</p>
          </div>
          <div className={l.state} data-on={c.session ? '' : undefined}>
            {c.session ? <>Connected to <strong>{c.name}</strong> on {control.networkLabel}</> : <>Not connected</>}
          </div>
        </header>
        <div className={l.grid}>
          <SessionCard />
          <HoldingsCard />
          <TransferCard control={control} />
          <SignCard />
          <LedgerCard />
          <BridgeCard />
          <TimelineCard />
        </div>
        <p className={l.foot}>Capabilities come from the connected session, which the SDK builds from the wallet’s registry entry. They describe what the integration declares, not a certification of live results. Events from every card appear in the Events tab of the dock.</p>
      </div>
    </section>
  );
}

// ─── About ──────────────────────────────────────────────────────────────────

const ABOUT_LINKS: { href: string; label: string }[] = [
  { href: '/docs/quick-start', label: 'Quick start' },
  { href: '/docs/partylayer-kit', label: 'PartyLayerKit' },
  { href: '/docs/theming', label: 'Theming' },
  { href: '/docs/wallets', label: 'Wallets' },
  { href: '/docs/events', label: 'Events' },
];

/**
 * What the playground is, in plain prose below the tool: what it shows, which
 * network it uses, and what a real connection needs. Rendered on the server,
 * so search engines and AI agents read more than the controls' labels.
 */
export function AboutPlayground() {
  return (
    <section className={`${l.lab} ${l.about}`} aria-labelledby="kd-about-title">
      <div className={l.inner}>
        <h2 id="kd-about-title" className={l.title}>What this playground shows</h2>
        <p className={l.lede}>
          This playground runs the real <code>PartyLayerKit</code> from <code>@partylayer/react</code>. Change the theme, the
          picker layout, the wallet order, the language or the account button in the inspector, and the preview and the live
          Connect Wallet button update at once. The Code panel shows the <code>PartyLayerKit</code> props for exactly the
          options you changed, ready to paste into a React or Next.js app, or start a new app with <code>create-partylayer-app</code>.
        </p>
        <p className={l.lede}>
          The playground opens on Devnet; switch to Testnet or Mainnet in the toolbar. The wallets come from the PartyLayer
          registry for the selected network and channel. Picker states in the simulator are staged with listed wallets and
          sample outcomes; the Live button is never simulated.
        </p>
        <p className={l.lede}>
          For a real connection you need a supported Canton wallet on the selected network: a browser extension that announces
          itself over CIP-0103, such as Console Wallet or Send, or a popup or mobile wallet such as 5N Loop. Your wallet asks
          before anything is signed or sent. The Actions lab runs real requests through that session: sign a message, read the
          ledger, and on Devnet or Testnet send a test transfer of at most 1 CC.
        </p>
        <nav aria-label="Read more in the docs" className={l.readMore}>
          <span>Read more</span>
          {ABOUT_LINKS.map((x) => <a key={x.href} href={x.href} className={l.link}>{x.label}</a>)}
        </nav>
      </div>
    </section>
  );
}
