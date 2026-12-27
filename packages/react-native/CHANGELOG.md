# @partylayer/react-native

## 7.0.0

The major number follows the optional `@partylayer/sdk` peer, now ^0.27.0. React Native apps have nothing to change.

### Patch Changes

- b743552: Package pages on npm describe PartyLayer the same way, show the wallet picker and link to the live demo. The single-wallet packages now point dApp developers to `@partylayer/react`, which already includes them. The React and SDK pages say that WalletConnect's packages have their own license.
- 7277ab7: WalletConnect support is now a separate install, so apps that do not offer it no longer download WalletConnect's packages or meet their license.

  If you use WalletConnect, install `@partylayer/adapter-walletconnect` and change `walletConnect={{ projectId }}` to `walletConnect={walletConnect({ projectId })}`, with `walletConnect` imported from that package. Apps that do not use WalletConnect change nothing. See https://partylayer.xyz/docs/migration#react-4-0.

- Updated dependencies [b743552]
- Updated dependencies [7277ab7]
  - @partylayer/sdk@0.27.0
  - @partylayer/session@1.1.16
  - @partylayer/provider@0.8.2
  - @partylayer/core@0.21.0
  - @partylayer/registry-client@0.8.4

## 6.0.0

### Patch Changes

- c61df72: A wallet ledger proxy that refuses reads for too many requests is now reported as `RATE_LIMITED` (`RateLimitedError`), on every wallet.

  Wallet reads (`client.ledgerApi`, `useLedgerApi`, `createWalletLedgerReader`, the holdings hooks) go through the connected wallet's own ledger proxy, which may rate limit them. Until now such a refusal reached the app as `TRANSPORT_ERROR`, and on the `asProvider()` bridge path as `INSUFFICIENT_TRAFFIC`, which told users to top up traffic they did not need.
  - New error code `RATE_LIMITED` and class `RateLimitedError` (`retryable: true`), exported from `@partylayer/core` and `@partylayer/sdk`. `details.rpcCode` and `details.httpStatus` keep what the wallet reported. Nothing was read or written and the session stays connected. PartyLayer never retries it.
  - Recognised signals, read from the shipped wallet SDKs: CIP-0103 `-32005`, which 5N Loop's SDK and the reference CIP-0103 transport send for an HTTP 429 and which the Console, Send, Supanova and Vala SDKs define or pass through from the wallet; and an HTTP 429 named in the SDK's error message (Walley, Cauri, Supanova). An HTTP 413 sent as `-32005` is not a rate limit. A wrapped error is read through its `cause`.
  - `toPartyLayerError` (`@partylayer/provider`) maps a bare `-32005` answering a method that dispatches no command to `RATE_LIMITED` (an HTTP 413 to `INVALID_REQUEST`). Answering `prepareExecute`, `prepareExecuteAndWait` or an unnamed method it stays `INSUFFICIENT_TRAFFIC`, and on submissions nothing changes in the SDK either.
  - Remote wallets (`createRemoteWalletAdapter`): an HTTP 429 is CIP-0103 `-32005`, as the reference transport sends it, and a rate limited restore keeps the saved session instead of dropping it.
  - Concurrent identical wallet ledger reads for the same session (any GET, and the active-contracts, completions and update-by-id POST reads) are sent to the wallet once and every caller gets the answer. Only the in-flight request is shared: nothing is cached, and writes, other sessions and other networks are never shared.
  - `@partylayer/react-native` bundles the SDK client, so its headless client gets the same `RATE_LIMITED` reporting and read sharing.

- Updated dependencies [c61df72]
  - @partylayer/core@0.20.0
  - @partylayer/provider@0.8.1
  - @partylayer/sdk@0.26.0
  - @partylayer/registry-client@0.8.3
  - @partylayer/session@1.1.15

## 5.0.0

### Patch Changes

- Updated dependencies [a2530d6]
- Updated dependencies [973b6db]
- Updated dependencies [8918206]
  - @partylayer/provider@0.8.0
  - @partylayer/sdk@0.25.0
  - @partylayer/core@0.19.0
  - @partylayer/session@1.1.14
  - @partylayer/registry-client@0.8.2

