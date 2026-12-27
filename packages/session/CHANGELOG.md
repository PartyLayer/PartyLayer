# @partylayer/session

## 1.1.16

### Patch Changes

- b743552: Package pages on npm describe PartyLayer the same way, show the wallet picker and link to the live demo. The single-wallet packages now point dApp developers to `@partylayer/react`, which already includes them. The React and SDK pages say that WalletConnect's packages have their own license.
- Updated dependencies [b743552]
- Updated dependencies [7277ab7]
  - @partylayer/core@0.21.0

## 1.1.15

### Patch Changes

- Updated dependencies [c61df72]
  - @partylayer/core@0.20.0

## 1.1.14

### Patch Changes

- 973b6db: Breaking: the CIP-0103 provider (`client.asProvider()`, `createProviderBridge`, `PartyLayerProvider`) now answers exactly as the CIP-0103 OpenRPC definition (openrpc-dapp-api.json 0.5.0) and the reference `@canton-network/dapp-sdk` 1.12.0 do.
  - `signMessage` returns `{ signature }` instead of a bare string. Migration: replace `const sig = await provider.request({ method: 'signMessage', ... })` with `const { signature } = await provider.request(...)`. `client.signMessage()` and `useSignMessage` are unchanged.
  - `ledgerApi` on the provider returns the parsed response body on every path; `client.ledgerApi()` keeps `{ response: string }`.
  - `connect`, `isConnected` and `status.connection` include `isNetworkConnected`; `disconnect` and `prepareExecute` return `null`. Calling `connect` while connected no longer logs in again.
  - `connected` is no longer synthesized: only an asynchronous wallet emits it, with a `StatusEvent`. `PartyLayerProvider` reads that payload and is connected after an async login.
  - A disconnected `statusChanged` reports the wallet's own status, with PartyLayer's reason in `connection.reason`.
  - Every event a wallet pushes on an extension channel is forwarded, including `messageSignature`; a failed `txChanged` keeps the wallet's `error`.
  - Error codes: `-32003` maps to `TRANSACTION_REJECTED` for every method, `-32004` to `CAPABILITY_NOT_SUPPORTED`, `-32000`/`-32602`/`-32600`/`-32700` to `INVALID_REQUEST`, and `TIMEOUT` to `-32002` with `data.originalCode: 'TIMEOUT'`.
  - `canton:requestProvider` is dispatched with `detail: {}`; announce metadata reads `status.provider.id` and a string `network.ledgerApi`.
  - On a user disconnect, the page-global `splice_discovery_client_session` hint is cleared when it names that wallet.
  - `@partylayer/core` CIP-0103 types follow the OpenRPC definition; PartyLayer's preapproval fields move to `PartyLayerAccountExtension`.

- Updated dependencies [973b6db]
  - @partylayer/core@0.19.0

## 1.1.13

### Patch Changes

- 8f4e619: `useAccountEffect` fires `onDisconnect` for wallet A and then `onConnect` for wallet B again when the user switches wallets. Since the session store stays `connected` through a switch, the hooks had no status change to react to, so per-account work (sign-in, data loads) never ran for the new wallet, and nothing fired at all when both wallets used the same party. The session store now emits `session:switched { previous, current }` once the new wallet's accounts are applied, and the React, Vue and React Native hooks use it.
- f5600c8: Tabs of one origin now show the same session. When another tab connects a different session, switches wallet or logs out, the client follows it through its default browser storage: its own session ends locally (`session:disconnected` with `reason: 'other_tab'`, and no wallet disconnect, since the wallet connection may be the one the other tab now uses), then the other tab's session is restored without a wallet prompt, even after a logout in this tab. A tab never writes or clears the stored session while following, so a tab that is behind cannot delete a newer tab's session, and a session it cannot restore stays stored for the tab that owns it. The provider bridge forwards `other_tab`, and the session store ends the session without reconnecting, clearing or broadcasting. `PartyLayerKit`'s other tab no longer shows a stale account after a disconnect or a switch.
- dd4bd97: With `broadcast` on, a successful `connect()` in one tab now reaches the other tabs. Before, only a disconnect, a party change and a network change were broadcast, so a tab that had been disconnected stayed disconnected after another tab connected. A receiving tab that is not already showing that party reads its provider's live session, as `restore()` does; it never asks the wallet to connect, so no prompt opens in that tab.
- f7f3b56: A failed `connect()` no longer overwrites a newer state. After a failure the store reads the wallet's live session before it settles; if `disconnect()` or another `connect()` ran meanwhile, that read is now dropped, so the store no longer reports the old session as connected again.
- 54d8274: A failed or cancelled `connect()` no longer reports the store as disconnected while the wallet is still connected. When the user refuses a switch, the SDK keeps the previous wallet connected; the store now sets `lastError` and re-reads the provider's live session, so the UI keeps showing the connected account and `onDisconnect` does not fire. A failed first connect still ends in `disconnected`.
- 4390a53: A logout made through the client (`client.disconnect()`, for example from the React Native connect button or a vanilla app) now reaches the other tabs every time. Before, only the first one per page was broadcast: after the user reconnected through the modal and logged out again, other tabs stayed connected, and a transient connection drop was never reconnected for the rest of the page's life. Any new connected session now re-arms both.
- 7a44e16: The session store follows wallet switches, logouts and late answers more accurately:
  - A switch from one wallet to another made through the client is now one party change. It emits `party:changed` and calls `onInvalidate`, with no `disconnected` status in between and no reconnect scheduled. Before, it looked like a disconnect followed by a new connect.
  - A logout made through the client's `disconnect()` (for example the React Native connect button) is now broadcast to the other tabs and never reconnects.
  - A party or network message from another tab is ignored when this tab already shows that value or is not connected. Before, it could emit a duplicate `party:changed`, or give a disconnected tab a network.
  - A restore that answers after the user started a connect or a disconnect no longer overwrites that state.
  - A reconnect attempt in flight stops when the user connects or disconnects.
  - A first visit with no saved session no longer shows `reconnecting`.
  - The provider bridge passes the reason a session ended on as `reason` on `statusChanged`, and forwards `allowWallets` and `requiredCapabilities` from `connect` params to the client.

