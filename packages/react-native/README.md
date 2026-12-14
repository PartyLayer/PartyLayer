# @partylayer/react-native

This README covers version 4.x. Version 2.0 separated the native and web installation
contracts; follow [Migrating to 2.0](#migrating-to-20) when upgrading from 1.x, then
[Upgrading to 3.x and 4.x](#upgrading-to-3x-and-4x).

React Native support for PartyLayer, with the same mental model as the web package: a
provider at the root, hooks that need no arguments, and components that need no props.

Two entrypoints. `.` is headless: the client factory, storage, the hooks, and the theme
bridge. `./ui` adds the connect components, which need the SVG renderer, so an app using
only the hooks never installs it.

## Install

```
npm install @partylayer/react-native
```

Peer dependencies:

- `react` and `react-native` (broad ranges).
- `@react-native-async-storage/async-storage` (optional; needed for session persistence and
  for the storage factories).
- `react-native-svg` (optional; needed only for the `./ui` entrypoint).

## Migrating to 2.0

Native applications continue importing the factory, hooks and UI from the same entry
points. The package now bundles only PartyLayer's own native client code and installs
its native-safe dependencies directly; the browser SDK and wallet vendor runtimes are
not production dependencies. AsyncStorage 2.x remains supported.

For native constructor checks, use the constructor exported by this package:

```ts
import { createReactNativeClient, PartyLayerClient } from '@partylayer/react-native';
const client = createReactNativeClient({ network: 'devnet', app: { name: 'Native app' }, adapters: [] });
console.log(client instanceof PartyLayerClient); // true
```

Existing SDK clients can still be passed to providers, hooks and UI through the public
structural client interface. A factory-created native client is no longer an instance
of a separately installed SDK constructor. Applications using SDK types or values
directly must declare `@partylayer/sdk` themselves.

### React Native Web

Web applications retain browser wallet discovery, the default browser catalog and
browser configuration options through the web entry. Install both existing packages
in one command:

```sh
npm install @partylayer/react-native @partylayer/sdk
```

```ts
import { createReactNativeClient, PartyLayerProvider } from '@partylayer/react-native/web';
import { ConnectButton } from '@partylayer/react-native/ui';
const client = createReactNativeClient({ network: 'devnet', app: { name: 'Web app' } });
```

The root's `browser` export condition also selects the web factory in browser-aware
bundlers. Use the explicit `/web` import for unambiguous browser runtime and types.
The SDK peer is optional for native applications and required for the web factory.
The web SDK brings its own vendor dependency constraints. In particular, its current
WalletConnect storage dependency declares an optional AsyncStorage 1.x peer; installing
the web SDK alongside AsyncStorage 2.x produces an invalid npm peer tree. Web applications
can use the SDK's default browser storage without AsyncStorage, or select a peer-compatible
storage version. This constraint does not apply to the native-only package, which supports
AsyncStorage 2.x without installing the browser SDK or WalletConnect dependencies.

## Upgrading to 3.x and 4.x

The 3.0 and 4.0 majors follow the optional `@partylayer/sdk` peer range: 3.x pairs with
`@partylayer/sdk` 0.23 and 4.x with 0.24. If your app installs `@partylayer/sdk` itself,
upgrade it with this package. There are no other breaking changes; 4.0 adds the account
sheet on the connected `ConnectButton` (with an `onCopy` prop for Copy party ID), a
`messages` prop to translate the UI chrome and `lastWalletStorage`. See the
[changelog](https://github.com/PartyLayer/PartyLayer/blob/main/packages/react-native/CHANGELOG.md).

## Native transports

The native build bundles PartyLayer's own native client implementation. No separate SDK installation is needed for native applications.

The React Native client shares the SDK's native implementation and its
session, capability and transaction handling, while loading only the transports your
application supplies in `adapters` or `additionalAdapters`. Browser wallet SDKs,
browser popup catalogs are not loaded on a phone; extension discovery stays disabled. An empty
adapter list therefore has no connectable wallets. For SDK class instance checks,
import `PartyLayerClient` from `@partylayer/react-native`.

Supply a `WalletAdapter`, adapter class, or an official provider/factory whose transport
actually supports your native application. The `createReactNativeDeepLinkPlatform`
building block below can help a custom adapter use React Native Linking. Browser-only
`walletConnect` and `bron` automatic configuration throws an actionable error on the
native entry; browser SDK configuration continues to work unchanged. A native
WalletConnect integration needs a native-compatible adapter and WalletConnect's own
native setup, including its documented compatibility dependencies; the browser Canton
SDK barrel does not supply that integration.

The SDK does not install global WebCrypto or browser APIs. Supply the SDK's `crypto`
option when your native runtime needs an application-provided crypto implementation.
Without global `crypto.getRandomValues`, that adapter must expose
`randomBytes(byteLength)` using a platform cryptographic random source, returning a
`Uint8Array` of exactly the requested length or a Promise for it. Provide authenticated
encryption/decryption and key generation through the same adapter; never substitute
`Math.random`, base64 encoding or an encryption key handle for secure random bytes.
Connecting fails before wallet approval when no secure random source is available.
The examples below require this runtime configuration wherever WebCrypto is absent.

## A complete minimal app

```tsx
import AsyncStorage from '@react-native-async-storage/async-storage';
import { SafeAreaView, Text } from 'react-native';
import {
  createReactNativeClient,
  PartyLayerProvider,
  ThemeProvider,
  useAccount,
} from '@partylayer/react-native';
import { ConnectButton } from '@partylayer/react-native/ui';

const client = createReactNativeClient({
  network: 'devnet',
  app: { name: 'My RN dApp' },
  asyncStorage: AsyncStorage,
  // Add your application-owned native-compatible transport(s) here.
  adapters: [],
});

function Account() {
  const { party, isConnected } = useAccount();
  return <Text>{isConnected ? party : 'Not connected'}</Text>;
}

export default function App() {
  return (
    // The client's `asyncStorage` above restores the session after a restart; this prop
    // keeps the hooks' session view in AsyncStorage too. See below.
    <PartyLayerProvider client={client} asyncStorage={AsyncStorage}>
      <ThemeProvider theme="auto">
        <SafeAreaView>
          <Account />
          <ConnectButton />
        </SafeAreaView>
      </ThemeProvider>
    </PartyLayerProvider>
  );
}
```

The client is created once, outside the component, so it is stable. Creating it inside a
component body makes a new client on every render, which resets the hooks.


### Development transport fixture

This runnable in-memory fixture exercises the integration without a real wallet. It
has no signing, ledger or real account capabilities and must be replaced for production.
Install `@partylayer/core` as a direct dependency for the adapter helpers used here:

```sh
npm install @partylayer/core
```

```ts
import { toPartyId, toWalletId, type WalletAdapter } from '@partylayer/core';
import { createReactNativeClient } from '@partylayer/react-native';

const developmentTransport: WalletAdapter = {
  walletId: toWalletId('native-development-fixture'),
  name: 'Development fixture (no wallet)',
  getCapabilities: () => ['connect', 'disconnect'],
  detectInstalled: async () => ({ installed: true }),
  connect: async () => ({
    partyId: toPartyId('development::fixture'),
    session: { network: 'devnet' },
    capabilities: ['connect', 'disconnect'],
  }),
  disconnect: async () => {},
};

const developmentClient = createReactNativeClient({
  network: 'devnet',
  app: { name: 'Native development fixture', origin: 'myapp://' },
  adapters: [developmentTransport],
});
```

Calling `developmentClient.connect({ walletId: developmentTransport.walletId })`
exercises the session lifecycle. The example certifies no wallet or network operation.

## Session persistence: read this once

**On React Native a session does not survive an app restart unless you wire storage.**

What restores a session after a restart is the client's storage: pass `asyncStorage` to
`createReactNativeClient`. The client keeps its session record there and restores it from
there on the next launch. Without it the client's storage is in-memory on React Native, so the
user reconnects on every launch, whatever you pass to the provider.

```tsx
const client = createReactNativeClient({ network: 'devnet', app: { name: 'My RN dApp' }, asyncStorage: AsyncStorage });
```

The provider's `asyncStorage` prop is separate. It backs the session store the hooks read,
which keeps only a marker and a view of the client's session; on launch it reads the live
client, so the prop alone does not bring a session back. Passing both is the normal setup,
as in the example above. If you need full control of the store's storage,
`sessionOptions.storage` overrides the prop:

```tsx
import { createAsyncStorage } from '@partylayer/react-native/async-storage';

<PartyLayerProvider client={client} sessionOptions={{ storage: createAsyncStorage() }}>
```

## Hooks

Every hook below takes the client from `PartyLayerProvider`. The client-based ones also
accept an explicit client, so they work with no provider at all.

### useAccount

Who is connected. Requires the provider.

```tsx
const { party, address, account, accounts, status, isConnected, networkId, chain } = useAccount();
```

`party` is the active party id, `address` is its alias for parity with the web package,
`status` is `'disconnected' | 'connecting' | 'reconnecting' | 'connected'`, and `chain` is
`{ id }` derived from `networkId`.

### useSession

The full session state plus the store's actions. Requires the provider.

```tsx
const { status, account, isConnected, connect, disconnect, restore, on } = useSession();
```

`connect`, `disconnect`, `restore` and `on` are stable per store, so they are safe in a
dependency array.

### useAccountEffect

Side effects on transitions, with no re-render. Requires the provider.

```tsx
useAccountEffect({
  onConnect: ({ account, networkId }) => console.log('connected', account, networkId),
  onDisconnect: () => console.log('disconnected'),
  onPartyChanged: ({ previous, current }) => console.log(previous, current),
});
```

`onConnect` fires once per session, on the tick where the account is actually available.
A wallet switch from A to B fires `onDisconnect` for A and then `onConnect` for B, even
though the session status stays `connected`.

### useConnect

The connect flow against the client.

```tsx
const { connect, disconnect, session, status, isConnecting, isConnected, error } = useConnect();
```

### useDisconnect

```tsx
const { disconnect, isDisconnecting, error } = useDisconnect();
```

### useWallets

The registry wallet list, with per-wallet icon data.

```tsx
const { wallets, walletIcons, isLoading, isSuccess, isError, error, refetch } = useWallets();
const withSigning = useWallets({ filter: { requiredCapabilities: ['signMessage'] } });
```

### useSignMessage, useSignTransaction, useSubmitTransaction, useLedgerApi

```tsx
const { signMessage, isSigning, error, reset } = useSignMessage();
const { submitTransaction, isSubmitting } = useSubmitTransaction();
const { signTransaction } = useSignTransaction();
const { ledgerApi, isLoading } = useLedgerApi();
```

These reject on failure and record the error, matching `useConnect` in this package.

`useSubmitTransaction` also reports `outcome` (`rejected`, `failed` or `unknown`). After an
`unknown` outcome the transaction may still commit: `hasUnresolved` is true and every later
submit rejects with `UNRESOLVED_TRANSACTION` without reaching the wallet, until the app has
checked the ledger and calls `acknowledgeUnknown()`. `reset()` does not release it. Disable
your send button with `isSubmitting || hasUnresolved`.

They add no capability checking of their own. The sdk client guards each of these methods
and throws `CapabilityNotSupportedError` before reaching the adapter, so a wallet that does
not advertise a capability produces that typed error here, the same one the web path
produces:

```tsx
import { CapabilityNotSupportedError } from '@partylayer/core';

try {
  await signMessage({ message: 'hello' });
} catch (err) {
  if (err instanceof CapabilityNotSupportedError) {
    // This wallet does not advertise signMessage.
  }
}
```

### useTheme

The current theme. Falls back to the default light theme when there is no `ThemeProvider`,
so it never throws.

```tsx
const theme = useTheme();
```

## Components, from "./ui"

`ConnectButton`, `ConnectModal`, `WalletList`, `WalletIcon`, and the chrome icons
(`Spinner`, `CloseIcon`, `BackIcon`, `ErrorIcon`).

Pressing the connected `ConnectButton` opens an account sheet (party short form, network,
Copy party ID, Disconnect, Cancel); it never disconnects in one tap. React Native has no
built-in clipboard, so pass `onCopy` (for example `expo-clipboard`'s `setStringAsync`) to show
Copy party ID. Every chrome string comes from a message table with the same keys as the web UI:
pass `messages` to translate (`defaultMessages` holds the English). Pass `lastWalletStorage`
(for example AsyncStorage) to list the last connected wallet first.

`ConnectModal` is the whole connect flow: the wallet list, a loading state, a failure state
with a retry, and it dismisses on success. Under the providers it takes no props but its
visibility:

```tsx
import { useState } from 'react';
import { Pressable, Text } from 'react-native';
import { ConnectModal } from '@partylayer/react-native/ui';

function Connect() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <Pressable onPress={() => setOpen(true)}>
        <Text>Connect</Text>
      </Pressable>
      <ConnectModal visible={open} onClose={() => setOpen(false)} />
    </>
  );
}
```

`ConnectButton` already opens it for you, so most apps only need the button.

**Safe areas.** The sheet takes an optional `insets` prop and pads its bottom by it. This
is a prop rather than a dependency, because the core `SafeAreaView` is deprecated and
`react-native-safe-area-context` would be a new peer. If your app already has real insets,
pass them and the sheet is exact on any device; otherwise it uses a conservative platform
default:

```tsx
<ConnectModal visible={open} onClose={close} insets={{ bottom: 34 }} />
```

**Accessibility.** The sheet is marked as a modal for screen readers, its state region is a
polite live region so loading, connecting and failure are announced, and the slide
animation is dropped when the OS reduce motion setting is on.

**Wallet logos, always real, never letters.** PNG and JPG render through React Native's
`Image`; SVG renders through react-native-svg. An unknown format or a load failure falls
back to a neutral wallet glyph, never a letter.

**No QR screen.** The web modal has a QR view so a desktop user can scan with a phone. On a
phone there is nothing to scan, so the list omits it. Selecting a wallet calls
`client.connect` with that wallet id, and the registered adapter decides how it reaches its
wallet.

**react-native-svg is required for `./ui`.** It is an optional peer, so the headless `.`
entrypoint never pulls it in. Install it when you use `./ui`:

```
npm install react-native-svg
```

## Theming

`ThemeProvider` accepts `'light'`, `'dark'`, `'auto'`, a `PartyLayerTheme` from the shared
catalog, an already adapted `ReactNativeTheme`, or a `{ lightMode, darkMode }` pair.
`'auto'` and the pair form follow the OS preference.

```tsx
import { ThemeProvider, themes, toReactNativeTheme, applyAccent } from '@partylayer/react-native';

<ThemeProvider theme="auto">{children}</ThemeProvider>
<ThemeProvider theme={themes.midnight.dark}>{children}</ThemeProvider>
<ThemeProvider theme={toReactNativeTheme(applyAccent(themes.default.dark, { accentColor: '#7c3aed' }))}>
  {children}
</ThemeProvider>
```

The provider composes with the per component `theme` prop: the prop wins, then the
provider, then the default. `toReactNativeTheme` adapts a `PartyLayerTheme` for React Native
(colors pass through, `borderRadius` becomes a number, `overlayBlur` becomes an opaque
`overlay`, and `primaryHover` is exposed as `colors.pressed`).

## Storage without passing the module ("./async-storage")

The `./async-storage` subpath statically imports
`@react-native-async-storage/async-storage` and exposes the storage factories with no
argument:

```ts
import { createAsyncStorage, createAsyncStorageAdapter } from '@partylayer/react-native/async-storage';

const sessionStorage = createAsyncStorage();
const storage = createAsyncStorageAdapter();
```

On the `.` entrypoint the same two factories take the AsyncStorage module as a required
argument, which keeps the optional peer out of the headless entry.

## Deep link building block

`createReactNativeDeepLinkPlatform` implements the core `DeepLinkPlatform` on React
Native's `Linking`: `openUrl` opens a URL, `subscribe` receives inbound callback URLs, and
it consults `getInitialURL` so a callback that cold started the app is still delivered.

It is a building block for authors writing their own `WalletAdapter` for a wallet that
connects over a deep link. Pair it with core's `DeepLinkTransport` and register the adapter
through `adapters`:

```ts
import { DeepLinkTransport } from '@partylayer/core';
import { createReactNativeDeepLinkPlatform, createReactNativeClient } from '@partylayer/react-native';

const transport = new DeepLinkTransport(createReactNativeDeepLinkPlatform());

// Inside your WalletAdapter's connect():
const response = await transport.openConnectRequest(
  'mywallet://connect',
  { appName: 'My RN dApp', origin: 'myapp://', network: 'devnet', state },
  { origin: 'myapp://', timeoutMs: 120_000 },
);

const client = createReactNativeClient({
  network: 'devnet',
  app: { name: 'My RN dApp' },
  adapters: [myDeepLinkAdapter],
});
```

The client factory takes no deep link platform of its own: an adapter that needs one
constructs it, as above.

## Upgrading from 0.2.2

The hook and UI exports from 0.2.2 remain available. Client construction now uses the
native-safe SDK entry described above, so configure native-compatible transports explicitly.
The hook/provider compatibility behavior is preserved:

- `useConnect(client)` and `useWallets(client, parameters)` still take an explicit client
  and still work with no provider anywhere in the tree. The provider forms are additional
  overloads, not replacements.
- `ConnectButton`, `WalletList` and `WalletIcon` still accept `client` and `theme` as
  props. Those props are now optional so they can come from the providers instead, which is
  a widening: passing them keeps working exactly as before.
- `createReactNativeClient`, `createReactNativeDeepLinkPlatform`, the storage factories, the
  theme bridge and the icon helpers are unchanged.

So an upgrade is a version bump. Adopt the provider when you want to, file by file.

Two things worth doing after the bump:

1. **Wire session persistence.** Pass `asyncStorage: AsyncStorage` to
   `createReactNativeClient`; that is what restores the session on the next launch. Without
   it the client's storage is in-memory on React Native and the user reconnects on every app
   launch. Add `asyncStorage={AsyncStorage}` to `PartyLayerProvider` as well once you adopt
   it, so the hooks' session view is kept in the same place.
2. **Hold the client still.** If you construct the client inside a component body, move it
   to module scope or a `useMemo`. A new client identity on each render is treated as a
   client swap and resets the hooks.

If you want `ConnectModal`, use it in place of `WalletList`; `WalletList` now delegates to
it, so both behave the same.