## 4.0.1

### Patch Changes

- 0098f63: README fixes: relative links that returned 404 on npmjs.com are absolute. The React Native README now says it covers 4.x and explains the 3.0 and 4.0 majors (they follow the `@partylayer/sdk` peer range).
- Updated dependencies [fa1a742]
- Updated dependencies [d97c827]
- Updated dependencies [0098f63]
  - @partylayer/sdk@0.24.1
  - @partylayer/provider@0.7.2

## 4.0.0

### Minor Changes

- bedeae9: Redesigned connect button, wallet modal and account menu.
  - **Party ids** show as `hint::abcd…wxyz`: the hint plus fingerprint characters, never the hint alone, without the `1220` prefix every party shares. The new `formatPartyId` export (in `@partylayer/core`, re-exported by `@partylayer/react`) gives this short form, a screen-reader label and the full id. `truncatePartyId` is unchanged and now deprecated.
  - **Visible keyboard focus** on every control, and hover and press styles in one stylesheet instead of JavaScript handlers. The theme gains optional tokens (`focusRing`, network chip colours, badge colours, QR colours, `shadows`, `motion`, `modalWidth`, `zIndex`, `fontFamilyMono`); existing themes work unchanged.
  - **Primary buttons in the modal use the theme's `primaryForeground`**, so dark accents get readable labels.
  - **Mobile**: at 560px and below (or a touch screen up to 768px) the modal and the account menu become bottom sheets, with no backdrop blur and safe-area padding.
  - **Wallet list**: the last wallet used on this network is listed first, marked "Last used" (wallet id and network only, in `localStorage`; turn off with `rememberLastWallet={false}` on `PartyLayerKit` or `WalletModal`). Loading shows skeleton rows. A wallet that answers within 150 ms goes straight to its result without a connecting flash, and after 8 seconds a hint says where the request may be.
  - **QR pairing**: a Copy link button (only for a WalletConnect `wc:` link or an allowlisted wallet page). Custom-scheme links open in the same tab.
  - **Connected button**: a network chip on Devnet and Testnet (`showNetwork`), "Wrong network" in the normal font, the wallet's registry name for `connectedLabel="wallet"`, and a ring on the avatar while a transaction is waiting for approval or its outcome is unknown.
  - **Account menu**: Copy party ID (copies the full id), a callout when a transaction's outcome is unknown, and Disconnect asks for confirmation while a transaction is open, with "Stay connected" as the default.
  - **Screen readers**: the dialog is labelled by each view's heading, focus moves to that heading on every view change, and one polite live region announces loading, search results and copy feedback.
  - **Smaller initial bundle**: the wallet picker loads on demand (prefetched on hover, focus and idle). The initial connect surface drops from 29.9 kB to 23.2 kB gzip.
  - 25 new strings in all 14 languages.
  - **React Native**: pressing the connected `ConnectButton` opens an account sheet (network, Copy party ID through the new `onCopy` prop, Disconnect, Cancel) instead of disconnecting at once. Both sheets have top-only corners and a handle. Every chrome string can be translated with the new `messages` prop (`defaultMessages` holds the English), connect errors show per-code copy instead of the adapter's raw message, native wallets get a CIP-0103 badge, and `lastWalletStorage` lists the last connected wallet first.

### Patch Changes

- 8f4e619: `useAccountEffect` fires `onDisconnect` for wallet A and then `onConnect` for wallet B again when the user switches wallets. Since the session store stays `connected` through a switch, the hooks had no status change to react to, so per-account work (sign-in, data loads) never ran for the new wallet, and nothing fired at all when both wallets used the same party. The session store now emits `session:switched { previous, current }` once the new wallet's accounts are applied, and the React, Vue and React Native hooks use it.
- d6b090b: - The v1 React `useSubmitTransaction` refuses a second call while one is running (it returns `null` without reaching the wallet) and exposes `outcome` (`unknown`, `failed` or `rejected`) so an app can tell a payment that may still commit from one that did not. React Native's sign, submit and ledger hooks refuse a second call while one is running too.
  - `optimisticMutationOptions` keeps the optimistic value when the write's outcome is unknown instead of rolling back as if it failed; the `onSettled` refetch shows the truth.
