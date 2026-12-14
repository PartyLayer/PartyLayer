'use client';

import { useDocs } from '../layout';

const README = 'https://github.com/PartyLayer/PartyLayer/blob/main/packages/react-native/README.md';

export default function ReactNativeContent() {
  const { H1, H2, H3, P, Code, CodeBlock, Callout, UL, LI, A, Strong, PrevNext } = useDocs();
  return (
    <>
      <H1>React Native</H1>
      <P>
        <Code>{'@partylayer/react-native'}</Code> brings PartyLayer to React Native with the same model
        as the web package: a provider at the root, hooks that need no arguments, and components that
        need no props. This page covers version 4.x.
      </P>
      <P>
        The package has two entrypoints. <Code>{'.'}</Code> is headless: the client factory, storage,
        the hooks and the theme bridge. <Code>{'./ui'}</Code> adds the connect components, which need
        the SVG renderer, so an app that uses only the hooks never installs it.
      </P>

      <H2 id="install">Install</H2>
      <CodeBlock language="bash">{`npm install @partylayer/react-native`}</CodeBlock>
      <P>Peer dependencies:</P>
      <UL>
        <LI><Code>{'react'}</Code> and <Code>{'react-native'}</Code> (broad ranges).</LI>
        <LI><Code>{'@react-native-async-storage/async-storage'}</Code> (optional; needed for session persistence and for the storage factories).</LI>
        <LI><Code>{'react-native-svg'}</Code> (optional; needed only for the <Code>{'./ui'}</Code> entrypoint).</LI>
      </UL>

      <H2 id="native-transports">Native transports</H2>
      <P>
        The native build bundles PartyLayer&apos;s own native client implementation; no separate SDK
        installation is needed for native applications. The client loads only the transports your
        application supplies in <Code>{'adapters'}</Code> or <Code>{'additionalAdapters'}</Code>.
        Browser wallet SDKs and browser popup catalogs are not loaded on a phone, and extension
        discovery stays disabled.
      </P>
      <Callout type="warning" title="An empty adapter list has no connectable wallets">
        Supply a <Code>{'WalletAdapter'}</Code>, adapter class, or an official provider/factory whose
        transport actually supports your native application. Browser-only{' '}
        <Code>{'walletConnect'}</Code> and <Code>{'bron'}</Code> automatic configuration throws an
        actionable error on the native entry.
      </Callout>
      <P>
        The SDK does not install global WebCrypto or browser APIs. Where WebCrypto is absent, supply the
        SDK&apos;s <Code>{'crypto'}</Code> option. Without global <Code>{'crypto.getRandomValues'}</Code>,
        that adapter must expose <Code>{'randomBytes(byteLength)'}</Code> using a platform cryptographic
        random source; never substitute <Code>{'Math.random'}</Code>. Connecting fails before wallet
        approval when no secure random source is available.
      </P>

      <H2 id="minimal-app">A complete minimal app</H2>
      <CodeBlock language="tsx">{`import AsyncStorage from '@react-native-async-storage/async-storage';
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
    // The client's \`asyncStorage\` above restores the session after a restart; this prop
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
}`}</CodeBlock>
      <P>
        Create the client once, outside the component, so it is stable. Creating it inside a component
        body makes a new client on every render, which resets the hooks.
      </P>
      <P>
        The README also includes an in-memory development transport fixture for exercising the
        integration without a real wallet. It has no signing, ledger or real account capabilities and
        must be replaced for production.
      </P>

      <H2 id="session-persistence">Session persistence</H2>
      <Callout type="warning">
        <Strong>On React Native a session does not survive an app restart unless you wire storage.</Strong>{' '}
        Pass <Code>{'asyncStorage'}</Code> to <Code>{'createReactNativeClient'}</Code>. Without it the
        client&apos;s storage is in-memory on React Native, so the user reconnects on every launch,
        whatever you pass to the provider.
      </Callout>
      <CodeBlock language="tsx">{`const client = createReactNativeClient({ network: 'devnet', app: { name: 'My RN dApp' }, asyncStorage: AsyncStorage });`}</CodeBlock>
      <P>
        The provider&apos;s <Code>{'asyncStorage'}</Code> prop is separate. It backs the session store
        the hooks read, which keeps only a marker and a view of the client&apos;s session, so the prop
        alone does not bring a session back. Passing both is the normal setup. For full control of the
        store&apos;s storage, <Code>{'sessionOptions.storage'}</Code> overrides the prop:
      </P>
      <CodeBlock language="tsx">{`import { createAsyncStorage } from '@partylayer/react-native/async-storage';

<PartyLayerProvider client={client} sessionOptions={{ storage: createAsyncStorage() }}>`}</CodeBlock>

      <H2 id="hooks">Hooks</H2>
      <P>
        Every hook takes the client from <Code>{'PartyLayerProvider'}</Code>. The client-based ones also
        accept an explicit client, so they work with no provider at all. <Code>{'useAccount'}</Code>,{' '}
        <Code>{'useSession'}</Code> and <Code>{'useAccountEffect'}</Code> require the provider.
      </P>
      <CodeBlock language="tsx">{`// One line per hook; each is a separate example, not one component.
const { party, address, account, accounts, status, isConnected, networkId, chain } = useAccount();
const { status, account, isConnected, connect, disconnect, restore, on } = useSession();
const { connect, disconnect, session, status, isConnecting, isConnected, error } = useConnect();
const { disconnect, isDisconnecting, error } = useDisconnect();
const { wallets, walletIcons, isLoading, isSuccess, isError, error, refetch } = useWallets();
const { signMessage, isSigning, error, reset } = useSignMessage();
const { submitTransaction, isSubmitting } = useSubmitTransaction();
const { signTransaction } = useSignTransaction();
const { ledgerApi, isLoading } = useLedgerApi();
const theme = useTheme();`}</CodeBlock>
      <UL>
        <LI>
          <Code>{'useAccountEffect({ onConnect, onDisconnect, onPartyChanged })'}</Code> runs side effects
          on transitions with no re-render. A wallet switch from A to B fires <Code>{'onDisconnect'}</Code>{' '}
          for A and then <Code>{'onConnect'}</Code> for B.
        </LI>
        <LI>
          The signing and submit hooks reject on failure and record the error. A wallet that does not
          advertise a capability produces <Code>{'CapabilityNotSupportedError'}</Code> from{' '}
          <Code>{'@partylayer/core'}</Code>, the same typed error the web path produces.
        </LI>
        <LI>
          <Code>{'useTheme'}</Code> falls back to the default light theme when there is no{' '}
          <Code>{'ThemeProvider'}</Code>, so it never throws.
        </LI>
      </UL>
      <Callout type="note" title="Unknown submission outcomes">
        <Code>{'useSubmitTransaction'}</Code> also reports <Code>{'outcome'}</Code> (
        <Code>{'rejected'}</Code>, <Code>{'failed'}</Code> or <Code>{'unknown'}</Code>). After an{' '}
        <Code>{'unknown'}</Code> outcome the transaction may still commit: <Code>{'hasUnresolved'}</Code>{' '}
        is true and every later submit rejects with <Code>{'UNRESOLVED_TRANSACTION'}</Code> until the
        app has checked the ledger and calls <Code>{'acknowledgeUnknown()'}</Code>.{' '}
        <Code>{'reset()'}</Code> does not release it. Disable your send button with{' '}
        <Code>{'isSubmitting || hasUnresolved'}</Code>.
      </Callout>

      <H2 id="ui">Components from ./ui</H2>
      <P>
        <Code>{'ConnectButton'}</Code>, <Code>{'ConnectModal'}</Code>, <Code>{'WalletList'}</Code>,{' '}
        <Code>{'WalletIcon'}</Code>, and the chrome icons (<Code>{'Spinner'}</Code>,{' '}
        <Code>{'CloseIcon'}</Code>, <Code>{'BackIcon'}</Code>, <Code>{'ErrorIcon'}</Code>).{' '}
        <Code>{'react-native-svg'}</Code> is required for <Code>{'./ui'}</Code>:
      </P>
      <CodeBlock language="bash">{`npm install react-native-svg`}</CodeBlock>
      <UL>
        <LI>
          Pressing the connected <Code>{'ConnectButton'}</Code> opens an account sheet (party short
          form, network, Copy party ID, Disconnect, Cancel); it never disconnects in one tap. React
          Native has no built-in clipboard, so pass <Code>{'onCopy'}</Code> (for example{' '}
          <Code>{'expo-clipboard'}</Code>&apos;s <Code>{'setStringAsync'}</Code>) to show Copy party ID.
        </LI>
        <LI>
          Pass <Code>{'messages'}</Code> to translate the UI chrome (<Code>{'defaultMessages'}</Code>{' '}
          holds the English; the keys match the web UI). Pass <Code>{'lastWalletStorage'}</Code> (for
          example AsyncStorage) to list the last connected wallet first.
        </LI>
        <LI>
          <Code>{'ConnectModal'}</Code> is the whole connect flow. <Code>{'ConnectButton'}</Code>{' '}
          already opens it, so most apps only need the button. It takes an optional{' '}
          <Code>{'insets'}</Code> prop for safe areas.
        </LI>
        <LI>There is no QR screen on a phone: selecting a wallet calls <Code>{'client.connect'}</Code> with that wallet id.</LI>
      </UL>
      <CodeBlock language="tsx">{`import { useState } from 'react';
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
}`}</CodeBlock>

      <H2 id="theming">Theming</H2>
      <P>
        <Code>{'ThemeProvider'}</Code> accepts <Code>{"'light'"}</Code>, <Code>{"'dark'"}</Code>,{' '}
        <Code>{"'auto'"}</Code>, a <Code>{'PartyLayerTheme'}</Code> from the shared catalog, an already
        adapted <Code>{'ReactNativeTheme'}</Code>, or a <Code>{'{ lightMode, darkMode }'}</Code> pair.{' '}
        <Code>{"'auto'"}</Code> and the pair form follow the OS preference. A per-component{' '}
        <Code>{'theme'}</Code> prop wins over the provider.
      </P>
      <CodeBlock language="tsx">{`import { ThemeProvider, themes, toReactNativeTheme, applyAccent } from '@partylayer/react-native';

<ThemeProvider theme="auto">{children}</ThemeProvider>
<ThemeProvider theme={themes.midnight.dark}>{children}</ThemeProvider>
<ThemeProvider theme={toReactNativeTheme(applyAccent(themes.default.dark, { accentColor: '#7c3aed' }))}>
  {children}
</ThemeProvider>`}</CodeBlock>

      <H2 id="web">React Native Web</H2>
      <P>
        Web applications keep browser wallet discovery, the default browser catalog and browser
        configuration options through the <Code>{'/web'}</Code> entry. The SDK peer is optional for
        native applications and required for the web factory.
      </P>
      <CodeBlock language="bash">{`npm install @partylayer/react-native @partylayer/sdk`}</CodeBlock>
      <CodeBlock language="ts">{`import { createReactNativeClient, PartyLayerProvider } from '@partylayer/react-native/web';
import { ConnectButton } from '@partylayer/react-native/ui';
const client = createReactNativeClient({ network: 'devnet', app: { name: 'Web app' } });`}</CodeBlock>
      <P>
        The current web SDK&apos;s WalletConnect storage dependency declares an optional AsyncStorage 1.x
        peer, so installing the web SDK alongside AsyncStorage 2.x produces an invalid npm peer tree.
        This does not apply to the native-only package.
      </P>

      <H3 id="deep-links">Deep link building block</H3>
      <P>
        <Code>{'createReactNativeDeepLinkPlatform'}</Code> implements the core{' '}
        <Code>{'DeepLinkPlatform'}</Code> on React Native <Code>{'Linking'}</Code>. It is a building block
        for authors writing their own <Code>{'WalletAdapter'}</Code> for a wallet that connects over a
        deep link; the client factory takes no deep link platform of its own. See the README for the
        example.
      </P>

      <H2 id="upgrading">Upgrading</H2>
      <P>
        The 3.0 and 4.0 majors follow the optional <Code>{'@partylayer/sdk'}</Code> peer range: 3.x pairs
        with <Code>{'@partylayer/sdk'}</Code> 0.23 and 4.x with 0.24. If your app installs{' '}
        <Code>{'@partylayer/sdk'}</Code> itself, upgrade it with this package. Version 2.0 separated the
        native and web installation contracts. The README covers migrating to 2.0 and upgrading from
        0.2.2.
      </P>

      <H2 id="reference">Full reference</H2>
      <P>
        The package README is the complete reference:{' '}
        <A href={README}>packages/react-native/README.md</A>.
      </P>

      <PrevNext />
    </>
  );
}