- dd4bd97: `store.on(name, handler)` narrows the event to the one named, so `store.on('reconnect:scheduled', (e) => e.attempt)` compiles under strict TypeScript, as the README shows. Handlers typed for the whole `SessionEvent` union keep working.
- Updated dependencies [9ec83a5]
- Updated dependencies [bedeae9]
- Updated dependencies [e0a3c60]
- Updated dependencies [d2b4bb2]
- Updated dependencies [3a3aca0]
- Updated dependencies [2aaa828]
- Updated dependencies [d2b4bb2]
- Updated dependencies [7388d5a]
- Updated dependencies [9ec83a5]
- Updated dependencies [bcb50f5]
- Updated dependencies [9ec83a5]
- Updated dependencies [b10757a]
- Updated dependencies [9ec83a5]
- Updated dependencies [8a78056]
  - @partylayer/core@0.18.0

## 1.1.12

### Patch Changes

- b2afa50: A wallet switch reported as a disconnect followed by a connect no longer leaves a reconnect attempt scheduled for the replaced session.
- Updated dependencies [2049393]
- Updated dependencies [2c5381a]
- Updated dependencies [cc15ac6]
- Updated dependencies [f76ab93]
  - @partylayer/core@0.17.0

## 1.1.11

### Patch Changes

- Updated dependencies [6163ee3]
  - @partylayer/core@0.16.0

## 1.1.10

### Patch Changes

- Route React's base and Query disconnect hooks through the shared session store so explicit logout cancels reconnect and participates in opt-in tab synchronization. Receiving tabs also disconnect their provider owner once without rebroadcasting, keeping SDK and reactive account UI consistent. Preserve async hook errors and direct-client fallback. Add real-browser restore, cross-tab logout and revoked-wallet cache checks to PR validation.

## 1.1.9

- Allow frameworks to defer provider/BroadcastChannel subscriptions until init.
  Prevent a destroyed store from persisting late restores or starting queued writes.

### Patch Changes

- Updated dependencies [817d357]
- Updated dependencies [2e07185]
- Updated dependencies [882752f]
- Updated dependencies [0ebd598]
- Updated dependencies [8cb0f09]
- Updated dependencies [8e08da9]
  - @partylayer/core@0.15.0

## 1.1.8

### Patch Changes

- Updated dependencies [9e8ca31]
- Updated dependencies [fbda51f]
  - @partylayer/core@0.14.0

## 1.1.7

### Patch Changes

- Updated dependencies [4309023]
  - @partylayer/core@0.13.0

## 1.1.6

### Patch Changes

- Mark the package as free of import-time side effects (`"sideEffects": false`) so bundlers can tree-shake unused exports. The flag was in the repository but had never been published, so no installed version carried it and the measured tree-shaking never reached consumers; this is the change that delivers it. Verified per package that nothing runs at import beyond pure construction: no side-effect or asset imports, no writes to `window`, `globalThis`, or `global`, no prototype patching, and no import-time storage, DOM, or network access.
- Updated dependencies
  - @partylayer/core@0.12.1