- ee6f2e3: Connects in React Native can now be cancelled, and a stale result no longer overwrites current state.
  - `ConnectModal` passes an abort signal to every connect and aborts it when the sheet is closed, Cancel is pressed, the modal unmounts or the client changes. A later approval in the wallet app no longer connects a session the user dismissed or calls `onClose` again.
  - `useConnect` gives each attempt its own id and signal. A new attempt, a client swap or unmount aborts the previous one, and its late success or failure is ignored: the old client's session no longer appears on a new client, and a superseded attempt no longer switches the hook to `error` while another wallet is connected. A caller's own `signal` is still honoured.

- c39ebfd: React Native hook and UI fixes:
  - `useConnect` no longer shows the previous client's restored session after the app swaps clients during a restore.
  - `useWallets` applies only its newest load. A late list from the previous client (for example a devnet list after a swap to mainnet) no longer replaces the current list, and an older load that fails after a newer refetch succeeded no longer shows the error screen.
  - `ConnectModal` explains an empty wallet list and offers Try again, instead of showing a blank sheet.
  - A failed disconnect from `ConnectButton` no longer raises an unhandled promise rejection. `useConnect().error` now reports the failure.
  - `WalletIcon` tries a new logo URL again after an earlier one failed.
  - `useAccountEffect` mounted while a session is already connected no longer fires `onConnect` when the network or error state later changes.

- 58d22bc: `PartyLayerProvider` no longer rebuilds its session store on every parent render when `sessionOptions` is written inline. Before, the status flickered, reconnect timers were lost and `on()` subscriptions stopped firing. Options are now compared by content, and callbacks such as `onInvalidate` reach the latest render. The store now subscribes to the client only once it mounts, so a render that never commits (static or server rendering on Expo web) leaves no listener behind. The docs now say that the client's `asyncStorage` is what restores a session after an app restart; the provider prop alone does not.
- fd0d6fe: The connect modal now marks a wallet that the registry flags as beta with a small "Beta" badge, as the React picker already does, and the row's screen-reader label says "(beta)".
- 6fef3ae: `useSubmitTransaction` (the React v1 hook and the React Native hook) no longer lets an app send again after an `unknown` outcome, which may still commit. It now exposes `hasUnresolved` and `acknowledgeUnknown()`: while `hasUnresolved` is true every later submit is refused without reaching the wallet (React returns `null` with an `UNRESOLVED_TRANSACTION` error, React Native rejects with that code), until the app has checked the ledger and acknowledges. The React Native hook also reports `outcome`, and its `reset()` no longer clears an unknown outcome.
- Updated dependencies [8f4e619]
- Updated dependencies [7c29035]
- Updated dependencies [765997d]
- Updated dependencies [24f4e2d]
- Updated dependencies [3fb3bee]
- Updated dependencies [c834058]
- Updated dependencies [9ec83a5]
- Updated dependencies [bedeae9]
- Updated dependencies [e0a3c60]
- Updated dependencies [d2b4bb2]
- Updated dependencies [3a3aca0]
- Updated dependencies [2aaa828]
- Updated dependencies [d2b4bb2]
- Updated dependencies [74fc545]
- Updated dependencies [3a3aca0]
- Updated dependencies [342fc14]
- Updated dependencies [4bdcda1]
- Updated dependencies [e9aa893]
- Updated dependencies [9d75806]
- Updated dependencies [03fdd4d]
- Updated dependencies [eb45852]
- Updated dependencies [083271a]
- Updated dependencies [4aa71d7]
- Updated dependencies [474388d]
- Updated dependencies [7388d5a]
- Updated dependencies [a970155]
- Updated dependencies [db1de80]
- Updated dependencies [42feecd]
- Updated dependencies [f5600c8]
- Updated dependencies [adfcfa1]
- Updated dependencies [1e8336b]
- Updated dependencies [4184ebf]
- Updated dependencies [9ec83a5]
- Updated dependencies [a51c5c5]
- Updated dependencies [a51c5c5]
- Updated dependencies [199197c]
- Updated dependencies [7fb9482]
- Updated dependencies [4d2a197]
- Updated dependencies [8433fe8]
- Updated dependencies [dd4bd97]
- Updated dependencies [ff7c827]
- Updated dependencies [237a401]
- Updated dependencies [861678b]
- Updated dependencies [fe871ad]
- Updated dependencies [8d876ee]
- Updated dependencies [64f1519]
- Updated dependencies [c9a1007]
- Updated dependencies [b2a04b8]
- Updated dependencies [5ce72cc]
- Updated dependencies [5ce72cc]
- Updated dependencies [aa579b0]
- Updated dependencies [ea0e116]
- Updated dependencies [f91be92]
- Updated dependencies [fa3af77]
- Updated dependencies [d02605b]
- Updated dependencies [4117c7f]
- Updated dependencies [dd4bd97]
- Updated dependencies [22af733]
- Updated dependencies [4fa887f]
- Updated dependencies [b93f45c]
- Updated dependencies [15cf41c]
- Updated dependencies [f7f3b56]
- Updated dependencies [54d8274]
- Updated dependencies [4390a53]
- Updated dependencies [bcb50f5]
- Updated dependencies [7a44e16]
- Updated dependencies [dd4bd97]
- Updated dependencies [ae60c63]
- Updated dependencies [b7e173b]
- Updated dependencies [89c42b9]
- Updated dependencies [952f878]
- Updated dependencies [9ec83a5]
- Updated dependencies [311bb3e]
- Updated dependencies [1ee22f1]
- Updated dependencies [3a2e43a]
- Updated dependencies [e382bb0]
- Updated dependencies [b10757a]
- Updated dependencies [9ec83a5]
- Updated dependencies [9ec83a5]
- Updated dependencies [0ac3527]
- Updated dependencies [c278775]
- Updated dependencies [8a78056]
- Updated dependencies [b2116d1]
  - @partylayer/session@1.1.13
  - @partylayer/sdk@0.24.0
  - @partylayer/provider@0.7.1
  - @partylayer/core@0.18.0
  - @partylayer/registry-client@0.8.1

