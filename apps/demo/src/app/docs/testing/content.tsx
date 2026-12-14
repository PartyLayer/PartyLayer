'use client';

import { useDocs } from '../layout';

const README = 'https://github.com/PartyLayer/PartyLayer/blob/main/packages/testing/README.md';

export default function TestingContent() {
  const { H1, H2, H3, P, Code, CodeBlock, Callout, UL, LI, A, PrevNext } = useDocs();
  return (
    <>
      <H1>Testing</H1>
      <P>
        <Code>{'@partylayer/testing'}</Code> is an offline test foundation for PartyLayer: a mock
        CIP-0103 wallet provider with configurable failure scenarios, a controllable transaction
        lifecycle, a session-lifecycle harness over the real <Code>{'@partylayer/session'}</Code> store,
        TanStack Query test utilities, and browser/e2e primitives. Unit, integration and real-browser
        tests run with no DevNet or live-wallet dependency.
      </P>

      <H2 id="install">Install</H2>
      <CodeBlock language="bash">{`npm install --save-dev @partylayer/testing`}</CodeBlock>
      <P>
        The TanStack Query utilities live in the <Code>{'@partylayer/testing/query'}</Code> subpath, where{' '}
        <Code>{'@tanstack/query-core'}</Code> is an optional peer, so the main entry stays
        dependency-free for tests that do not use Query.
      </P>

      <H2 id="mock-wallet">Mock CIP-0103 wallet</H2>
      <P>
        <Code>{'createMockWallet(config?)'}</Code> returns a real <Code>{'CIP0103Provider'}</Code>. By
        default every submission commits, and the receipt carries a well-formed Canton update id (
        <Code>{'1220'}</Code> + 64 hex digits), so <Code>{'client.submitTransaction'}</Code> resolves with{' '}
        <Code>{'updateId'}</Code> and <Code>{'useTransactionFlow'}</Code> reaches{' '}
        <Code>{'confirmed'}</Code>.
      </P>
      <CodeBlock language="ts">{`import { createMockWallet } from '@partylayer/testing';

const provider = createMockWallet();                 // happy path: commits with a 1220… update id
await provider.request({ method: 'connect' });        // { isConnected: true }

// connect succeeds, the ledger rejects the submission (TRANSACTION_REJECTED):
const rejecting = createMockWallet({ scenarios: { submitTransaction: 'ledgerRejected' } });
// connect succeeds, the user declines the submission (USER_REJECTED):
const declining = createMockWallet({ scenarios: { submitTransaction: 'userRejected' } });`}</CodeBlock>
      <Callout type="note">
        The default fixture passes the local conformance suite. This does not certify a live wallet or
        external standard compliance.
      </Callout>

      <H3 id="scenarios">Failure scenarios</H3>
      <P>
        Scenarios are set per method and map only to error codes that already exist in{' '}
        <Code>{'@partylayer/provider'}</Code>. You may also pass a raw <Code>{'ProviderRpcError'}</Code>{' '}
        or a <Code>{'{ code, message }'}</Code>. When set on <Code>{'submitTransaction'}</Code>, the SDK
        reports:
      </P>
      <UL>
        <LI><Code>{'userRejected'}</Code> (<Code>{'4001'}</Code>): <Code>{'USER_REJECTED'}</Code>, definite.</LI>
        <LI><Code>{'ledgerRejected'}</Code> (<Code>{'-32003'}</Code>): <Code>{'TRANSACTION_REJECTED'}</Code>, definite: it did not commit.</LI>
        <LI><Code>{'insufficientTraffic'}</Code> (<Code>{'-32003'}</Code>, message names traffic): <Code>{'INSUFFICIENT_TRAFFIC'}</Code>, definite.</LI>
        <LI><Code>{'outcomeUnknown'}</Code> (<Code>{'-32002'}</Code>): <Code>{'SUBMISSION_OUTCOME_UNKNOWN'}</Code>: it may still commit.</LI>
        <LI><Code>{'transactionTimeout'}</Code> (<Code>{'-32603'}</Code>, timeout data): <Code>{'SUBMISSION_OUTCOME_UNKNOWN'}</Code>.</LI>
        <LI><Code>{'synchronizerError'}</Code> (<Code>{'4901'}</Code>): <Code>{'SUBMISSION_OUTCOME_UNKNOWN'}</Code>: a disconnect after sending proves nothing.</LI>
        <LI><Code>{'genericError'}</Code> (<Code>{'-32603'}</Code>): <Code>{'SUBMISSION_OUTCOME_UNKNOWN'}</Code>.</LI>
      </UL>
      <P>
        On a method that sends no transaction (<Code>{'connect'}</Code>, <Code>{'signMessage'}</Code>,{' '}
        <Code>{'ledgerApi'}</Code>) the same codes surface as <Code>{'USER_REJECTED'}</Code>,{' '}
        <Code>{'TRANSACTION_REJECTED'}</Code>, <Code>{'INSUFFICIENT_TRAFFIC'}</Code> or{' '}
        <Code>{'TRANSPORT_ERROR'}</Code>.
      </P>

      <H2 id="transaction-lifecycle">Simulated transaction lifecycle</H2>
      <P>
        <Code>{'createTransactionLifecycle(config?)'}</Code> steps through{' '}
        <Code>{'isPreparing → isSubmitting → isConfirming → isFinalized'}</Code> plus a{' '}
        <Code>{'failed'}</Code> terminal, emitting the same CIP-0103 <Code>{'txChanged'}</Code> events the
        real provider does. CIP-0103 has no confirming status, so the confirming phase emits no event.
      </P>
      <CodeBlock language="ts">{`import { createTransactionLifecycle } from '@partylayer/testing';

// manual stepping, deterministic, phase by phase
const lc = createTransactionLifecycle({ commandId: 'cmd-1' });
lc.on('txChanged', (e) => console.log(e.status));
lc.advance();   // → 'preparing'  emits { status: 'pending' }
lc.advance();   // → 'submitting' emits { status: 'signed', payload }
lc.advance();   // → 'confirming' (no CIP-0103 event)
lc.advance();   // → 'finalized'  emits { status: 'executed', payload }
// or lc.fail() at any point → emits { status: 'failed' }

// auto mode, fake-timer friendly
const auto = createTransactionLifecycle({ delays: { preparing: 10, finalized: 50 } });
await auto.start();   // walks every phase using the delays`}</CodeBlock>
      <P>
        To record the events a provider emits, use <Code>{'recordTxEvents(provider)'}</Code> together
        with <Code>{'connectMock(provider)'}</Code>. Optional <Code>{'delays'}</Code> use{' '}
        <Code>{'setTimeout'}</Code>, so <Code>{'vi.useFakeTimers()'}</Code> +{' '}
        <Code>{'vi.advanceTimersByTimeAsync()'}</Code> give tests full control over time.
      </P>

      <H2 id="session-harness">Session-lifecycle harness</H2>
      <P>
        <Code>{'createSessionHarness(config?)'}</Code> drives a real <Code>{'@partylayer/session'}</Code>{' '}
        store through a controllable provider, so each scenario exercises the store&apos;s own machinery.
      </P>
      <CodeBlock language="ts">{`import { createSessionHarness } from '@partylayer/testing';
import { vi } from 'vitest';

vi.useFakeTimers();
const h = createSessionHarness({ ttlMs: 30_000, onReauthRequired, advanceTimers: vi.advanceTimersByTimeAsync });
await h.connect();
await h.expire();             // advances the store's REAL expiry timer → session:expired
h.switchParty('party::b');    // real accountsChanged → party:changed
h.dropConnection();           // real statusChanged(false) → transient reconnect
const tabB = h.openTab();     // a 2nd store sharing the broadcast hub (multi-tab)
h.destroy(); tabB.destroy();  // per-harness teardown (children are separate)`}</CodeBlock>
      <P>
        <Code>{'expire()'}</Code> advances the store&apos;s real expiry timer rather than emitting a fake
        event, so install fake timers and pass <Code>{'advanceTimers'}</Code>.{' '}
        <Code>{'createOfflineHarness({ wallet?, session? })'}</Code> wires a mock wallet to a real session
        store, fully offline.
      </P>

      <H2 id="query">TanStack Query utilities</H2>
      <CodeBlock language="ts">{`import {
  createTestQueryClient, getQueryState, expectInvalidated, trackOptimisticRollback, createQueryHarness,
} from '@partylayer/testing/query';

const qc = createTestQueryClient();                     // no retries, gcTime 0
const t = trackOptimisticRollback<number>(qc, ['count']);
t.apply(99); /* assert */ t.rollback(); /* assert restore */
const h = createQueryHarness({ wallet, session, query }); // offline harness + QueryClient`}</CodeBlock>

      <H2 id="announce">Plug the mock into your app</H2>
      <P>
        <Code>{'announceMockWallet(config?)'}</Code> installs the mock as an in-page wallet that announces
        itself over CIP-0103 discovery, as a browser-extension wallet does. <Code>{'PartyLayerKit'}</Code>{' '}
        and <Code>{'createPartyLayer()'}</Code> find it with no adapter code: the picker lists Mock Wallet
        as <Code>{'browser:ext:mock'}</Code>. It takes every <Code>{'createMockWallet'}</Code> option and
        needs a <Code>{'window'}</Code> (a browser, or a jsdom test).
      </P>
      <CodeBlock language="ts">{`import { createPartyLayer } from '@partylayer/sdk';
import { announceMockWallet } from '@partylayer/testing';

const mock = announceMockWallet({ scenarios: { submitTransaction: 'ledgerRejected' } });
const client = createPartyLayer({ network: 'devnet', app: { name: 'My dApp' } });
await client.connect({ walletId: mock.walletId }); // or pick it in the ConnectButton
mock.dispose();`}</CodeBlock>

      <H2 id="browser-e2e">Browser and e2e primitives</H2>
      <P>
        Framework-agnostic script strings, with no Playwright dependency, for a real-browser smoke test.{' '}
        <Code>{'mockWalletInjectionScript()'}</Code> installs the same announcing mock wallet before the
        page loads; <Code>{'idbEntryCountScript(db)'}</Code> and <Code>{'sessionKeyDbName(origin)'}</Code>{' '}
        check encrypted session storage.
      </P>
      <CodeBlock language="ts">{`await page.addInitScript({
  content: mockWalletInjectionScript({ persist: true, scenarios: { submitTransaction: 'outcomeUnknown' } }),
});`}</CodeBlock>
      <UL>
        <LI>Options: <Code>{'walletId'}</Code>, <Code>{'name'}</Code>, <Code>{'partyId'}</Code>, <Code>{'networkId'}</Code>.</LI>
        <LI><Code>{'connected: true'}</Code> starts the wallet connected.</LI>
        <LI><Code>{'persist: true'}</Code> keeps its connection across reloads and tabs of the origin (in <Code>{'localStorage'}</Code>), so a reload or second-tab restore test works.</LI>
        <LI><Code>{'scenarios'}</Code> fails chosen methods (<Code>{'connect'}</Code>, <Code>{'disconnect'}</Code>, <Code>{'signMessage'}</Code>, <Code>{'submitTransaction'}</Code>, <Code>{'ledgerApi'}</Code>) with a preset name such as <Code>{"'userRejected'"}</Code> or <Code>{"'outcomeUnknown'"}</Code>.</LI>
      </UL>

      <H2 id="reference">Full reference</H2>
      <P>
        The package README is the complete reference:{' '}
        <A href={README}>packages/testing/README.md</A>.
      </P>

      <PrevNext />
    </>
  );
}
