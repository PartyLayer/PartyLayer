# @partylayer/testing

Offline test foundation for PartyLayer: a **mock CIP-0103 wallet provider** with
configurable failure scenarios, a **controllable transaction lifecycle**, a
**session-lifecycle harness** over the real `@partylayer/session` store, **TanStack
Query** test utilities, and **browser/e2e primitives**, so unit, integration, and
real-browser tests run with no DevNet or live-wallet dependency.

The TanStack Query utilities live in the `@partylayer/testing/query` subpath
(`@tanstack/query-core` is an optional peer) so the main entry stays
dependency-free for non-Query consumers.

## A. Mock CIP-0103 wallet: `createMockWallet(config?)`

Returns a real `CIP0103Provider`, built by wrapping a configurable in-memory
client in the repo's canonical `createProviderBridge`, with explicitly supplied
mock signature and ledger-offset evidence. The default fixture passes the local
conformance suite; this does not certify a live wallet or external standard compliance.

```ts
import { createMockWallet } from '@partylayer/testing';

const provider = createMockWallet();                 // happy path: commits with a 1220… update id
await provider.request({ method: 'connect' });        // { isConnected: true }

// connect succeeds, the ledger rejects the submission (TRANSACTION_REJECTED):
const rejecting = createMockWallet({ scenarios: { submitTransaction: 'ledgerRejected' } });
// connect succeeds, the user declines the submission (USER_REJECTED):
const declining = createMockWallet({ scenarios: { submitTransaction: 'userRejected' } });
```

By default every submission commits: the receipt carries a well-formed Canton update
id (`1220` + 64 hex digits, `mockUpdateId(commandId)`), so `client.submitTransaction`
resolves with `updateId` and `useTransactionFlow` reaches `confirmed`.

### Failure scenarios (per-method, existing error codes only)

Scenarios are toggled per method. Every named scenario maps to a code that
**already exists** in `@partylayer/provider`'s error model, no new codes are
invented. You may also pass a raw `ProviderRpcError` or a `{ code, message }`.
The last column is what the SDK reports when the scenario is set on
`submitTransaction` (a submit, `prepareExecute` or a transfer):

| scenario name | wallet code | SDK reports for a transaction |
|---|---|---|
| `userRejected` | `4001` | `USER_REJECTED`, definite. Raised at the wallet's approval, before it signs: a refusal after signing could not prove the command did not commit |
| `ledgerRejected` | `-32003` | `TRANSACTION_REJECTED`, definite: it did not commit |
| `insufficientTraffic` | `-32003`, message names traffic | `INSUFFICIENT_TRAFFIC`, definite |
| `outcomeUnknown` | `-32002` | `SUBMISSION_OUTCOME_UNKNOWN`: it may still commit |
| `transactionTimeout` | `-32603` (timeout data) | `SUBMISSION_OUTCOME_UNKNOWN` |
| `synchronizerError` | `4901` | `SUBMISSION_OUTCOME_UNKNOWN`: a disconnect after sending proves nothing |
| `genericError` | `-32603` | `SUBMISSION_OUTCOME_UNKNOWN` |

On a method that sends no transaction (`connect`, `signMessage`, `ledgerApi`) the
same codes surface as `USER_REJECTED`, `TRANSACTION_REJECTED`, `INSUFFICIENT_TRAFFIC`
or `TRANSPORT_ERROR`.

`createMockWalletClient(config?)` exposes the underlying `BridgeableClient` as
an extension point for advanced wrapping/inspection.

## B. Simulated transaction lifecycle: `createTransactionLifecycle(config?)`

A controllable lifecycle with phase flags
`isPreparing → isSubmitting → isConfirming → isFinalized` plus a `failed`
terminal, emitting the same CIP-0103 `txChanged` events the real provider does.

```ts
import { createTransactionLifecycle } from '@partylayer/testing';

// manual stepping, deterministic, phase by phase
const lc = createTransactionLifecycle({ commandId: 'cmd-1' });
lc.on('txChanged', (e) => console.log(e.status));
lc.advance();   // → 'preparing'  emits { status: 'pending' }
lc.advance();   // → 'submitting' emits { status: 'signed', payload }
lc.advance();   // → 'confirming' (no CIP-0103 event, see below)
lc.advance();   // → 'finalized'  emits { status: 'executed', payload }
// or lc.fail() at any point → emits { status: 'failed' }

// auto mode, fake-timer friendly
const auto = createTransactionLifecycle({ delays: { preparing: 10, finalized: 50 } });
await auto.start();   // walks every phase using the delays
```

Phase → `txChanged.status`: `preparing→pending`, `submitting→signed`,
`confirming→`(none)`, `finalized→executed`, `failed→failed`. CIP-0103 has no
"confirming" status (the union goes signed → executed); `isConfirming` is the
post-signed waiting flag the session layer surfaces.

## C. Offline helpers

```ts
import { createMockWallet, recordTxEvents, connectMock } from '@partylayer/testing';