## 3.0.0

### Patch Changes

- Updated dependencies [f76ab93]
- Updated dependencies [b2afa50]
- Updated dependencies [fb850b6]
- Updated dependencies [1bdfc91]
- Updated dependencies [29304bb]
- Updated dependencies [1d7d069]
- Updated dependencies [1322175]
- Updated dependencies [a8ec26d]
- Updated dependencies [69815ae]
- Updated dependencies [2daace8]
- Updated dependencies [cfdfd27]
- Updated dependencies [5341ff4]
- Updated dependencies [a31c1d2]
- Updated dependencies [a50ae97]
- Updated dependencies [db59186]
- Updated dependencies [f8d35f2]
- Updated dependencies [f6a1795]
- Updated dependencies [f9a86cc]
- Updated dependencies [8385e89]
- Updated dependencies [7a0f298]
- Updated dependencies [01683e7]
- Updated dependencies [2d60334]
- Updated dependencies [b6a7f86]
- Updated dependencies [2049393]
- Updated dependencies [4f778a4]
- Updated dependencies [16c83aa]
- Updated dependencies [c04b450]
- Updated dependencies [978089f]
- Updated dependencies [2c5381a]
- Updated dependencies [d6d4d36]
- Updated dependencies [9f224c4]
- Updated dependencies [2dcd6ce]
- Updated dependencies [32e9137]
- Updated dependencies [b4ba2ad]
- Updated dependencies [b2afa50]
- Updated dependencies [48b0d08]
- Updated dependencies [885606f]
- Updated dependencies [fc98cb2]
- Updated dependencies [e012ddf]
- Updated dependencies [6495004]
- Updated dependencies [40adfe0]
- Updated dependencies [962aeb6]
- Updated dependencies [68322ea]
- Updated dependencies [5610be9]
- Updated dependencies [ef5c56f]
- Updated dependencies [038392e]
- Updated dependencies [5bcf8a7]
- Updated dependencies [b2afa50]
- Updated dependencies [cc15ac6]
- Updated dependencies [f76ab93]
- Updated dependencies [418d294]
  - @partylayer/sdk@0.23.0
  - @partylayer/provider@0.7.0
  - @partylayer/registry-client@0.8.0
  - @partylayer/core@0.17.0
  - @partylayer/session@1.1.12

