// Bundle budgets for realistic consumer import scenarios. See docs/performance.md.
//
// Peer dependencies (React, React Query, React Native, react-native-svg, AsyncStorage) are
// treated as external because the consuming app already ships them, so each number is
// PartyLayer's marginal contribution, not the shared framework.
//
// Binary assets imported transitively by wallet SDKs (icons, fonts) are mapped to esbuild's
// empty loader: a web bundler emits those as separate files, so they are not part of the
// JavaScript a dApp downloads for these entrypoints. This keeps the numbers a JS budget.

const ASSET_EXTS = ['.png', '.svg', '.jpg', '.jpeg', '.gif', '.webp', '.woff', '.woff2', '.ttf', '.eot', '.css'];

function assetsAsEmpty(config) {
  config.loader = config.loader || {};
  for (const ext of ASSET_EXTS) config.loader[ext] = 'empty';
  return config;
}

const REACT_PEERS = ['react', 'react-dom', '@tanstack/react-query'];
const RN_PEERS = ['react', 'react-native', 'react-native-svg', '@react-native-async-storage/async-storage'];

// Wallet SDKs that PartyLayer only ever loads through a dynamic import() (code-split):
// a web bundler emits these as a separate chunk that is NOT downloaded on the initial
// createPartyLayer path, so they are excluded here to keep each number the marginal
// INITIAL-bundle contribution (the same reason assets and peers are excluded above).
const LAZY_WALLET_SDKS = [
  '@cantor8/wallet-connect-sdk',
  '@fivenorth/loop-sdk',
  // Console's SDK 3.x: the hosted Console mobile profile imports it only on the
  // first connect or restore (its import opens IndexedDB, a socket and CSS).
  '@console-wallet/dapp-sdk',
  '@k2flabs/walley-dapp-sdk',
  '@lithiumdigital/cauri-dapp-sdk',
  '@oneswap/wallet-cip0103-adapter',
  '@vala-wallet/dapp-sdk',
  '@canton-network/dapp-sdk',
  '@canton-network/core-wallet-discovery',
  '@partylayer/adapter-walletconnect',
  '@partylayer/adapter-bron',
  // The sdk client imports Cantor8's adapter only on demand (default-wallets.ts).
  // sdk/src/cantor8-lazy.test.ts fails if the client graph imports it statically,
  // which this entry would otherwise hide.
  '@partylayer/adapter-cantor8',
];

/**
 * Keep every dynamic import() out of the measured bundle. esbuild (as size-limit
 * runs it, without code splitting) otherwise inlines lazy chunks, which would
 * count bytes the page never downloads on load.
 */
function lazyChunksAsExternal(config) {
  config.plugins = [...(config.plugins || []), {
    name: 'lazy-chunks-as-external',
    setup(build) {
      build.onResolve({ filter: /.*/ }, (args) => (args.kind === 'dynamic-import' ? { path: args.path, external: true } : undefined));
    },
  }];
  return config;
}

