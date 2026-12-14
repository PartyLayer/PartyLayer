# Adapterless CIP-0103 integration: the two generic paths

PartyLayer connects dApps to Canton wallets. You do not need a PartyLayer-specific
adapter package to be one of those wallets. There are exactly two generic paths, and
every CIP-0103 wallet fits one of them. Neither puts any wallet-specific code in the
PartyLayer codebase.

The sentence that matters most, stated once and plainly: **a wallet that already ships
an adapter for the wider Canton ecosystem is done. Nothing PartyLayer-specific is
required, only a registry entry.** If that describes you, skip to
[Path B](#path-b-discovery-adapter-remote-and-popup-wallets) for how the app hands your
adapter to PartyLayer, and to [the registry entry](#the-registry-entry) for the one
piece of metadata to add.

This guide is written for a wallet team we have never met. Read it once and you should
know which path is yours, what to implement, what to put in the registry, and that you
need nothing from us.

## The two paths, and how to tell which is yours

- **Path A, announce.** The wallet lives in the page: a browser extension that
  announces itself over `canton:announceProvider`. PartyLayer discovers it and drives
  it directly. No adapter object at all.
- **Path B, discovery adapter.** The wallet is a remote service or opens a popup, so it
  is not in the page to announce. The wallet ships its own adapter, an object satisfying
  the official `ProviderAdapter` shape, and the dApp hands that object to PartyLayer,
  which wraps it. This is the path for gateways, hosted wallets, and out-of-process
  desktop and mobile apps.

Decision guide: **if the wallet lives in the page, Path A; if it is a remote service or
opens a popup, Path B.**

### Which path each wallet shape takes

| Wallet shape | Path | Why |
| --- | --- | --- |
| Browser extension | A | It runs in the page, so it announces and PartyLayer drives it with no adapter object. |
| Remote or gateway service | B | It is out of the page, so it ships an official adapter that PartyLayer includes after review. Its `detect()` returns `true` because a gateway is always reachable. |
| Mobile wallet (deep link) | A or B | A deep link is how the wallet is opened, not a third path. If the wallet presents an in-page surface, Path A; if it is reached as a remote or gateway, Path B. |
| Desktop app | usually B | Typically reached as a local gateway or service, so Path B. Path A only if it injects into the page. |

A deep link is an installation and launch detail, not an integration path. A mobile
wallet still integrates through Path A or Path B like any other wallet; the deep link is
simply how its adapter brings the wallet to the foreground.

### A checklist a wallet team can work through

1. Decide your shape from the table above. That fixes your path.
2. Implement the CIP-0103 request methods you support. The baseline is `connect`,
   `signMessage`, and `prepareExecute`; the rest are additive. The exact request and
   result shape of every method is on the
   [CIP-0103 provider reference](https://partylayer.xyz/docs/cip-0103#methods).
3. Path A: announce over `canton:announceProvider`. Path B: ship a small package that
   exports an object satisfying the official `ProviderAdapter` shape.
4. Path B only: handle the remote concerns in
   [their own section](#remote-and-gateway-wallets-the-recurring-questions), namely
   popup policy, session survival, event streams, and origin validation.
5. Add a registry entry, then open it as described in
   [Submitting your registry entry](#submitting-your-registry-entry). It is optional on
   Path A and expected on Path B, and it is metadata only, no code.
6. Verify your adapter with the conformance runner, as described in
   [Verifying your wallet](#verifying-your-wallet). Connecting through a live dApp built
   on `@partylayer/sdk` is the manual second path.
7. There is no step seven. Nothing is required from PartyLayer.

---

## Path A: announce (in-page wallets)

Discovery follows the same pattern as EIP-6963 in Ethereum, adapted to Canton.

1. The dApp dispatches a `canton:requestProvider` event on `window`.
2. Each installed wallet replies with a `canton:announceProvider` event carrying its
   metadata.
3. PartyLayer collects the replies, deduplicates by stable id, and registers one adapter
   per wallet under the provider id `browser:ext:<id>`. A wallet the catalog knows is
   listed under its catalog entry instead, unless that entry does not list the dApp's
   network: an installed extension is never hidden by the catalog.

The announce payload is:

```ts
interface AnnouncedWallet {
  id: string;       // stable provider id (the extension id)
  name?: string;    // display name shown in the wallet picker
  icon?: string;    // data: URI or URL
  target?: string;  // routing key for the extension postMessage channel
}
```

`target` is the channel the bridge talks to. When omitted it defaults to `id`, so an
announce with no explicit target still routes to the announcing wallet's own channel,
never a shared or last-one-wins slot. Because every call is scoped to that channel, a
pick in the wallet list can only ever reach the wallet that announced it. The
implementation is `GenericAnnounceAdapter` in
[`packages/sdk/src/announce-adapter.ts`](../packages/sdk/src/announce-adapter.ts).

A wallet that PartyLayer already ships a first-party adapter for (for example Console)
is mapped to that adapter by id. Every other announcing CIP-0103 wallet is driven by the
generic announce adapter, with no code on our side.

### What a Path A wallet implements

Announce over `canton:announceProvider`, and implement these CIP-0103 request methods:

- `connect`: establish the session and return the connected party.
- `signMessage`: sign an arbitrary message.
- `prepareExecute`: prepare and submit a transaction (this is what a transfer maps to).

With just these, the wallet exposes three capabilities through PartyLayer: `connect`,
`signMessage`, and `submitTransaction`. That is a complete connect-and-transact surface,
adapterless.

CIP-0103 also makes the following mandatory, so every announced wallet gets them too,
including one the catalog does not know. A registry entry can switch one off for a
wallet that does not honor it; it is never needed to switch one on.

- `ledgerApi`: proxy Canton Ledger API reads and writes through the wallet. Adds the
  `ledgerApi` capability. A query string in `resource` is sent as `query`, with keys you
  pass in `query` winning, so every wallet receives the path and its parameters
  separately. The discovery bridge does the same for a factory-form wallet (registry
  `networkHosts`). A wallet instance passed to the discovery bridge receives `resource`
  unchanged, because an adapter built on an older dapp SDK may ignore `query`.
- `status` plus `getPrimaryAccount`: used for silent session restore on reload. Adds the
  `restore` capability.
- `txChanged` event: lets the dApp observe transaction status transitions. Adds the
  `events` capability.

The session's network is the wallet's own: from `status`, the primary account, or
`getActiveNetwork`. A network the SDK cannot map is kept as reported, so the client
raises `session:networkMismatch` instead of assuming the dApp's network.

### Capability mapping reference

| PartyLayer capability | CIP-0103 method(s) it calls | Baseline |
| --- | --- | --- |
| `connect`           | `connect` (plus `getPrimaryAccount`, `status`) | yes |
| `signMessage`       | `signMessage`        | yes |
| `submitTransaction` | `prepareExecute`     | yes |
| `ledgerApi`         | `ledgerApi`          | yes, can be switched off |
| `restore`           | `status`, `getPrimaryAccount` | yes, can be switched off |
| `events`            | `txChanged`          | yes, can be switched off |

### Optional registry entry

A Path A wallet works with no registry presence at all. A small entry is additive: it
adds the wallet's name and icon to the picker and can switch off a capability the
wallet does not honor, declaratively, still with no code.

```jsonc
{
  "name": "Your Wallet",
  "icon": "https://...",
  "capabilities": { "events": true },
  "adapter": { "transport": "announce" },
  "cip0103": { "native": true }
}
```

- `adapter.transport: "announce"` routes the entry through the generic announce path.
- `cip0103.native: true` is the canonical marker that the wallet speaks CIP-0103.
- `capabilities.events: false`, `capabilities.signMessage: false`,
  `adapter.config.restore: false` or `adapter.config.ledgerApi: false` switch that
  capability off. Leaving a flag out keeps it on.
- `adapter.config.announceChannel: true` makes the SDK talk to the wallet only over the
  target channel it announced, even when the wallet also owns `window.canton`. Use it for a
  wallet whose injected object throws errors without JSON-RPC codes: over the channel, a
  failure after the wallet had a command is reported as an unknown outcome, and a submit
  the wallet never answers ends at the channel's 10-minute approval limit. Leaving it out
  keeps the provider discovery found.
- `adapter.config.pushedFailureNotFinal: true` says the wallet's pushed `failed` or
  `rejected` (`txChanged`) is not proof that a command did not commit. Use it for a wallet
  that pushes `failed` from a catch-all on any error, including after the user signed. The
  SDK then never reports such a push as the command's terminal `tx:status`: the call's own
  answer decides, and anything short of a refusal, a -32003 or a committed receipt is an
  unknown outcome to confirm on the ledger.

---

## Path B: discovery adapter (remote and popup wallets)

This is the path for a wallet that is not in the page to announce: a gateway, a hosted
wallet, a popup, a desktop or mobile app reached out of process. It carries equal weight
with Path A and is the right path for a large class of wallets.

### What the wallet ships

The wallet ships a small package that exports an object satisfying the official
`ProviderAdapter` shape from `@canton-network/core-wallet-discovery` (current release
1.8.0). There is no PartyLayer-specific package. Any standards-compliant Canton adapter
inherits this path, because PartyLayer matches the shape structurally rather than
importing any `@canton-network` package. The generic host is
`GenericDiscoveryAdapter` in
[`packages/sdk/src/discovery-adapter.ts`](../packages/sdk/src/discovery-adapter.ts); it
delegates every call to the provider your adapter returns.

### The ProviderAdapter members

Taken from the official interface, with what each member is for:

- `providerId`: stable id for the wallet. Aligns with the registry entry's `id`.
- `name`, `icon`: display in the wallet picker.
- `type`: one of `browser`, `desktop`, `mobile`, `remote`.
- `getInfo(): WalletInfo`: wallet metadata for the picker, including capabilities and the
  popup-policy flag described [below](#popup-policy).
- `detect(): Promise<boolean>`: whether the wallet is currently available. A gateway
  always returns `true`; an extension probes for itself.
- `provider(): Provider<DappRpcTypes>`: returns the provider that carries the RPC. A
  remote adapter may return a provider that bridges the remote API to the dApp API
  surface. The caller invokes `provider.request({ method: 'connect' })` and, later,
  `disconnect`.
- `teardown(): void`: clean up adapter-specific resources, for example closing popup
  windows. Called after disconnect; it does not itself call disconnect on the provider.
- `restore?(): Promise<Provider<DappRpcTypes> | null>`: optional. Attempt to reinstate a
  previous session, returning a ready-to-use provider or `null`. See
  [session survival](#session-survival) for how PartyLayer's bridge treats this.
- `requestTransfer?(intent, { partyId, network })`: optional, and a PartyLayer hook rather
  than part of the official interface, because CIP-0103 has no transfer-intent method. A
  wallet that can build, show, sign and execute a transfer from an intent implements it;
  the bridge then offers `client.requestTransfer` and the `transfer` capability, and
  offers neither without it. The hook receives only the allowlisted intent fields and the
  session's party and network. Resolve with the ledger `updateId` and the `commandId`
  when known: only a Canton `1220…` update id is reported as committed, anything less is
  an unknown outcome. Reject with 4001 for the user's refusal and -32003 for a definite
  ledger rejection; any other failure after the wallet had the request is an unknown
  outcome. Never retry inside the hook.

The bridge reports `restore` for the factory form and for an adapter with its own
`restore`, `events` only when the registry entry declares `capabilities.events: true`,
and `transfer` only with the hook above. When the wallet's primary account reports
`hasPreapproval` or `utilityPreapprovalAdmins`, the session carries them; the announce
bridge does the same. Absent values stay absent.

### The provider shape, which is the crux

`Provider` has exactly four members:

- `request(args)`: the one you write. It dispatches an RPC call to the wallet.
- `on(event, listener)`, `emit(event, ...args)`, `removeListener(event, listener)`: event
  handling.

The official provider package ships an `AbstractProvider` base class that implements the
three event methods, so an implementer writes only `request`. A minimal remote adapter is
therefore short:

```ts
import { AbstractProvider } from '@canton-network/core-splice-provider';
import type { ProviderAdapter } from '@canton-network/core-wallet-discovery';
import type { RpcTypes as DappRpcTypes } from '@canton-network/core-wallet-dapp-rpc-client';
import type { RequestArgs } from '@canton-network/core-types';

// Only request() is yours. on/emit/removeListener come from AbstractProvider.
class WalletXProvider extends AbstractProvider<DappRpcTypes> {
  async request<M extends keyof DappRpcTypes>(
    args: RequestArgs<DappRpcTypes, M>,
  ): Promise<DappRpcTypes[M]['result']> {
    // Dispatch args to the wallet's own RPC (gateway call, popup postMessage, ...)
    // and return the CIP-0103 result. Reaching the gateway, opening and validating the
    // popup, and persisting the session are the wallet's business, not PartyLayer's.
    throw new Error('send args to your wallet transport and return its result');
  }
}

// The object the wallet ships and the app hands to PartyLayer.
export const walletXAdapter: ProviderAdapter = {
  providerId: 'walletx',
  name: 'Wallet X',
  type: 'remote',
  icon: 'https://walletx.example/icon.svg',
  getInfo() {
    return { providerId: 'walletx', name: 'Wallet X', type: 'remote' };
  },
  detect() {
    return Promise.resolve(true); // a gateway is always reachable
  },
  provider() {
    return new WalletXProvider();
  },
  teardown() {
    // close the popup window this adapter opened
  },
  restore() {
    return Promise.resolve(null); // reinstate a saved session, or null
  },
};
```

The four imports resolve against the published `@canton-network` packages
(`core-splice-provider`, `core-wallet-discovery`, `core-wallet-dapp-rpc-client`, and
`core-types`); `DappRpcTypes` is the `RpcTypes` request-and-result map re-exported under
that name. Copy the block into a `.ts` file and it typechecks as is.

Everything inside `request`, and how the adapter reaches its gateway, opens and validates
its popup, and persists a session, is the wallet's own business. PartyLayer only ever
calls `request(args)`.

### How the dApp wires it

Supported, reviewed official SDKs are included in PartyLayer's default catalog. A dApp
sets its network and channel; no wallet-specific import or installation is required.
New Path B SDKs enter that catalog through a reviewed, pinned SDK dependency and lazy loader,
not an executable package name fetched from registry metadata.

OneSwap uses an independently implemented hosted protocol profile inside the same
SDK because its current vendor package requires an older, incompatible Core peer.
The vendor package is pinned only for development interoperability tests. It uses
the same generic bridge and needs no separate PartyLayer wallet package. See the
[compatibility matrix](wallet-cip0103-matrix.md).

For an advanced custom integration before catalog inclusion, the dApp can pass your adapter
instance explicitly. This replaces the defaults; `additionalAdapters` extends them instead:

```ts
import { createPartyLayer } from '@partylayer/sdk';
import { walletXAdapter } from '@walletx/dapp-sdk';

const pl = createPartyLayer({
  network: 'devnet',
  app: { name: 'My dApp' },
  adapters: [walletXAdapter], // wrapped by the generic discovery bridge
});
```

There are two supply forms. An instance with a host baked in at construction is used as
is. A factory form, `create(host)`, lets the SDK build the adapter with the host resolved
from the registry entry's `adapter.networkHosts` for the active network, which is how a
single registry entry serves devnet, testnet, and mainnet.

### The registry entry

For a discovery-adapter wallet the registry entry is expected, because it tells the dApp
which package to load and which host to use per network. Walley is the live example in
the stable registry (shown here as an example, not as the subject of this guide):

```jsonc
{
  "id": "walley",
  "name": "Walley",
  "adapter": {
    "type": "@k2flabs/walley-dapp-sdk",
    "transport": "discovery-adapter",
    "config": { "providerId": "walley" },
    "networkHosts": {
      "devnet": "https://dev.walley.cc",
      "testnet": "https://staging.walley.cc",
      "mainnet": "https://walley.cc"
    }
  },
  "cip0103": { "native": true }
}
```

- `adapter.type` names the wallet's own published package, not a PartyLayer package.
- `adapter.transport: "discovery-adapter"` routes the entry through the generic host.
- `adapter.networkHosts` supplies the per-network host for the factory form. It also
  decides network support: a factory-form wallet is offered on a network, including one
  of the entry's `additionalNetworks`, only when it has a host for it.

Walley's registry description states, in as many words, that there is no
PartyLayer-specific adapter package: it is bridged through its own
`@k2flabs/walley-dapp-sdk` adapter. That package (published at 1.1.0) depends on the
official discovery and provider packages, `@canton-network/core-wallet-discovery` and
`@canton-network/core-splice-provider`, and nothing from PartyLayer.

---

## Remote and gateway wallets: the recurring questions

Path B wallets share a set of concerns that in-page wallets do not. They are answered
factually here so a wallet team does not have to ask.

### Session survival

A page reload tears down the provider. The official `ProviderAdapter.restore` member
exists for this: a wallet reinstates a previous session, for example from `localStorage`,
and returns a ready-to-use provider or `null`.

PartyLayer's generic discovery bridge calls your `restore` on reload. The SDK revives its
persisted session record, validates it against the configured network, then asks the
official adapter to restore; when `restore` returns a live provider the bridge adopts it,
so the first request after the reload uses the restored session and succeeds. So put your
restoration logic in `restore`, as the official interface intends: read your session from
your own storage and return the live provider.

One constraint: `restore` runs on the reload path, outside any user gesture, so keep it
gesture-free, a storage read rather than a popup. If a wallet genuinely needs a fresh
interaction to reconnect, it falls back to a fresh connect.

The bridge silently probes the primary account and checks it against the saved party.
An expired restore, unavailable provider, or different account requires reconnection.
A provider without an adapter `restore` can still survive reload if its own persistence
passes that same live probe. A saved PartyLayer record alone never proves a live connection.

### Popup policy

A wallet declares `reuseGlobalWalletPopup` on its `WalletInfo`. When set, the wallet
picker keeps its global popup open after the user picks, so the wallet can reuse it for
asynchronous navigations. The documented case for this is an HTTP wallet gateway; it is
not used for synchronous dApp-API wallets even when `type` is `remote`.

The practical constraint is the browser's user-gesture requirement: a popup opens only
from the synchronous call stack of a user action. PartyLayer's connect path is built to
reach the wallet's `provider()` and the popup with no awaits in front of it, so the popup
survives the gesture. Your adapter must not insert an `await` before it opens the popup,
or the browser will block it.

The bridge applies the same window rules to every factory-form wallet it reaches, so a
wallet needs no PartyLayer-specific code for them:

- **A blocked window is `POPUP_BLOCKED`**, never the vendor's own rejection. Retry from a
  new click.
- **A login window closed before approval ends the attempt** as `USER_REJECTED` after a
  400 ms grace, instead of holding the picker until the vendor's own timeout. An approval
  message from that window (`SPLICE_WALLET_IDP_AUTH_SUCCESS`, or a JSON-RPC answer with a
  `result`) keeps the attempt alive. Only messages from the wallet's own host in
  `adapter.networkHosts` count.
- **A connect that is cancelled, times out or fails closes the window it opened**, so
  nothing can be approved there after the dApp gave up.
- **A transaction window that closes never makes a definite failure.** If the wallet
  reports its window closed, the submit is `SUBMISSION_OUTCOME_UNKNOWN`: confirm it on the
  ledger and do not resubmit. A refusal (4001) after the window posted its transaction
  approval is `SUBMISSION_OUTCOME_UNKNOWN` too; only a -32003 stays definite.

The closed-window rule is on by default. A wallet that approves outside its window (over
its own socket, or from another origin such as an auth subdomain) and may close the
window itself after approval would see a successful connect end as `USER_REJECTED`. For
such a wallet, turn the rule off on the factory you pass in `adapters`:

```ts
import { createPartyLayer, configureWindowRules } from '@partylayer/sdk';

const client = createPartyLayer({
  network: 'devnet',
  app: { name: 'My dApp' },
  adapters: [configureWindowRules(factory, { closedWindow: false })],
});
```

`POPUP_BLOCKED` detection stays on, and a closed transaction window stays
`SUBMISSION_OUTCOME_UNKNOWN`. Wallets PartyLayer ships apply their own window rules and
ignore this setting.

### Event streams

Remote wallets often deliver status over a stream. If the server does not attach event
ids, a client cannot resume with `Last-Event-ID` after a dropped connection, because
there is no cursor to resume from. The correct behavior is to re-read state after a
reconnect rather than assume the stream continued uninterrupted. PartyLayer's discovery
bridge does not depend on a wallet emitting events at all; it reports the `events`
capability for a discovery-adapter wallet only when the registry entry declares it, and it
re-probes state rather than trusting continuity.

When a discovery-adapter wallet does emit `txChanged`, the bridge forwards each event
that names a command to the client's `tx:status`. `txChanged` is session-wide, so an
event without a command id is dropped: it could belong to any command. A wallet that
assigns its own command id is reported under the application's `commandId` once the
bridge has proven both name the same command. A dropped stream is not a disconnect: the
session ends only when the wallet confirms it. If a wallet approves a transaction and
its outcome event never arrives, the request ends as `SUBMISSION_OUTCOME_UNKNOWN` after
60 seconds instead of waiting forever.

While a submit call for a command id is still running, through the bridge or through
`asProvider()`, a `failed` or `rejected` the wallet pushes for that command id waits for
the call's own answer. This applies to the discovery and announce bridges. A refusal, a
definite failure or a committed receipt is reported once, from the call: a wallet that
pushes `failed` and then answers the call with the user's refusal (4001) is reported as
`rejected`, not `failed`. The pushed status is delivered when the call ends without a
terminal status of its own, such as an acknowledgement without an update id, an unknown
outcome, or an error such as 4100, 4900 or `-32602`. Only the command id of a running
call is held: statuses for other commands are never held, and nothing is held for a
submit without a command id. A typed transfer's command id is unknown until it answers,
so while it runs the client holds a `failed` or `rejected` pushed for a command id it
never dispatched or learned from an earlier transfer's answer, and passes the others
through at once. The transfer then has one
terminal status: its own answer (with the pushed command id, when exactly one was
pushed), or the pushed status when the answer has no verdict. A `failed` or `rejected`
pushed for a command id this client submitted again after an earlier submission may have
committed is never reported, at any time: it may belong to the earlier attempt, so the
calls' own results stand. A held status whose call ended the session (4900) is still
reported for that session, unless another session is already active.

### Origin validation

A popup that returns its result to the opener by `postMessage` must validate both the
event `origin` and the `source` window before trusting the message. Validate `origin`
against the exact expected wallet origin, and confirm `source` is the popup window the
adapter opened. This belongs in the wallet's adapter, because that is where the popup is
opened and where the expected origin and window reference are known. Getting it wrong is
not cosmetic: any window that can post to the opener, including an unrelated page or a
malicious frame, could otherwise supply a forged result and the opener would accept it as
the wallet's answer.

### Wallet gateways and saved wallet URLs

Some remote wallets ship no adapter package at all: a Splice Wallet Gateway, or any
wallet service that speaks the CIP-0103 remote dApp API (JSON-RPC over HTTP, events over
SSE) at a URL. For those, the dApp creates the adapter from the URL with
`createRemoteWalletAdapter` and passes it in `additionalAdapters`. No second discovery
client is needed next to PartyLayer.

```ts
import { createPartyLayer, createRemoteWalletAdapter } from '@partylayer/sdk';

const client = createPartyLayer({
  network: 'devnet',
  app: { name: 'My dApp' },
  additionalAdapters: [
    createRemoteWalletAdapter({
      id: 'my-gateway',                               // PartyLayer wallet id
      name: 'My Wallet Gateway',                      // picker label
      url: 'https://gateway.example.com/api/v0/dapp', // remote dApp API endpoint
      networks: ['devnet'],                           // optional: devnet, testnet, mainnet, local
    }),
  ],
});
```

A URL a user saved works the same way: create one adapter per saved URL, each with its own
`id`. Pass the URLs saved before startup in `additionalAdapters`, and add one the user saves
during the session with `client.registerAdapter(createRemoteWalletAdapter({ ... }))`. That
call emits `wallets:changed`, so the picker lists the wallet without a new client. The
adapter's `configKey` names the URL and networks it reaches; `PartyLayerKit` builds a new
client when a saved URL is edited under the same `id`. What the adapter guarantees:

- **The login window opens inside the click.** It opens synchronously, before the
  `connect` request is answered, and navigates to the login page the wallet names, so
  browsers do not block it.
- **A closed window ends the attempt.** Closing the login window before approval ends the
  connect as `USER_REJECTED` after a 400 ms grace. An auth-success message from that same
  window keeps the attempt alive, because a wallet may close its own window once it is done.
  When the session token is already known, the adapter checks `status` for up to 3 seconds
  before it ends the attempt.
- **A blocked window is `POPUP_BLOCKED`**, never a cancellation. Retry from a new click.
- **The session token comes from either place a wallet puts it:** the `connect` result
  (`sessionToken`) or the login window's `SPLICE_WALLET_IDP_AUTH_SUCCESS` message (`token`).
  Only messages from the window the adapter opened, and from the wallet's origin, count.
- **Every wait is bounded.** After approval, the wallet has 15 seconds to report a live
  session through `status`; there is no five-minute wait for a `statusChanged` event.
- **Its session is its own.** The token is stored under a key scoped to the adapter's `id`
  and `url`, and the page reload restores it silently through `status`. The page-global
  `splice_discovery_client_session` key is never read or cleared by the adapter. A new login
  revokes the adapter's earlier session, and a token whose connect fails the identity check
  is revoked and not kept.
- **Events arrive over a `fetch` stream.** The token goes in the protocol's `token` query
  parameter and in an `Authorization` header, with no referrer and no cookies. A dropped
  stream is reopened up to three times. If the wallet refuses the stream as unauthorized,
  the session ends.
- **Ledger API calls keep `query` and `path`**, so `/v2/commands/completions` reads work.
- **Transactions use the shared receipt contract.** The adapter sends `prepareExecute`,
  opens the approval page, and waits for the wallet's `txChanged` outcome. Only a Canton
  update id (`1220…`) becomes `updateId`; a UUID never does. A wallet-reported failure is
  terminal. A refusal before the wallet created the command carries
  `details.submitted: false`: `SESSION_EXPIRED` when the wallet no longer accepts the
  session, otherwise `WALLET_REFUSED`. Once the wallet has accepted the command, a closed
  window, a lost connection or a timeout is `SUBMISSION_OUTCOME_UNKNOWN`: confirm on the
  ledger and do not resubmit. After the wallet reports the command signed, a closed window
  waits up to two more minutes for the outcome.
- **The URL must be `https:`.** `http:` is accepted only for `localhost`, `127.0.0.1` and
  `[::1]`, for a local development gateway. A login or approval page that is not `https:`
  is never opened.

With `networks`, connecting on another network fails with `WALLET_NOT_FOUND` before any
window opens, and a saved session from another network is not restored; `canton:devnet` and `devnet` name the same network. Message signing is not exposed
for these wallets yet.

---

## Verifying your wallet

Before you ship, check your work against the published conformance runner,
[`@partylayer/conformance-runner`](https://www.npmjs.com/package/@partylayer/conformance-runner),
a CLI that validates an adapter against the CIP-0103 surface: it loads your adapter, runs
the suite, writes a JSON report, prints a summary, and exits non-zero on any failure, so
it drops straight into CI.

```bash
npm install -g @partylayer/conformance-runner

# Validate an adapter package or a built path against the CIP-0103 surface.
partylayer-conformance run --adapter <package-name-or-path>

# Run the CIP-0103 provider suite.
partylayer-conformance run-cip0103

# Full flag list.
partylayer-conformance --help
```

`run` takes `--adapter` (an npm package name or a path to your built adapter) and an
optional `--network` (default `devnet`), and writes `conformance-report.json`. Point it
at your Path B discovery adapter, or at any adapter package you build.

The manual second path, and the only one for an adapterless Path A wallet, is to connect
through a live dApp built on `@partylayer/sdk` (or the prebuilt `ConnectButton`) and
exercise connect, sign, and submit by hand. The runner is faster and repeatable; the
manual path is the real-world confirmation.

---

## Submitting your registry entry

You add a registry entry five times over in this guide; here is how you actually get it
in. The registry is a JSON file the SDK fetches over HTTPS from
`https://registry.partylayer.xyz`, one file per channel:
`registry/v1/beta/registry.json` and `registry/v1/stable/registry.json` in this
repository. Your wallet is one entry in the `wallets` array.

New wallets land in **beta** first and are promoted to **stable** after a soak. Beta is
what a dApp opts into for early testing; stable is the default channel every dApp sees.

To get listed:

1. Build your entry against the schema in the
   [registry onboarding guide](./registry-onboarding.md), which is the authoritative
   field list. The snippets in this guide show only the transport and `cip0103` fields;
   the full entry also requires `supportedNetworks` and the `capabilities` booleans.
2. Open a pull request adding it to `registry/v1/beta/registry.json`. The gate
   (`pnpm gate:registry`) validates your entry against the schema on the pull request, so
   you get immediate feedback. You do not need our signing keys: a maintainer signs the
   channel after review.
3. A maintainer reviews the entry (schema, truthful capabilities, and the `cip0103`
   evidence), signs the beta registry, and it publishes to the CDN at
   `https://registry.partylayer.xyz`, where the SDK picks it up by channel. After the beta
   soak we promote it to stable.

If you would rather not open a pull request, open a
[GitHub issue](https://github.com/PartyLayer/PartyLayer/issues) with your entry and a
maintainer will add it. The [registry operations guide](./registry-ops.md) documents the
signing, promotion, and CDN mechanics on our side; you do not run those steps.

---

## CIP-0103 method coverage

The bridge speaks the standard CIP-0103 surface, and it is **identical on both paths**.
A wallet implements CIP-0103 once; whether PartyLayer reaches it by announce or by
discovery adapter does not change the method set.

- Requests: `connect`, `disconnect`, `isConnected`, `status`, `getActiveNetwork`,
  `listAccounts`, `getPrimaryAccount`, `signMessage`, `prepareExecute`, `ledgerApi`.
- Events: `statusChanged`, `accountsChanged`, `txChanged`, `connected`.

A wallet does not need all of these. The baseline three, `connect`, `signMessage`, and
`prepareExecute`, are enough to be usable; the rest are additive. The
[CIP-0103 provider reference](https://partylayer.xyz/docs/cip-0103) gives the exact
request and result shape of every method and event.

---

## A note on the five wallets with a PartyLayer-specific adapter

The catalog combines announce and discovery-adapter wallets with five legacy
integrations (Loop, Cantor8, Bron, Nightly and WalletConnect) that still ship a
PartyLayer-specific adapter package (5N Loop, Cantor8, Bron, Nightly, WalletConnect).
The default client now connects Loop (Path B, Loop's own CIP-0103 provider) and
Nightly (Path A, announce) through the generic paths; their packages are deprecated.

Read plainly, that list could suggest that writing a PartyLayer-specific package is the
expected route. It is not, and reading it that way has already cost an external
contributor real work. Those five predate the generic paths and exist for historical
reasons. New wallets should not follow that pattern: they should use Path A or Path B and
ship no PartyLayer-specific code.

A wallet already shipping a PartyLayer-specific adapter can move to a generic path. In
practice that means announcing over `canton:announceProvider` (Path A) or shipping an
official `ProviderAdapter` and switching its registry entry to
`adapter.transport: "discovery-adapter"` with the package under `adapter.type` (Path B),
after which the PartyLayer-specific package is no longer needed.

---

## Scope and limits

The generic bridge normalizes the connection handshake and the call surface: one API
mapped to each wallet's CIP-0103 methods, on either path, with no per-wallet code.

What neither path does is change how a wallet marshals commands internally. If a wallet's
own prepare or submit path diverges from the spec, for example decoding a `TextMap`
choice context as a record, that is a wallet-side fix and is independent of the bridge.
The bridge delivers the correct, spec-shaped payload to the wallet either way.

Neither path invents capabilities a wallet does not have. Capabilities are feature-
detected and reported truthfully, so a dApp checks `session.capabilitiesSnapshot` before
relying on an optional one. The discovery bridge in particular never reports `events`,
because popup and remote wallets expose the event surface but do not emit.

---

## How Ethereum settled the same shape

The same two-path shape is where Ethereum's ecosystem landed, which is worth one
paragraph as context. In-page wallets are discovered through EIP-6963 and driven by a
single injected connector, the direct analogue of Path A. Remote wallets go through one
shared protocol rather than a package per wallet, the analogue of Path B. RainbowKit
additionally ships a generic fallback entry so that a remote wallet absent from its
curated list still works, which is the idea proposed below.

---

## Choosing a path

If the wallet lives in the page, Path A: announce, implement the baseline CIP-0103
methods, and optionally add a registry entry. If the wallet is a remote service or opens
a popup, Path B: ship an official `ProviderAdapter`, let the dApp supply it, and add a
registry entry with `transport: "discovery-adapter"`.

And once more, because it is the point of this document: **a wallet that already ships an
adapter for the wider Canton ecosystem is done. Nothing PartyLayer-specific is required,
only a registry entry.**

---

## Proposal, not shipped: a generic fallback picker entry

This section is a proposal, not a current feature.

Following RainbowKit's generic fallback, PartyLayer could show a single generic entry in
the wallet picker for any wallet that supplies an official `ProviderAdapter` but is absent
from our registry. A user with such a wallet could then connect without waiting for a
registry entry to land.

What it would take: a picker entry that accepts an app-supplied official adapter with no
matching registry `id`, resolves its host from the adapter rather than from
`networkHosts`, and labels the entry generically. It is not implemented today, and this
document does not claim otherwise. A discovery-adapter wallet is surfaced today through
its registry entry, as [above](#the-registry-entry).