## 2.0.0

### Major Changes

- 727c1b3: Bundle PartyLayer's own native client implementation into React Native so native installations no longer pull the browser SDK or wallet vendor dependency graph. Keep AsyncStorage 2.x supported, expose the bundled constructor, and accept external SDK clients through a structural public client interface. Preserve React Native Web's browser factory through the browser export condition and explicit `/web` entry with an optional SDK peer; web applications install the SDK explicitly. Separate shared SDK configuration types from browser-only wallet configuration so native declarations remain self-contained.

### Patch Changes

- Require a secure platform random source for new connections; native runtimes without global WebCrypto can provide `crypto.randomBytes` alongside their crypto implementation. Invalid legacy SDK caches require reconnect instead of weak cryptography fallbacks.
- Updated dependencies [727c1b3]
- Updated dependencies [d47df49]
- Updated dependencies [d47df49]
  - @partylayer/sdk@0.22.1

## 1.0.5

### Patch Changes

- Updated dependencies [6163ee3]
  - @partylayer/core@0.16.0
  - @partylayer/sdk@0.22.0
  - @partylayer/session@1.1.11

## 1.0.4

### Patch Changes

- Keep CSS radius parsing linear for long malformed theme values.

- Updated dependencies [64ac2e1]
- Updated dependencies [64ac2e1]
  - @partylayer/sdk@0.21.0

## 1.0.3

### Patch Changes

- ea0de53: Describe Canton Network wallet integration, CIP-0103 support and framework-specific entry points in npm metadata. Link packages to the relevant setup guides and improve discovery with relevant keywords. Runtime APIs and wallet capability contracts are unchanged.
- Updated dependencies [ea0de53]
  - @partylayer/sdk@0.20.1

## 1.0.2

### Patch Changes

- Match the web kit's accessible theme palettes and accent foreground/pressed-state
  contrast rules without importing DOM code. Preserve palette drift checks.

- Updated dependencies [817d357]
- Updated dependencies [2e07185]
- Updated dependencies
- Updated dependencies [882752f]
- Updated dependencies [0ebd598]
- Updated dependencies [8cb0f09]
- Updated dependencies [2e07185]
- Updated dependencies [8e08da9]
- Updated dependencies [86f1a7d]
  - @partylayer/core@0.15.0
  - @partylayer/sdk@0.20.0
  - @partylayer/session@1.1.9

## 1.0.1

### Patch Changes

- Updated dependencies [9e8ca31]
- Updated dependencies [18e7e42]
- Updated dependencies [2eee6b1]
- Updated dependencies [fbda51f]
  - @partylayer/core@0.14.0
  - @partylayer/sdk@0.19.0
  - @partylayer/session@1.1.8

## 1.0.0

### Major Changes