const provider = createMockWallet();
const rec = recordTxEvents(provider);                 // collect txChanged
await connectMock(provider);
await provider.request({ method: 'prepareExecute', params: { commands: [{ CreateCommand: { templateId: '#my-package:Main:Asset', createArguments: {} } }] } });
rec.statuses();   // ['pending', 'signed', 'executed']
rec.stop();
```

Optional `delays` use `setTimeout`, so `vi.useFakeTimers()` +
`vi.advanceTimersByTimeAsync()` give tests full control over time.

## D. Session-lifecycle harness: `createSessionHarness(config?)`

Drives a **real** `@partylayer/session` store through a controllable provider, so
each scenario exercises the store's own machinery (no synthetic shortcuts).

```ts
import { createSessionHarness } from '@partylayer/testing';
import { vi } from 'vitest';

vi.useFakeTimers();
const h = createSessionHarness({ ttlMs: 30_000, onReauthRequired, advanceTimers: vi.advanceTimersByTimeAsync });
await h.connect();
await h.expire();             // advances the store's REAL expiry timer → session:expired
h.switchParty('party::b');    // real accountsChanged → party:changed
h.dropConnection();           // real statusChanged(false) → transient reconnect
const tabB = h.openTab();     // a 2nd store sharing the broadcast hub (multi-tab)
h.destroy(); tabB.destroy();  // per-harness teardown (children are separate)
```

`expire()` advances the store's real `setTimeout`-based expiry, it never emits a
fake `session:expired`, so pass `advanceTimers` (e.g. `vi.advanceTimersByTimeAsync`)
and install fake timers.

## E. Offline composition: `createOfflineHarness({ wallet?, session? })`

Wires a mock wallet to a real session store, fully offline:

```ts
import { createOfflineHarness } from '@partylayer/testing';
const { provider, store, destroy } = createOfflineHarness({ wallet: { partyId: 'party::a' } });
```

## F. TanStack Query utilities: `@partylayer/testing/query`

```ts
import {
  createTestQueryClient, getQueryState, expectInvalidated, trackOptimisticRollback, createQueryHarness,
} from '@partylayer/testing/query';

const qc = createTestQueryClient();                     // no retries, gcTime 0
const t = trackOptimisticRollback<number>(qc, ['count']);
t.apply(99); /* assert */ t.rollback(); /* assert restore */
const h = createQueryHarness({ wallet, session, query }); // offline harness + QueryClient
```

## G. Plug the mock into your app: `announceMockWallet()`

`announceMockWallet(config?)` installs the mock as an in-page wallet that announces
itself over CIP-0103 discovery (`canton:requestProvider` → `canton:announceProvider`)
and answers over the extension message channel, exactly as a browser-extension
wallet does. `PartyLayerKit` and `createPartyLayer()` find it with no adapter code:
the picker lists **Mock Wallet** as `browser:ext:mock` (`id` changes it), with the
`ledgerApi` capability. It takes every `createMockWallet` option. It needs a
`window`: a browser, or a jsdom test.

```ts
import { createPartyLayer } from '@partylayer/sdk';
import { announceMockWallet } from '@partylayer/testing';

const mock = announceMockWallet({ scenarios: { submitTransaction: 'ledgerRejected' } });
const client = createPartyLayer({ network: 'devnet', app: { name: 'My dApp' } });
await client.connect({ walletId: mock.walletId }); // or pick it in the ConnectButton
mock.dispose();
```

## H. Browser / e2e primitives

Framework-agnostic script strings (no Playwright dependency) for a real-browser
smoke, injected via Playwright's `page.addInitScript` / `page.evaluate`:
`mockWalletInjectionScript()` installs the same announcing mock wallet before the
page loads (it commits with a `1220…` update id and answers `ledgerApi`), and
`idbEntryCountScript(db)` / `sessionKeyDbName(origin)` check encrypted session
storage.

```ts
await page.addInitScript({ content: mockWalletInjectionScript() });
// the app's picker now lists "Mock Wallet" (browser:ext:mock)
```

Options: `walletId`, `name`, `partyId`, `networkId`; `connected: true` starts the
wallet connected; `persist: true` keeps its connection across reloads and tabs of
the origin (in `localStorage`), as an extension does, so a reload or second-tab
restore test works; `scenarios` fails chosen methods (`connect`, `disconnect`,
`signMessage`, `submitTransaction`, `ledgerApi`) with a preset name such as
`'userRejected'` or `'outcomeUnknown'`.

```ts
await page.addInitScript({
  content: mockWalletInjectionScript({ persist: true, scenarios: { submitTransaction: 'outcomeUnknown' } }),
});
```