// Numbers are minified plus gzipped, the size a dApp downloads over the wire.
module.exports = [
  {
    // What a page pays on load. Dynamic imports stay out (see lazyChunksAsExternal):
    // the wallet picker, the QR encoder and the 12 non-en/tr catalogs are separate
    // chunks a bundler emits and the browser fetches only when used. The two
    // entries below count them.
    name: 'react: connect surface, initial (PartyLayerProvider + ConnectButton)',
    path: 'packages/react/dist/index.mjs',
    import: '{ PartyLayerProvider, ConnectButton }',
    ignore: REACT_PEERS,
    modifyEsbuildConfig: (config) => lazyChunksAsExternal(assetsAsEmpty(config)),
    gzip: true,
    // 2026-12-14 connect UI redesign: the picker moved to its own chunk
    // (ConnectButton loads it on demand, prefetched on hover, focus and idle).
    // Measured 23.16 kB; before the split the same initial graph was 29.9 kB.
    // Added here: the shared stylesheet with focus rings and CSS hover (~1.9 kB),
    // formatPartyId, the network chip, the activity ring and the guarded
    // disconnect (~0.6 kB); removed: every JS hover handler and inline style object.
    // 2026-12-14 compact/wide layouts: 24.75 kB (+1.59 kB): the party identicon,
    // the new button and network-pill styles, the account panel's markup, the
    // explorer link and edge flip, and nine new strings in the two eager catalogs
    // (en, tr). The account panel's stylesheet is its own lazy chunk.
    // 2026-12-14 polish, after merging main and the two release branches: 25.91 kB.
    // Adds the explainer and copy strings (13 new keys, 15 rewritten) to the two eager
    // catalogs, warm-up on intent, the balance slot, Switch Wallet and the restore skeleton.
    // 2026-12-14 post-release fixes: 26.06 kB. The account button's name carries its
    // shown text (WCAG 2.5.3), the hooks' networkMismatch flag and the SSR snapshot default.
    limit: '26.15 kB',
  },
  {
    // The initial surface plus the picker's chunk: what the page holds after the
    // first click on Connect Wallet. The picker's own share is this minus the entry
    // above.
    name: 'react: connect surface + wallet picker chunk (after the first open)',
    path: 'packages/react/dist/index.mjs',
    import: '{ PartyLayerProvider, ConnectButton, WalletModal }',
    ignore: REACT_PEERS,
    modifyEsbuildConfig: (config) => lazyChunksAsExternal(assetsAsEmpty(config)),
    gzip: true,
    // 2026-12-14: measured 35.44 kB (picker chunk ~12.3 kB: the modal, its
    // stylesheet with the sheet layout, last-used, Copy link, skeleton and height morph).
    // 2026-12-14 compact/wide layouts: 42.39 kB (picker chunk ~17.6 kB): both
    // layouts' stylesheet, the two-pane structure, the explainer illustration,
    // the orbit stage, the dotted QR with the logo inset and the dev-only
    // WalletConnect setup row.
    // 2026-12-14 polish: 44.19 kB (explainer, Get a Wallet, trace ring, keyboard list, offline).
    // 2026-12-17: the native CIP-0103 connector reads SignMessageResult { signature }. 44.37 kB.
    limit: '44.5 kB',
  },
  {
    // Ceiling over everything, every lazy chunk inlined (all 12 lazy catalogs, the
    // QR encoder and the picker), so total bytes cannot drift unseen. No page loads
    // all of this: a visitor downloads one catalog at most.
    name: 'react: connect surface, every lazy chunk included (ceiling)',
    path: 'packages/react/dist/index.mjs',
    import: '{ PartyLayerProvider, ConnectButton }',
    ignore: REACT_PEERS,
    modifyEsbuildConfig: assetsAsEmpty,
    gzip: true,
    // 2026-12-14 compact/wide layouts: 53.44 kB (+7.1 kB over 46.32: the layouts,
    // the lazy account-panel stylesheet and the nine new strings in all 14 catalogs).
    // Keyboard focus containment/restore and account menu navigation add ~0.9 kB.
    // English/Turkish UI dictionaries and SSR-safe locale/direction context add ~2.8 kB.
    // Optional authentication actions add ~0.42 kB. Backend challenge helpers
    // live in a separate core subpath so ordinary SDK/RN consumers do not pay for them.
    // In-memory recent activity, ledger-status labels and network guidance add ~1.5 kB.
    // Exact-decimal, issuer-separated holdings UI adds ~1.2 kB.
    // WCAG luminance/hover checks and scoped readable placeholders add ~0.17 kB.
    // Measured 37.02 kB gzip; retain ~0.23 kB of headroom.
    // Optional journal wiring and registry trust configuration add ~0.14 kB.
    // The persistence implementation itself stays in the opt-in /journal entry.
    // The fund-safety fixes of the e2e transaction audit add ~0.23 kB here
    // (37.44 -> 37.67 kB measured): the recent-activity store never evicts an
    // open outcome for finished ones, merges another tab's journal records
    // (storage event) and keeps open records on clear. That store is mounted
    // by PartyLayerProvider itself, so it cannot move to a lazy entry. 37.9 kB
    // keeps ~0.23 kB of headroom.
    // Translated connect-error copy per code (en + tr, 15 keys), the wallet-list
    // failure state with Try Again, screen-reader live regions, the restore state
    // and content-keyed provider options add ~1.4 kB. Measured 38.83 kB gzip;
    // retain ~0.17 kB of headroom.
    // Combined with the transaction fixes above: limit set from the combined
    // measurement (see the integration commit).
    // The session store's switch, logout-broadcast and late-answer guards
    // (end-to-end session audit) add ~0.16 kB: measured 37.60 kB, ~0.1 kB headroom.
    // COMBINED: all fix-wave branches together measured react 39.22 kB, sdk 73.8 kB.
    // 2026-12-14 connect UI redesign: 25 new strings in each of the 14 catalogs
    // (the 12 lazy catalogs alone add ~9.5 kB compressed separately, ~0.8 kB per
    // visitor), the picker's stylesheet, sheet layout and new views. Measured
    // 46.32 kB; the initial bundle above fell by ~6.8 kB on the same change.
    // The SDK's WalletConnect setup exports add ~10 B of re-export surface (main).
    // 2026-12-14 polish: 55.51 kB.
    // 2026-12-14 post-release fixes: 55.67 kB (the same additions as the initial surface).
    // 2026-12-26 WalletConnect as a separate install: one development-only string
    // in each of the 14 catalogs. Measured 55.754 kB; the first load is unchanged.
    limit: '55.9 kB',
  },
  {
    name: 'react/query: useTokenHoldings',
    path: 'packages/react/dist/query.mjs',
    import: '{ useTokenHoldings }',
    ignore: REACT_PEERS,
    modifyEsbuildConfig: assetsAsEmpty,
    gzip: true,
    limit: '700 B',
  },
  {
    name: 'react/query: tokenDecimalEquals',
    path: 'packages/react/dist/query.mjs',
    import: '{ tokenDecimalEquals }',
    ignore: REACT_PEERS,
    modifyEsbuildConfig: assetsAsEmpty,
    gzip: true,
    limit: '500 B',
  },
  {
    name: 'react-native: headless client',
    path: 'packages/react-native/dist/index.mjs',
    import: '{ createReactNativeClient }',
    ignore: [...RN_PEERS, ...LAZY_WALLET_SDKS],
    modifyEsbuildConfig: assetsAsEmpty,
    gzip: true,
    // Raised from 43 kB when the client gained requestTransfer: the method plus
    // toTransferIntent, which narrows a caller's intent to the allowlisted fields
    // before any adapter sees it. That narrowing is reachable from the client, so
    // it is in every consumer's bundle by design — it is the guarantee that a
    // caller-supplied option cannot reach a wallet, and making it optional would
    // make the guarantee optional. First measured at 43.12 kB and compacted to
    // 43.06 kB (one shared throw helper instead of a construction site per check,
    // without shortening the messages a developer actually reads). 43.5 kB leaves
    // ~440 B of headroom: enough not to hide the next regression, not so much
    // that it stops being a budget.
    //
    // Raised again from 43.5 kB when the registry client stopped reporting
    // verification it had not performed. The cost is the signature path itself:
    // fetching the manifest and its signature as a unit and verifying the bytes
    // that call received, separating a missing signature from an unreachable
    // one so an outage cannot be mistaken for tampering, and letting a failed
    // verification propagate instead of being absorbed by the cache fallback.
    // None of it is code-splittable: it sits on the registry fetch path that
    // every client runs at startup, and making it optional would make the
    // guarantee optional.
    //
    // First measured at 43.74 kB and compacted in three passes to 43.71 kB:
    // shortened the runtime strings (not the messages a developer reads in a
    // stack trace), one construction site for the unavailable outcome instead
    // of three literals, and inlined a single-use exported helper. 43.75 kB
    // left ~40 B, deliberately tight.
    //
    // MOVED A THIRD TIME, for the error classifier. This one is a correctness
    // fix, not a feature, and that distinction is the whole reason it was
    // allowed to move: the alternative was leaving a classifier that told a
    // dApp the user had clicked cancel when no prompt was ever drawn. Nightly
    // refusing because the tab was unfocused ("Connect request rejected - tab
    // is not active") was reported as USER_REJECTED, because classification was
    // a substring scan over prose.
    //
    // What the bytes bought:
    //   - WalletRefusedError as a REAL class, not just a code, so a dApp can
    //     `instanceof` a wallet's own refusal and tell it apart from a user
    //     cancellation. Dropping the class was measured (below) and rejected.
    //   - Structured-signal classification: `err.name` and EIP-1193 4001 first,
    //     then phrasing that actually names the user, then a refusal that is
    //     explicitly NOT the user's.
    //
    // The AbortSignal that makes a connect timeout actually cancel measured at
    // ZERO bytes here — reverting client.ts entirely moved neither budget. The
    // cost is all in the classifier and the class.
    //
    // Four compactions measured, 49 B recovered, two more REJECTED — recorded
    // so the next person does not re-run them:
    //   - merging the two user-detection regexes and the duplicate return
    //     path: -26 B, KEPT.
    //   - slimming WalletRefusedError's constructor to take one details object
    //     instead of a separate originalMessage argument: -6 B, KEPT.
    //   - dropping the class entirely for `new PartyLayerError(..., 'WALLET_REFUSED')`:
    //     -17 B, REJECTED. It buys almost nothing and costs consumers
    //     `instanceof`, and it still would not have cleared the gate.
    //   - replacing the regex with `message.includes('user') && /reject|.../`:
    //     -35 B, REJECTED. It matches "rejected by the wallet, contact user
    //     support", which is the exact class of false positive being fixed.
    //
    // If a FUTURE increase is for a feature rather than a correctness fix, it
    // should be held to a harder standard than this one was.
    //
    // Measured 43.97 kB after the four passes above. 44 kB left ~30 B.
    //
    // MOVED A FOURTH TIME — but the THIRD move for this entry point, and all
    // three have been correctness fixes, not features. This one is the
    // `availability` contract: `detectInstalled()` now answers what a wallet's
    // presence actually is, because `installed` could only say yes or no and
    // eight of twelve adapters had no honest way to answer it.
    //
    // The bytes ARE the honest answers: the `availability: { kind: ... }`
    // literals the adapters return. Two candidate savings were measured and
    // both came back at ZERO:
    //   - removing the `needs-config` variant (which turned out to be
    //     unreachable anyway — Bron and WalletConnect both require their config
    //     in the constructor, so neither adapter can exist unconfigured): 0 B,
    //     type-only plus a branch the minifier already dropped;
    //   - rewriting installGuard to read `availability`: 0 B ON THIS ENTRY
    //     POINT. It is NOT free everywhere — it costs ~26 B on
    //     `sdk: createPartyLayer client`, and compacting it to a single
    //     ternary recovered 8 B of that and 10 B here. A saving measured on
    //     one bundle is not a saving; check each budget the code reaches.
    //
    // Finding the remaining 19 B elsewhere in this entry point would pay for a
    // correctness fix with an unrelated optimisation hunt — the same trade that
    // was considered and rejected on the error-classifier change above.
    //
    // IF A FOURTH INCREASE IS EVER PROPOSED FOR A FEATURE, the bar is higher
    // than any of these three cleared, and this comment is where that is
    // recorded. Three moves for correctness does not establish a precedent for
    // a move for convenience.
    //
    //
    // TWO BUDGETS MOVED TOGETHER FOR THIS ONE CHANGE — this entry point and the
    // other one below/above. That is a fact worth seeing rather than splitting
    // across two commits: the `availability` contract reaches both bundles, so
    // both paid. If a single change ever needs a third budget, that is a signal
    // about the change, not about the budgets.
    //
    // AND AN ATTRIBUTION ERROR WORTH MORE THAN THE BYTE COUNT: the installGuard
    // rewrite was reported as "0 B". It was measured on ONE bundle
    // (react-native), where it genuinely was free, and it cost ~26 B on the
    // other. `pnpm gate` caught that, not the person who measured it. A saving
    // is only a saving on the budgets you actually measured it against — check
    // EVERY budget the changed code reaches, not the first one that looked fine.
    // Compacting the guard to a single ternary then recovered 8 B on the sdk
    // entry and 10 B here.
    //
    // Measured 44.04 kB after that compaction. 44.05 kB left ~10 B.
    //
    // MOVED ONCE FOR TWO CHANGES, DELIBERATELY. This raise covers BOTH the
    // identity-bridge fix (D5) and the connect/capabilities schema work (D6).
    //
    // D5 was finished, green and ready to ship on its own. It was HELD and
    // folded in here specifically to avoid a fourth isolated move on these
    // budgets: D6 opens the registry schema and was going to move them anyway,
    // so one raise with one argument beats two of each in adjacent pull
    // requests. That restraint is recorded because the record otherwise shows
    // only that the budget moved again, which is the opposite of what happened.
    //
    // What the bytes are, in both cases identity and schema plumbing rather than
    // features:
    //   - D5: `matchKnownByIdentity`, a `.find` matching a resolved provider id
    //     against a wallet id and its declared injection global, so a known
    //     wallet is not minted a SECOND picker row. Observed twice — Nightly
    //     against the real extension, and the demo's own wallet, whose twin
    //     connected to the same provider when clicked.
    //   - D6: the `connect` field read at the top of the transport classifier,
    //     and four capabilities (`transfer`, `ledgerApi`, `popup`, `restore`)
    //     the registry previously could not express at all — which is why
    //     `requiredCapabilities: ['transfer']` matched zero wallets while every
    //     adapter implemented it.
    //
    // Compactions measured and kept: the D5 helper reduced to one expression
    // (-5 B), and the four capability branches replaced by a table (-8 B here,
    // -4 B on the sdk entry). No unrelated hunt: paying for a correctness fix
    // with an optimisation elsewhere is the trade rejected on the error
    // classifier, and it stays rejected.
    //
    // Measured 44.18 kB. 44.25 kB leaves ~70 B.
    //
    // ── FOURTH INCREASE: 44.25 kB -> 44.5 kB (Loop transaction events) ──────
    //
    // Same change as the sdk entry's fourth increase below/above, and the same
    // argument: the Loop adapter declared the `events` capability with no
    // dispatch of any kind behind it, while its provider exposes no subscription
    // surface at all (no `on`, no `addListener`, in 0.13.2 or 0.13.4), and
    // `onTransactionUpdate` — the ONLY signal carrying a transaction's outcome,
    // per the vendor's own README — went to a debug log and nowhere else. A
    // false capability claim plus a discarded outcome is not a feature.
    //
    // The more expensive of the two honest options was taken deliberately:
    // building the `on('txStatus', handler)` surface that makes `events` true,
    // rather than deleting the claim, which would have cost negative bytes.
    // `commandId` and `submissionId` were NOT dropped to pay for it — they are
    // how a consumer correlates a transaction with their own records, and
    // dropping data to save bytes is a smaller version of the defect being
    // fixed. Rejected on that ground, not on measurement.
    //
    // ── TWO BUDGETS, AND HOW THAT WAS FOUND ────────────────────────────────
    //
    // This raise and the sdk entry's move TOGETHER for one change, because
    // packages/sdk/src/builtin-adapters.ts imports LoopAdapter and both bundles
    // reach it. That pairing has happened before on this file and is recorded as
    // a fact worth seeing rather than splitting across commits.
    //
    // Worth more than the byte count: this file ALREADY carried the warning that
    // would have caught it — "check EVERY budget the changed code reaches, not
    // the first one that looked fine" — written after the installGuard incident,
    // where a change was reported as free having been measured on one bundle.
    // This time the same author hit the same rule in the OPPOSITE direction: a
    // cost was measured on one bundle, reported as the whole cost, and the second
    // budget surfaced only when the gate failed a second time.
    //
    // A rule that catches its own author on its second occurrence is not working
    // as a comment. The check belongs in the gate's OUTPUT — when a change
    // touches code reachable from more than one budget, say so, rather than
    // failing on whichever entry happens to be evaluated first. Logged as a
    // follow-up candidate rather than done here.
    //
    // Measured 44.36 kB. 44.5 kB leaves ~140 B, matching the sdk entry's headroom.
    //
    // Raised again from 44.5 kB when @partylayer/adapter-loop moved to
    // @fivenorth/loop-sdk ^0.15.1, the version that knows Loop's new wallet
    // domain (wallet.*.looptech.io) and opens signing on the domain the user
    // connected through. Under ^0.13.0 a devnet transfer failed in the wallet
    // with "Prepared transaction not found". The cost is the vendor's: 0.15.1
    // replaces the connect overlay with a modal rendered in a shadow root and a
    // QR built as SVG through DOM APIs (fivenorth-io/loop-sdk#91). The Loop SDK
    // is not lazy-loaded (LAZY_WALLET_SDKS names Cantor8 only), so it is in this
    // bundle. Measured 47.22 kB; 47.75 kB leaves about 0.5 kB of headroom.
    // Default wallet catalog: measured 48.42 kB after lazy-loading optional transports.
    // Revision guards and serialized session writes add ~0.45 kB; measured ~48.8 kB.
    // Complete provider transaction evidence, combined-only routing, duplicate
    // command guards and exact signature echoes add ~0.34 kB to the shared client.
    // Measured 49.23 kB; retain ~0.27 kB of headroom without dropping these checks.
    // Official native ownership, abort/identity guards and the stable provider
    // facade add ~3.5 kB. Discovery runtime stays a separately loaded chunk.
    // Shared request/receipt command correlation adds ~0.12 kB; measured 53.09 kB.
    // Re-verifying persisted registry bytes and bounding storage startup add ~0.38 kB.
    limit: '53.75 kB',
  },
  {
    name: 'react-native: ui (ConnectButton)',
    path: 'packages/react-native/dist/ui.mjs',
    import: '{ ConnectButton }',
    ignore: RN_PEERS,
    modifyEsbuildConfig: assetsAsEmpty,
    gzip: true,
    // Raised from 3.5 kB when ConnectButton's modal gained the accessibility and motion
    // work: the screen reader affordances, the live region, the reduce-motion subscription,
    // the safe area inset, and resolving the client and theme from context instead of
    // props. Measured 5.07 kB, so this leaves headroom without hiding a regression.
    // The empty-list state with Try again, the icon retry on a new URL and the caught
    // disconnect failure add ~0.15 kB. Measured 5.58 kB.
    // 2026-12-14 connect UI redesign: the account sheet (pressing the connected
    // button no longer disconnects in one tap; identity, network chip, Copy party
    // ID, Disconnect) ~0.9 kB, the chrome message table so every string can be
    // translated ~1.0 kB, per-code error copy ~0.3 kB, the CIP-0103 badge and the
    // last-used row ~0.3 kB. Measured 8.19 kB.
    limit: '8.4 kB',
  },
  {
    name: 'sdk: createPartyLayer client',
    path: 'packages/sdk/dist/index.mjs',
    import: '{ createPartyLayer }',
    ignore: LAZY_WALLET_SDKS,
    modifyEsbuildConfig: assetsAsEmpty,
    gzip: true,
    // Raised from 43 kB when the generic adapters stopped casting a void
    // prepareExecute response to a TxReceipt. The cost is the negotiation that
    // replaced the cast: preferring prepareExecuteAndWait, validating its
    // executed-transaction response, and falling back for a wallet that does not
    // implement it (OneSwap). It cannot be code-split — it is on the submit path
    // itself. Measured 43.20 kB, trimmed to 43.15 kB by dropping a completionOffset
    // that TxReceipt has no field for and shortening the log strings without
    // losing the wallet name or the missing method. 43.5 kB leaves ~350 B of
    // headroom, matching the react-native entry above, whose own headroom
    // absorbed this same change without needing a raise.
    //
    // Raised again from 43.5 kB when CIP0103_MANDATORY_METHODS stopped being
    // Object.values(CIP0103_METHODS) and became an explicit list of the
    // specification's ten. The cost IS the explicitness: ten string literals
    // that used to be derived for free. It buys a guarantee worth paying for,
    // that the yardstick we hold other people's wallets to cannot silently
    // widen when this SDK learns a method the standard does not define, so it
    // cannot be optimised away without giving the property back.
    //
    // Measured 43.53 kB. The obvious compaction, referencing
    // CIP0103_METHODS.CONNECT and friends rather than repeating the strings,
    // was tried and is WORSE: it keeps that object alive in every consumer's
    // bundle, came out at 43.55 kB, and pushed react-native 15 B over as well.
    // The raw strings minify well beside their own copies in the object
    // literal. 43.6 kB left ~70 B, deliberately tight.
    //
    // RAISED for the `availability` contract — the same correctness fix that
    // moved the react-native budget above, in the same pull request. The bytes
    // here are `availability` reaching the connect path through installGuard:
    // `detectInstalled()` now reports what a wallet's presence actually IS,
    // because `installed` could only say yes or no and eight of twelve adapters
    // had no honest way to answer it.
    //
    // The false `true` was load-bearing: installGuard read `installed` and threw
    // on false, so returning the truth blocked connect for every wallet with
    // nothing to install (19 sdk failures, all WalletNotInstalledError). The
    // guard now asks its real question — "do we already know this cannot work",
    // which only `not-installed` answers yes to.
    //
    // TWO BUDGETS MOVED TOGETHER FOR THIS ONE CHANGE — this entry point and the
    // other one below/above. That is a fact worth seeing rather than splitting
    // across two commits: the `availability` contract reaches both bundles, so
    // both paid. If a single change ever needs a third budget, that is a signal
    // about the change, not about the budgets.
    //
    // AND AN ATTRIBUTION ERROR WORTH MORE THAN THE BYTE COUNT: the installGuard
    // rewrite was reported as "0 B". It was measured on ONE bundle
    // (react-native), where it genuinely was free, and it cost ~26 B on the
    // other. `pnpm gate` caught that, not the person who measured it. A saving
    // is only a saving on the budgets you actually measured it against — check
    // EVERY budget the changed code reaches, not the first one that looked fine.
    // Compacting the guard to a single ternary then recovered 8 B on the sdk
    // entry and 10 B here.
    //
    // Measured 43.82 kB. 43.85 kB left ~30 B.
    //
    // MOVED ONCE FOR TWO CHANGES, DELIBERATELY. This raise covers BOTH the
    // identity-bridge fix (D5) and the connect/capabilities schema work (D6).
    //
    // D5 was finished, green and ready to ship on its own. It was HELD and
    // folded in here specifically to avoid a fourth isolated move on these
    // budgets: D6 opens the registry schema and was going to move them anyway,
    // so one raise with one argument beats two of each in adjacent pull
    // requests. That restraint is recorded because the record otherwise shows
    // only that the budget moved again, which is the opposite of what happened.
    //
    // What the bytes are, in both cases identity and schema plumbing rather than
    // features:
    //   - D5: `matchKnownByIdentity`, a `.find` matching a resolved provider id
    //     against a wallet id and its declared injection global, so a known
    //     wallet is not minted a SECOND picker row. Observed twice — Nightly
    //     against the real extension, and the demo's own wallet, whose twin
    //     connected to the same provider when clicked.
    //   - D6: the `connect` field read at the top of the transport classifier,
    //     and four capabilities (`transfer`, `ledgerApi`, `popup`, `restore`)
    //     the registry previously could not express at all — which is why
    //     `requiredCapabilities: ['transfer']` matched zero wallets while every
    //     adapter implemented it.
    //
    // Compactions measured and kept: the D5 helper reduced to one expression
    // (-5 B), and the four capability branches replaced by a table (-8 B here,
    // -4 B on the sdk entry). No unrelated hunt: paying for a correctness fix
    // with an optimisation elsewhere is the trade rejected on the error
    // classifier, and it stays rejected.
    //
    // Measured 43.96 kB. 44 kB leaves ~40 B.
    //
    // MOVED A THIRD TIME, for the error classifier. This one is a correctness
    // fix, not a feature, and that distinction is the whole reason it was
    // allowed to move: the alternative was leaving a classifier that told a
    // dApp the user had clicked cancel when no prompt was ever drawn. Nightly
    // refusing because the tab was unfocused ("Connect request rejected - tab
    // is not active") was reported as USER_REJECTED, because classification was
    // a substring scan over prose.
    //
    // What the bytes bought:
    //   - WalletRefusedError as a REAL class, not just a code, so a dApp can
    //     `instanceof` a wallet's own refusal and tell it apart from a user
    //     cancellation. Dropping the class was measured (below) and rejected.
    //   - Structured-signal classification: `err.name` and EIP-1193 4001 first,
    //     then phrasing that actually names the user, then a refusal that is
    //     explicitly NOT the user's.
    //
    // The AbortSignal that makes a connect timeout actually cancel measured at
    // ZERO bytes here — reverting client.ts entirely moved neither budget. The
    // cost is all in the classifier and the class.
    //
    // Four compactions measured, 49 B recovered, two more REJECTED — recorded
    // so the next person does not re-run them:
    //   - merging the two user-detection regexes and the duplicate return
    //     path: -26 B, KEPT.
    //   - slimming WalletRefusedError's constructor to take one details object
    //     instead of a separate originalMessage argument: -6 B, KEPT.
    //   - dropping the class entirely for `new PartyLayerError(..., 'WALLET_REFUSED')`:
    //     -17 B, REJECTED. It buys almost nothing and costs consumers
    //     `instanceof`, and it still would not have cleared the gate.
    //   - replacing the regex with `message.includes('user') && /reject|.../`:
    //     -35 B, REJECTED. It matches "rejected by the wallet, contact user
    //     support", which is the exact class of false positive being fixed.
    //
    // If a FUTURE increase is for a feature rather than a correctness fix, it
    // should be held to a harder standard than this one was.
    //
    // Measured 43.75 kB after the four passes above. 43.8 kB leaves ~50 B.
    //
    // ── FOURTH INCREASE: 44 kB -> 44.25 kB ──────────────────────────────────
    //
    // The comment above says a fourth move is held to a higher bar than the
    // three correctness raises cleared. This is the argument that it clears it,
    // written here rather than only in the pull request.
    //
    // WHAT WAS WRONG. The Loop adapter declared the `events` capability while
    // containing no dispatch of any kind, and Loop's provider exposes no
    // subscription surface at all — no `on`, no `addListener`, in 0.13.2 or in
    // 0.13.4. By this repo's own rule (announce-adapter.ts pushes `events` only
    // when a provider `on` exists) the claim was false. Separately,
    // `onTransactionUpdate` went to ctx.logger.debug and nowhere else. Per the
    // vendor's own README, `submitTransaction` is an ASYNC path whose receipt is
    // a submission acknowledgement, and the ledger outcome arrives only on that
    // hook. So a consumer submitting through Loop could never learn whether the
    // transaction committed, or why it failed.
    //
    // A false capability claim plus a discarded transaction outcome is not a
    // feature. It is the same class as the three raises above — `installed`
    // lying about presence, the error classifier misreading a wallet refusal as
    // a user rejection, the registry unable to express `transfer`. This entry
    // pays because packages/sdk/src/builtin-adapters.ts imports LoopAdapter, so
    // adapter code lands in this bundle.
    //
    // WHY IT COST MORE THAN THE MINIMUM. There were two honest options: delete
    // the `events` claim, or build the surface that makes it true. The cheaper
    // one is deletion — it would have cost negative bytes. We took the more
    // expensive one: a listener registry and an `on('txStatus', handler)`
    // matching the Console adapter's signature, fed by the one hook a dApp can
    // actually reach. That choice is the reason this raise exists, and it is
    // recorded so the next reader sees a deliberate trade rather than drift.
    //
    // WHAT WAS NOT DONE TO PAY FOR IT. `commandId` and `submissionId` are passed
    // through to subscribers and were NOT dropped, though removing them would
    // have recovered most of the overage. They are how a consumer correlates a
    // Loop transaction with their own records. Dropping data to save bytes is a
    // smaller version of the defect this change fixes, and it was rejected on
    // that ground rather than on measurement.
    //
    // Scope kept honest instead: only `txStatus` is declared, because
    // `loop.init()` accepts only `onAccept`, `onReject` and `onTransactionUpdate`
    // — the full ProviderHooks is a Provider CONSTRUCTOR parameter in a private
    // field with no setter, and the SDK builds the Provider itself. Declaring
    // `sessionExpired` would have cost bytes for an event we could never raise.
    //
    // TWO BUDGETS MOVED TOGETHER FOR THIS CHANGE, AGAIN. The react-native
    // headless entry moved to 44.5 kB for the same Loop change, because
    // builtin-adapters.ts imports LoopAdapter and both bundles reach it. See
    // that entry for the fuller note — including that this file's own
    // "check EVERY budget the changed code reaches" warning, written after the
    // installGuard incident, caught its own author here in the opposite
    // direction: a cost measured on one bundle and reported as the whole cost.
    //
    // Measured 44.13 kB. 44.25 kB leaves ~120 B.
    //
    // Raised again from 44.25 kB when @partylayer/adapter-loop moved to
    // @fivenorth/loop-sdk ^0.15.1, the version that knows Loop's new wallet
    // domain (wallet.*.looptech.io) and opens signing on the domain the user
    // connected through. Under ^0.13.0 a devnet transfer failed in the wallet
    // with "Prepared transaction not found". The cost is the vendor's: 0.15.1
    // replaces the connect overlay with a modal rendered in a shadow root and a
    // QR built as SVG through DOM APIs (fivenorth-io/loop-sdk#91). The Loop SDK
    // is not lazy-loaded (LAZY_WALLET_SDKS names Cantor8 only), so it is in this
    // bundle. Measured 47.00 kB; 47.5 kB leaves about 0.5 kB of headroom.
    // Default wallet catalog and contract validation add about 1.2 kB gzip.
    // Official SDKs and configured transports remain separate lazy chunks. Measured 48.2 kB.
    // Revision guards and serialized session writes add ~0.45 kB; measured ~48.6 kB.
    // The bridge previously emitted executed with a command id as updateId and
    // completionOffset=0, treated a hash as a signature, and called sign-only on
    // combined-only wallets. Real payload validation and no-retry/session guards
    // add ~0.34 kB. Provider 249 / SDK 268 tests cover the corrected boundaries.
    // Measured 49.00 kB after concise error messages; retain ~0.25 kB of headroom.
    // Official native ownership, abort/identity guards and the stable provider
    // facade add ~3.5 kB. Discovery runtime stays a separately loaded chunk.
    // Shared request/receipt command correlation adds ~0.12 kB; measured 52.85 kB.
    // Re-verifying persisted registry bytes and bounding storage startup add ~0.38 kB.
    // Wallet integration hardening adds ~1.4 kB, all on the connect/submit path, so none of
    // it can be code-split: connect plans kept and re-warmed after disconnect, failure
    // and switch (the popup must open inside the click), `prewarm()`, retiring the old
    // wallet only after the new one connects, aborting in-flight connects on
    // disconnect/destroy, re-emitting adapter txStatus/sessionExpired, session-bound
    // calls, and the shared receipt contract (UUIDs never become update ids, unknown
    // outcomes are never reported as failures). Measured 54.9 kB; ~0.35 kB headroom.
    // Review fixes add ~1.85 kB more (measured by input: client +3.0 kB min, Loop
    // +1.3 kB, Vala +1.15 kB, provider +0.3 kB, registry-client +0.2 kB): only
    // Canton update ids become receipts for every adapter, post-dispatch errors are
    // unknown outcomes instead of failures, one terminal tx:status per command, Loop
    // never fails an unsent command id or revokes a saved authorization on abort,
    // and Vala bridges a lagging status after a proven login. This entry also counts
    // the lazily loaded hosted wallet and Loop chunks, which load only on use.
    // Measured 56.77 kB; ~0.33 kB headroom.
    // A second round of independent bug hunts across every wallet adds ~4.15 kB
    // gzip, all correctness, no feature. Measured by input against the previous
    // head (minified): client +4.8 kB, Loop adapter +3.0 kB, the lazily loaded
    // hosted chunks +4.7 kB (Cauri +1.7, Walley +1.6, Vala +0.9, window +0.5),
    // core +0.4 kB, provider +0.2 kB. What it buys: a command is never reported
    // failed when it may have committed (an unsent attempt, a reused Loop id, a
    // closed window, a lost reply), Vala and Cauri receipts are tied to the
    // app's command id, Cauri survives a stream reconnect, Walley reports an
    // expired session, wallets on the wrong network are no longer accepted
    // silently, announced extensions restore and read the ledger, and a native
    // asProvider submission reports tx:status. The hosted share loads only when
    // that wallet is used. Measured 60.93 kB; ~0.32 kB headroom.
    // A third round of bug hunts adds ~3.8 kB gzip, again all correctness.
    // Measured by input against the previous head (minified): Cantor8 adapter
    // +5.3 kB (restore that checks the live vendor login, closed-window and
    // abort handling, blocked-window and closed-window error codes, command ids
    // and update ids on its tx status), client +4.8 kB (closed and blocked
    // window rules for every discovery wallet, hosted deadlines that close the
    // window, a best-effort disconnect, requestTransfer's outcome contract),
    // core +1.6 kB (the shared submit-error mapping, JSON-RPC errors kept at
    // err.error, 4100 as an expired session, short network aliases), provider
    // +0.8 kB (approvals no longer cut off at 30 s). Measured 64.74 kB.
    // EXPECTED TO COME BACK DOWN: Cantor8 has no CIP-0103 support and is the
    // largest share; it belongs behind a lazy loader like WalletConnect and
    // Bron, and LoopAdapter leaves the default list when Loop moves onto the
    // generic discovery path. Lower this limit in that change.
    // Round 3b adds ~0.37 kB, all outcome correctness in the default adapters:
    // Cantor8 ends a signature or submission whose wallet window closed (the
    // SDK never settles it) and reports the SDK ending its session (~0.27 kB);
    // Nightly marks pre-submission failures definite and its error answer
    // unknown (~0.1 kB). Shortening the new messages saved 20 B. Measured
    // 65.11 kB.
    // CAME BACK DOWN for Cantor8: the default client now imports its adapter
    // on demand (default-wallets.ts), only where the registry offers Cantor8,
    // so it is listed in LAZY_WALLET_SDKS like WalletConnect and Bron. The
    // deprecated ConsoleAdapter re-export is tree-shaken from this import and
    // moved nothing. Measured 65.31 kB before (the head had drifted up from
    // 65.11 kB) and 62.88 kB after: -2.43 kB. 63.4 kB leaves ~0.5 kB of
    // headroom. LoopAdapter is the remaining share expected to leave when Loop
    // moves onto the generic discovery path.
    // G1–G5 generic guards (+~2.3 kB); comes back down when LoopAdapter leaves
    // the default list (L4). They are the bridges' call-answer-wins holding of
    // pushed failures, the client's dispatched command id record (in-flight and
    // reused-id refusals, pushed-failure outcomes) and its holding for typed
    // transfers, canonical ledger query placement, the native status-blip and
    // user-switch filter, and the discovery bridge's transfer hook and network
    // support. Shortening the new messages saved 40 B. Measured 64.62 kB, then
    // 65.17 kB after the review follow-ups (N1–N5), 65.32 kB after F1/F2.
    // The hosted Loop profile (L1) adds about 1.76 kB, all of it the lazily
    // loaded `#partylayer-hosted-loop` chunk, which this entry counts with the
    // other hosted chunks; the initial createPartyLayer path does not load it,
    // and the default client does not reach it yet (LoopAdapter still
    // registers eagerly). Loop's own SDK stays in LAZY_WALLET_SDKS. Comes back
    // down by more than this when LoopAdapter leaves the default list (L4).
    // The PR #401 review fixes add ~0.35 kB (measured 67.07 -> 67.42 kB): the
    // Loop chunk reports every post-send 4100 as unknown and Loop's
    // pre-dispatch refusals as not sent, and LoopAdapter refuses to initialize
    // Loop a second time after the generic path did. Shortening the new
    // messages saved ~60 B. ~0.28 kB headroom.
    // The inert hosted Console mobile profile adds 2.35 kB (67.45 -> 69.80 kB
    // measured), all of it the lazily loaded `#partylayer-hosted-console-mobile`
    // chunk, which this entry counts with the other hosted chunks. The initial
    // createPartyLayer path does not load it, and no registry channel lists
    // `console-mobile` yet, so the default client never reaches it. Console's
    // own SDK 3.x is in LAZY_WALLET_SDKS: the chunk imports it only on the first
    // connect or restore. The chunk is larger than Loop's because Console's SDK
    // has no CIP-0103 provider: the profile is the CIP-0103 request adapter, and
    // it settles what the vendor leaves pending (a failed send, an ended relay
    // session). The PR #402 review fixes add ~0.17 kB to that chunk (a refusal
    // after a pushed `signed` stays unknown, the stored-session marker for
    // ConsoleAdapter, giving the page back on a failed load): measured
    // 69.97 kB, ~0.13 kB headroom.
    //
    // The e2e transaction audit fixes add ~2.4 kB (69.97 -> 72.37 kB measured),
    // all on paths that decide whether a payment may have committed and so
    // cannot be lazy: the submit path's unknown-after-dispatch, pushed signed
    // and pushed commit rules (dispatched-commands), the identical-request
    // in-flight guard and monotonic tx:status, the session ending on a 4100,
    // the hosted window rules (close on a failed transaction, the window's own
    // verdict, the after-close outcome bound), and the ledger reader's paging to
    // the ledger end, error-body detection and NDJSON completions. Error texts
    // were kept short. 72.75 kB keeps ~0.38 kB of headroom.
    // RAISED for the session-lifecycle correctness fixes of the end-to-end
    // connect and session audit (~1.12 kB, 70.02 -> 71.14 kB measured). All of
    // it runs on the connect and restore path, so none of it can be lazy:
    //   - a saved session the wallet could not be asked about is kept and
    //     retried (adapter registered, announce, re-list, online, visible)
    //     instead of being deleted on every offline or slow reload;
    //   - removal compares the stored session id, so one tab cannot delete
    //     another tab's newer session;
    //   - disconnect always ends locally, expiry is reported once;
    //   - a refused switch is not announced as a switch, and session events
    //     say why they fired;
    //   - a superseded connect is a typed cancellation and aborts its prompt;
    //   - an aborted native connect frees the owner inside the click;
    //   - the extension channel checks liveness before connect.
    // Shortening the new messages recovered ~90 B. ~60 B headroom remains.
    //
    // Then +0.14 kB (71.14 -> 71.28 kB measured) for three transaction-side
    // safety fixes on the same path: a remote wallet's approval window closes
    // however the outcome wait ends (no approving after "unknown"), a session
    // records that its network was assumed (strict refuses it on mainnet), and
    // a Ledger API refusal keeps the wallet's JSON-RPC code on the bridge.
    // ~70 B headroom.
    // COMBINED: all fix-wave branches together measured react 39.22 kB, sdk 73.8 kB.
    //
    // Then +0.55 kB (74.64 kB measured on fix wave 2) for fund-safety and
    // session fixes on the submit and connect paths: a signed push for a
    // wallet-chosen command id makes a later refusal unknown (anonymous
    // submit, asProvider, requestTransfer); a write re-checks an assumed
    // network as reads did; a ledgerApi 4100 no longer ends the session; a
    // refused session releases the wallet side; a click cancels a silent
    // restore probe; listWallets retries a deferred restore at most every 5 s.
    // ~100 B headroom.
    //
    // Then +0.1 kB (74.82 kB measured) for the final-review fixes: a pushed
    // commit is sticky for calls without a command id, strict refuses a write
    // on an assumed network it cannot re-check, a click on the wallet being
    // restored keeps its source, and the restore throttle starts only when a
    // restore is deferred. Sharing the unknown-outcome messages and builder
    // between the id-bound and unbound paths was tried and saved nothing
    // after gzip. ~30 B headroom.
    //
    // Then +0.65 kB (75.41 kB measured) for WalletConnect setup guidance: the
    // client checks the app's project id (empty, whitespace and placeholder ids
    // such as YOUR_PROJECT_ID never reach the relay) and a development build
    // prints one warning naming the Reown dashboard. The messages are also
    // the public getWalletConnectSetup() result. A RegExp literal instead of a
    // constructed one keeps it out of bundles that never check an id. ~90 B headroom.
    // CAME BACK DOWN, as promised above, when Loop and Nightly moved onto the
    // generic CIP-0103 paths: the default client no longer registers
    // LoopAdapter or NightlyAdapter (default-wallets.ts), so neither class is
    // reachable from createPartyLayer any more; the deprecated re-exports are
    // tree-shaken from this import. Loop now loads through the lazily loaded
    // hosted Loop chunk this entry already counted. The loader's default Loop
    // hosts add a few bytes. Measured 74.82 kB before and 64.95 kB after
    // (-9.87 kB). 65.25 kB leaves ~0.3 kB of headroom. No other budget moved:
    // react-native and react never reached either adapter.
    // COMBINED with the WalletConnect setup check: 65.61 kB measured.
    // COMBINED with the fresh-developer fixes (typed errors, multi-tab follow): 66.28 kB.
    // COMBINED with WalletConnect setup: 76.11 kB measured; drops ~10 kB when
    // Loop and Nightly leave the eager default list (#411).
    // MERGED, #411's generic Loop/Nightly default plus main's WalletConnect
    // setup check (#412): 66.28 kB measured. 66.6 kB leaves ~0.3 kB of headroom.
    // 2026-12-17 CIP-0103 reference parity: the provider answers with the
    // wallet's own ConnectResult, reports a native disconnect as the wallet's
    // status, forwards messageSignature, parses the bridge Ledger API body and
    // maps every CIP-0103 error code as the reference dApp SDK does (~0.55 kB).
    // Measured 67.15 kB.
    // 2026-12-21 wallet ledger rate limits: RATE_LIMITED (RateLimitedError and
    // the signal reader that recognises -32005 and each wallet SDK's HTTP 429
    // message, so a rate limited read is no longer TRANSPORT_ERROR or
    // INSUFFICIENT_TRAFFIC), and sharing one in-flight wallet call between
    // identical concurrent ledger reads of one session. Measured against the
    // same build without the change: 67.28 kB before, 68.31 kB after (+1.03 kB).
    // react-native: headless client moved by the same +1.0 kB (it bundles the
    // sdk client source) and stays well inside its budget. 68.6 kB leaves
    // ~0.3 kB of headroom.
    // 2026-12-22 outage fixes: a wallet that is connected but off its network
    // fails restore with a reason, telemetry keeps a pending count and runs one
    // flush at a time, and the ledger reader tells a lasting refusal of the
    // ledger end from a transient one. Measured 68.31 kB before, 68.61 kB after
    // (+0.30 kB). react-native's headless client stays inside its budget.
    // 68.9 kB leaves ~0.3 kB of headroom.
    limit: '68.9 kB',
  },
];