- 9015d18: Add the provider pattern, session and transaction hooks, a theme provider, and a complete connect modal.

  New: `PartyLayerProvider` holds the client, the sdk session, the wallet list and the shared session store. `useAccount`, `useSession` and `useAccountEffect` read that store; they require the provider. `useDisconnect`, `useSignMessage`, `useSignTransaction`, `useSubmitTransaction` and `useLedgerApi` take the client from the provider or from an explicit argument. `ThemeProvider` and `useTheme` supply a theme to components; `useTheme` falls back to the default light theme rather than throwing when there is no provider. `ConnectModal` runs the whole connect flow and takes no props but its visibility when the providers are present.

  The transaction hooks add no capability checking of their own: the sdk client guards each method and throws `CapabilityNotSupportedError`, which passes through unchanged, so a wallet that does not advertise a capability produces the same typed error the web path produces.

  `ConnectModal` drops its slide animation when the OS reduce motion setting is on, marks the sheet as a modal for screen readers with a polite live region for state changes, and takes an optional `insets` prop for safe areas. `WalletList` delegates to it, so existing callers get the same behavior.

  Documented and made fixable: on React Native the shared session store falls back to in-memory storage, because the default needs IndexedDB, so a session does not survive an app restart. Passing `asyncStorage` to `PartyLayerProvider` persists it.

  No new runtime or peer dependency.

  Not a breaking change for a 0.2.2 consumer despite the major: every 0.2.2 export is still exported with the same behavior, `useConnect(client)` and `useWallets(client, parameters)` still work with no provider, and the `client` and `theme` props on the components are now optional rather than removed. The major reflects the size of the new surface, not a removal. Two behavior notes: the connecting state now reads "Waiting for the wallet to respond..." instead of claiming the wallet app is being opened, and a hook given a new client identity resets its state, so a client constructed inside a component body should move to module scope or a `useMemo`.

### Patch Changes

- 63dcd1e: Correct the package's description of itself. The npm description and the shipped entry headers said "phase A, no UI" while the `./ui` entrypoint ships ConnectButton, WalletList, WalletIcon and the chrome icons, and internal "this PR" language had leaked into the published README and the ui entry header. The `deeplink` keyword is gone: `createReactNativeDeepLinkPlatform` is a `DeepLinkPlatform` building block for authors writing their own `WalletAdapter` around core's `DeepLinkTransport`, and the README now documents it that way with an example, rather than the client factory implying it installs a deep link transport. The README also shows the required AsyncStorage argument on the `.` entrypoint, where it previously showed it as optional, and documents the `./async-storage` subpath that provides the no-argument forms. The storage precedence JSDoc now matches the code: an explicit `storage` wins over `asyncStorage`. Documentation and metadata only; no runtime behavior changes.
- Updated dependencies [d25d850]
- Updated dependencies [4309023]
  - @partylayer/sdk@0.18.2
  - @partylayer/core@0.13.0
  - @partylayer/session@1.1.7

## 0.2.2

### Patch Changes

- Updated dependencies [4fb8c0f]
  - @partylayer/sdk@0.18.0

## 0.2.1

### Patch Changes

- Mark the package as free of import-time side effects (`"sideEffects": false`) so bundlers can tree-shake unused exports. The flag was in the repository but had never been published, so no installed version carried it and the measured tree-shaking never reached consumers; this is the change that delivers it. Verified per package that nothing runs at import beyond pure construction: no side-effect or asset imports, no writes to `window`, `globalThis`, or `global`, no prototype patching, and no import-time storage, DOM, or network access.
- Wallet icons whose SVG URL returns non-SVG content now fall back to the neutral wallet glyph instead of rendering nothing. The renderer fetches the SVG, checks the body is real SVG markup, and draws it with react-native-svg's `SvgXml`. Previously it used `SvgUri`, which fetches internally but does not report an error when the response is not SVG (for example a registry or CDN URL that returns an HTML landing page), so a bad URL rendered blank with no fallback. A failed fetch also falls back to the glyph.
- Updated dependencies
- Updated dependencies
  - @partylayer/sdk@0.17.0
  - @partylayer/core@0.12.1
  - @partylayer/session@1.1.6

## 0.2.0

### Minor Changes

- 482ec3e: Add the React Native compatibility layer (phase A), a headless package built on the
  framework-agnostic core.

  Core: the deep link transport's two platform primitives, opening a URL and subscribing
  to inbound callbacks, are now supplied through a DeepLinkPlatform rather than assumed.
  The browser platform is the default, so existing consumers behave exactly as before,
  and DeepLinkTransport accepts an optional platform in its constructor. New exports:
  DeepLinkPlatform, DeepLinkCallback, createBrowserDeepLinkPlatform. Nothing is removed
  or renamed.

  New package @partylayer/react-native: a React Native DeepLinkPlatform built on the
  Linking API, an AsyncStorage backed SessionStorage, and a headless client factory that
  wires the sdk with device session persistence. No UI components in this phase; those and
  an Expo demo follow later. Tested with the React Native modules mocked, since CI has no
  React Native runtime.