## 1.1.5

### Patch Changes

- Updated dependencies [d7317a5]
- Updated dependencies [482ec3e]
- Updated dependencies [d132cf3]
  - @partylayer/core@0.12.0

## 1.1.4

### Patch Changes

- Updated dependencies
  - @partylayer/core@0.11.0

## 1.1.3

### Patch Changes

- 5635703: Documentation: sync the published README with the repository. This is a
  documentation-only release: the package code and public API are unchanged.

## 1.1.2

### Patch Changes

- Updated dependencies [4850140]
  - @partylayer/core@0.10.0

## 1.1.1

### Patch Changes

- Updated dependencies [5546a90]
  - @partylayer/core@0.9.0

## 1.1.0

### Minor Changes

- a88fd0e: Add `createCookieStorage()`: a cookie-backed `SessionStorage`, the SSR-friendly persistence backend.

  Readable on both the server (via an injected `CookieAdapter`, e.g. wrapping Next's `cookies()`) and the client (`document.cookie`), so a Server Component can render the connected state in the initial HTML and the client hydrates from the same cookie synchronously. No disconnected→connected flash. `@partylayer/session` stays framework-agnostic (it never imports `next/headers`; the app injects the server adapter).

  The cookie stores the same versioned session envelope as the encrypted backends, but **plainly**: full AES-GCM parity is impossible here (that key is non-extractable + IndexedDB-only, so a server can't decrypt it), and the data is non-secret session metadata (party ids are public; PartyLayer is non-custodial). The cookie is not an auth token: the store's `restore()` re-validates against the live provider, so a forged cookie can't forge a connection. Optional tamper-evident signing is a documented future opt-in (`CookieStorageOptions` is extensible).

  Purely additive: new `createCookieStorage` / `documentCookieAdapter` exports and `CookieAdapter` / `CookieSetOptions` / `CookieStorageOptions` types. No change to existing storages, exports, or the default backend.

## 1.0.4

### Patch Changes

- Updated dependencies [bef0ac6]
  - @partylayer/core@0.8.0

## 1.0.3

### Patch Changes

- Updated dependencies [3285ed8]
  - @partylayer/core@0.7.0

## 1.0.2

### Patch Changes

- Updated dependencies [6efe375]
- Updated dependencies [adaff8e]
  - @partylayer/core@0.6.0

## 1.0.1

### Patch Changes

- d228933: Sessions now persist immediately on connect (previously only after the first reload or a party/network switch).

  The encrypted session snapshot is written the moment the store first holds both a connected status and a primary account, covering connects the store observes via provider events (`statusChanged`/`accountsChanged`), not just connects made through its own `connect()` or recovered on restore. A session is no longer lost if the tab closes before the first reload. Idempotent: replayed connect events do not re-persist, and the restore and party/network-switch persist paths are unchanged.

## 1.0.0

### Major Changes

- 767b694: 1.0: secure session persistence by default.

  `@partylayer/session` is the framework-agnostic session core for Canton dApps.
  This release makes secure persistence the default and marks the API stable:
  - **Secure by default.** With no `storage` configured, sessions persist to
    encrypted IndexedDB (AES-GCM-256, non-extractable origin-bound key) where the
    platform supports it, falling back to in-memory otherwise; `persistSnapshot`
    defaults to `true`. Opt out with `persistSnapshot: false` or
    `storage: createMemoryStorage()`. An explicit `storage` is always respected.
  - **Encrypted persistence**: two `SessionStorage` backends (IndexedDB and
    localStorage-blob), versioned session envelope, and a schema-migration scaffold;
    restore is fail-safe (corrupt / wrong-key / unknown-version / expired ⇒ null +
    cleared, never throws).
  - **Resilience**: automatic reconnect with exponential backoff on transient
    disconnects, runtime expiry → graceful re-auth with a bounded operation queue.
  - **Multi-tab sync**: origin-bound BroadcastChannel; a disconnect (and session
    updates) propagate across tabs, with a graceful no-op where unavailable.
  - **Party-switch & network-change detection**: structured `party:changed` /
    `network:changed` events plus an invalidation hook.
  - **Origin isolation**: all persisted key/blob namespaces are origin-scoped.

  BREAKING: the default persisted value changed from a plain marker to an encrypted
  snapshot, and the default storage changed from in-memory to encrypted IndexedDB
  (browser). Memory/marker behavior remains available via the opt-outs above.

### Minor Changes

- 60d2205: Encrypted session persistence core. Adds two
  ADDITIVE `SessionStorage` backends, `createEncryptedIndexedDBStorage` (default)
  and `createEncryptedLocalStorage`, that encrypt the persisted session at rest
  with AES-GCM-256. The key is always generated non-extractable and always stored
  in IndexedDB (only the ciphertext blob location varies); a fresh 12-byte IV per
  write; origin-bound key/DB/blob naming. Adds a versioned session envelope
  (`encodeSessionEnvelope`/`decodeSessionEnvelope` + `migrateSessionEnvelope`
  switch-on-version scaffold), `restoreSession` (corrupt/wrong-key/unknown-version/
  expired ⇒ null + cleared, never throws), and `reconcileSession` (structured diff
  of restored snapshot vs live wallet status). Honest threat model documented:
  protects at-rest data + casual inspection; does NOT defend same-origin XSS.
- ae3e889: Session resilience. ADDITIVE, opt-in.
  - **Automatic reconnect** with exponential backoff (`RetryPolicy { baseDelayMs,
factor, maxDelayMs, maxAttempts, jitter? }`, sane defaults; `reconnect` option
    `RetryPolicy | false`). Fires ONLY on transient provider-driven disconnects;
    NEVER after an explicit `store.disconnect()`. Structured events via the new
    `store.on(...)`: `reconnect:scheduled` / `:attempt` / `:succeeded` / `:gaveup`.
  - **Runtime expiry → graceful re-auth**: `expiry.ttlMs` arms a timer; on expiry
    the store emits `session:expired` and invokes `onReauthRequired`. New ops via
    the new `store.enqueue(op)` are held in a bounded queue (`pendingQueueSize`,
    default 32), resumed on re-auth success, rejected on failure/overflow.
  - Honest limit (documented): preserves queued intent + session context across
    re-auth; does NOT resurrect a tx already inside the wallet.

  New exports: `RetryPolicy`, `DEFAULT_RETRY_POLICY`, `computeBackoffDelay`,
  `SessionEvent`, `ExpiryOptions`, `ReauthContext`; `SessionStore` gains `on` +
  `enqueue`; `SessionStoreOptions` gains `reconnect` + `expiry`.

- 63a9ac5: Multi-tab sync + party-switch + network-change invalidation. ADDITIVE, opt-in.
  - **Multi-tab** via BroadcastChannel (`broadcast` option; origin-bound channel
    using the origin-bound originTag pattern; injectable `channelFactory`). Disconnect in one
    tab propagates to all tabs; a receiving tab applies WITHOUT rebroadcasting
    (loop-safe). Graceful no-op when BroadcastChannel is unavailable (SSR/Node).
  - **Party-switch**: `accountsChanged` primary-partyId delta → `party:changed`
    event + `onInvalidate` hook + (with `persistSnapshot`) snapshot rewrite. A list
    reorder keeping the same primary is NOT a switch.
  - **Network change**: `statusChanged.network`/`chainChanged` networkId delta →
    `network:changed` + `onInvalidate` + snapshot rewrite.
  - **`persistSnapshot`** option: persist the full session envelope (rewritten on
    party/network change) instead of the legacy '1' marker (default off).

  New exports: `InvalidationEvent`, `openSyncChannel`, `defaultChannelFactory`,
  `BroadcastOptions`, `BroadcastChannelLike`, `BroadcastEnvelope`, `ChannelFactory`,
  `SyncChannel`; `SessionEvent` gains `party:changed` + `network:changed`;
  `SessionStoreOptions` gains `broadcast` + `persistSnapshot` + `onInvalidate`.

## 0.2.1

### Patch Changes

- Updated dependencies [9642aee]
- Updated dependencies [2c4c10c]
  - @partylayer/core@0.5.0

## 0.2.0

### Minor Changes

- c18a275: Make `@partylayer/session` a published (non-private) package: its initial
  public release in the 0.x range.

  It is a real, framework-agnostic package consumed by `@partylayer/react` (via
  `workspace:^`) for the `useAccount` / `useAccountEffect` hooks, and a Vue layer
  will consume it later. No runtime/logic or public-API changes: only the
  `private` flag is removed so publish-coherence validation and the regression
  gate treat it as a first-class published `@partylayer/*` package. changesets
  releases it ahead of `@partylayer/react`, so the two ship together at the M1
  cut with no ordering hazard.

### Patch Changes

- Updated dependencies [53b1714]
  - @partylayer/core@0.4.0