- 9ec61b6: Add the React Native connect UI (phase B2), behind a new "./ui" subpath so the headless
  "." entrypoint stays free of the SVG renderer.

  Components: ConnectButton (a Pressable reflecting the connect state, using the theme
  pressed color), WalletList (the connect modal over a FlatList with the core flow states:
  list, connecting and cancellable, error with retry, and dismiss on connect), WalletIcon,
  and the core chrome icons (close, back, error, spinner). Wallet logos are always real,
  never letters: PNG and JPG through Image, SVG through react-native-svg's SvgUri, and a
  neutral glyph fallback for an unknown format or a load failure.

  react-native-svg is declared as an OPTIONAL peer dependency, required in practice only
  for the ui entrypoint; the headless entrypoint never imports it, and the ui entrypoint
  throws a clear error when it is missing. On mobile the deep link transport opens the
  wallet app directly, so there is no QR screen to port from the web modal.

  Also ports the seven accent presets and the accent override capability into the RN theme
  (applyAccent, accentPresets), matching the web theme, and adds a drift test that fails
  when the copied theme data diverges from packages/react/src/theme.tsx.

- 488a9ea: Load the optional peers through static imports so a bundler can see them. The loaders
  previously read `require` through a variable, which Metro (on native and web) cannot
  resolve at build time, so the module was never bundled and the loader threw its "not
  installed" error at runtime even when the peer WAS installed. Opening the connect UI on
  web crashed for exactly this reason; the deep link and storage loaders carried the same
  latent pattern.
  - The `./ui` entrypoint statically imports react-native-svg. A consumer of `./ui` without
    it now gets a bundler resolution error at build time rather than a runtime crash. The
    headless "." entrypoint still never imports it.
  - `createReactNativeDeepLinkPlatform()` now defaults to a static `import { Linking } from
'react-native'`, so the no-argument call resolves. The optional parameter remains for
    injection and testing.
  - AsyncStorage is genuinely optional: the base `createAsyncStorage` and
    `createAsyncStorageAdapter` now REQUIRE the module to be passed, and a new
    `@partylayer/react-native/async-storage` subpath provides no-argument factories that
    statically import it (mirroring `./ui`). The "." entrypoint therefore never forces the
    AsyncStorage peer.

  This is a breaking signature change to `createAsyncStorage`/`createAsyncStorageAdapter`
  (now unpublished), and adds the `./async-storage` subpath. A web smoke in the Expo demo
  (`pnpm run web-smoke`) now guards against a reversion, since the mocked unit tests cannot
  catch bundler-invisible loading.

- f6b40dc: Add the React Native theme bridge and headless hooks (phase B1). No visual components.

  Theme bridge: convert a PartyLayerTheme into a React Native ready object. Colors pass
  through verbatim (React Native accepts hex and rgba). Three fields are adapted:
  borderRadius is parsed from a CSS length into a number (px and rem with a 16px rem
  base, falling back to 10), overlayBlur is dropped in favor of an opaque overlay color
  derived from colors.overlay, and primaryHover is exposed as a pressed color for
  Pressable states. The six theme families are copied into the package as pure data,
  because the react theme module is only reachable through a DOM bound entrypoint.

  Headless hooks built on the phase A client: useWallets loads the registry list with
  loading, success, and error states and exposes per wallet icon data (URL plus a format
  hint of svg, png, jpg, or unknown), and useConnect connects, disconnects, tracks the
  current session, and surfaces status and errors. They consume the sdk and reuse its
  registry logic; the client is passed explicitly so the package stays headless.

### Patch Changes

- Updated dependencies [d7317a5]
- Updated dependencies [482ec3e]
- Updated dependencies [d132cf3]
  - @partylayer/core@0.12.0
  - @partylayer/sdk@0.16.0
  - @partylayer/session@1.1.5
