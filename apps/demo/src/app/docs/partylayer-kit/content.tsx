'use client';

import { useDocs } from '../layout';

export default function PartyLayerKitPage() {
  const { H1, H2, P, Code, CodeBlock, PropsTable, Callout, PrevNext, A, UL, LI, Strong } = useDocs();

  return (
    <>
      <H1>PartyLayerKit</H1>
      <P>
        <Code>{'PartyLayerKit'}</Code> is the zero-config wrapper component that sets up everything
        your dApp needs for wallet connectivity. It creates the SDK client, registers adapters,
        fetches the wallet registry, and provides theme and session context to all child components.
      </P>

      <H2 id="basic-usage">Basic Usage</H2>
      <CodeBlock language="tsx">{`import { PartyLayerKit } from '@partylayer/react';

function App() {
  return (
    <PartyLayerKit network="mainnet" appName="My dApp">
      {/* Your app components */}
    </PartyLayerKit>
  );
}`}</CodeBlock>

      <H2 id="props">Props</H2>
      <PropsTable data={[
        { prop: 'network', type: '"devnet" | "testnet" | "mainnet"', description: 'Canton network to connect to. Determines which wallets and registry entries are available.' },
        { prop: 'appName', type: 'string', description: 'Your application name, shown to wallets during connection requests.' },
        { prop: 'locale', type: 'string', default: '"en"', description: 'English by default. Pass a language tag to choose one, or "auto" to use the first supported browser language after hydration, with English fallback. Supports 14 languages and regional tags.' },
        { prop: 'direction', type: '"ltr" | "rtl"', default: 'Automatic', description: 'Override layout direction. Arabic defaults to RTL; other languages use LTR.' },
        { prop: 'authentication', type: 'PartyLayerAuthenticationAdapter', description: 'Application backend integration for server-verified sign-in. Omitted means wallet connection only.' },
        { prop: 'showAttribution', type: 'boolean', default: 'false', description: 'Show Powered by PartyLayer in the connection modal footer.' },
        { prop: 'layout', type: '"compact" | "wide"', default: '"compact"', description: 'Layout of the connect modal and account panel. See Quick start, Choose a layout.' },
        { prop: 'appIcon', type: 'string', description: 'URL of your app icon, shown with appName in the connect modal header.' },
        { prop: 'disclaimer', type: 'ReactNode', description: 'Optional application terms/privacy content in the modal footer.' },
        { prop: 'children', type: 'ReactNode', description: 'Your application component tree.' },
        { prop: 'registryUrl', type: 'string', default: '"https://registry.partylayer.xyz"', description: 'Override the wallet registry URL. Useful for self-hosted registries.' },
        { prop: 'channel', type: '"stable" | "beta"', default: '"stable"', description: 'Registry channel. Use "beta" to include wallets in beta testing.' },
        { prop: 'adapters', type: '(WalletAdapter | AdapterClass | OfficialProviderAdapter | OfficialAdapterFactory)[]', default: 'Default wallet catalog', description: 'Custom wallet adapter list. Overrides the default built-in adapters if provided. Also accepts official provider adapters and adapter factories.' },
        { prop: 'walletConnect', type: 'WalletConnectAdapterConfig', description: 'Your Cloud project id and optional pairing metadata. No separate wallet package needed.' },
        { prop: 'bron', type: 'BronAdapterConfig', description: 'Your Bron OAuth/API configuration. Hidden when omitted.' },
        { prop: 'additionalAdapters', type: 'PartyLayerConfig["adapters"]', description: 'Extend the default catalog with custom adapters.' },
        { prop: 'theme', type: '"light" | "dark" | "auto" | PartyLayerTheme', default: '"light"', description: 'Theme preset or a custom theme object. "auto" follows system preference.' },
        { prop: 'walletIcons', type: 'Record<string, string>', default: '{}', description: 'Custom wallet icon URLs keyed by walletId. Overrides registry icons.' },
        { prop: 'walletOrder', type: 'readonly string[]', description: 'Wallet ids in display order for the connect modal. Unlisted wallets fall to the end; sorting applies within the CIP-0103 Native and Available sections.' },
        { prop: 'sessionOptions', type: 'Partial<SessionStoreOptions>', description: 'Session-store options forwarded to PartyLayerProvider (reconnect, expiry, broadcast, persistSnapshot, storage, onInvalidate) for explicit persistence, reconnect and multi-tab behavior. The kit uses an in-memory live session view by default. A provided storage holds the session snapshot (party, network, timestamps) unless persistSnapshot is false, so a server can read it as a display hint (cookie SSR; React 3.6.1+).' },
      ]} />

      <H2 id="localization">UI Language and Direction</H2>
      <CodeBlock language="tsx">{`<PartyLayerKit network="devnet" appName="My dApp" locale="tr-TR" direction="rtl">
  <ConnectButton />
</PartyLayerKit>`}</CodeBlock>
      <P>
        English is the fallback. Supported languages are English, Turkish, Spanish,
        French, German, Portuguese, Italian, Russian, Arabic, Hindi, Indonesian,
        Japanese, Korean and Simplified Chinese. Regional tags share a catalog;
        unsupported languages and Traditional Chinese scripts fall back to English.
        Arabic automatically uses RTL; <Code>direction</Code> overrides that choice.
        Changing language preserves the client and wallet connection. English and
        Turkish render synchronously. Other catalogs load on demand; initial server
        and hydration output uses English, then updates when ready. When locale is
        omitted the UI is English. <Code>locale="auto"</Code> selects the first supported
        browser preference after hydration, with English fallback. The application
        document is not mutated. Use <Code>usePartyLayerLocale()</Code> inside the
        provider to read the resolved language for a controlled picker.
      </P>
      <P>
        <Code>locale="auto"</Code> requires React 3.6.0 or later; React 3.4 and 3.5 used the
        browser language when no locale was set. <Code>usePartyLayerLocale</Code> requires
        React 3.4.0 or later.
      </P>
      <P>
        This translates PartyLayer connection, account, cost and transaction UI, including
        accessible labels. Your application content, custom labels, wallet names, identifiers,
        provider error details and vendor approval screens retain their own language settings.
        Advanced provider compositions can use <Code>PartyLayerLocaleProvider</Code> with
        the same <Code>locale</Code> and <Code>direction</Code> props.
      </P>

      <H2 id="network-config">Network Configuration</H2>
      <P>
        The <Code>{'network'}</Code> prop determines which Canton network your dApp connects to.
        Wallets and registry entries are filtered by network.
      </P>
      <CodeBlock language="tsx">{`// Development
<PartyLayerKit network="devnet" appName="My dApp">

// Staging / testing
<PartyLayerKit network="testnet" appName="My dApp">

// Production
<PartyLayerKit network="mainnet" appName="My dApp">`}</CodeBlock>

      <H2 id="custom-adapters">Custom Adapters</H2>
      <P>
        By default, <Code>{'PartyLayerKit'}</Code> supplies the supported wallet catalog for your network
        and channel. Configure WalletConnect and Bron through application options:
      </P>
      <CodeBlock language="tsx">{`import { PartyLayerKit, ConnectButton } from '@partylayer/react';

// Your own project id from https://dashboard.reown.com (see Quick start: Enable WalletConnect).
const walletConnect = { projectId: process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID! };
const bron = {
  auth: {
    clientId: 'your-client-id',
    redirectUri: 'https://your-app.com/auth/callback',
    authorizationUrl: 'https://auth.bron.example/authorize',
    tokenUrl: 'https://auth.bron.example/token',
  },
  api: { baseUrl: 'https://api.bron.example' },
};

<PartyLayerKit network="mainnet" appName="My dApp" walletConnect={walletConnect} bron={bron}>
  <ConnectButton />
</PartyLayerKit>`}</CodeBlock>

      <Callout type="warning">
        When you provide the <Code>{'adapters'}</Code> prop, it <Strong>replaces</Strong> the
        default catalog entirely. Use <Code>{'additionalAdapters'}</Code> to extend it while retaining
        the official SDKs and CIP-0103 discovery.
      </Callout>

      <H2 id="custom-icons">Custom Wallet Icons</H2>
      <P>
        Override wallet icons with the <Code>{'walletIcons'}</Code> prop. Keys are wallet IDs
        and values are image URLs:
      </P>
      <CodeBlock language="tsx">{`<PartyLayerKit
  network="mainnet"
  appName="My dApp"
  walletIcons={{
    console: '/images/console-logo.png',
    loop: '/images/loop-logo.svg',
    'my-custom-wallet': '/images/custom-wallet.png',
  }}
>`}</CodeBlock>

      <P>
        Icons are resolved with this priority: walletIcons prop (exact match) → walletIcons
        (fuzzy match) → registry icon URL → fallback.
      </P>

      <H2 id="theming">Theming</H2>
      <P>
        Pass a theme preset or a custom <Code>{'PartyLayerTheme'}</Code> object:
      </P>
      <CodeBlock language="tsx">{`// Preset themes
<PartyLayerKit theme="light" ...>
<PartyLayerKit theme="dark" ...>
<PartyLayerKit theme="auto" ...>  {/* Follows system preference */}

// Custom theme
import { lightTheme } from '@partylayer/react';

const myTheme = {
  ...lightTheme,
  colors: {
    ...lightTheme.colors,
    primary: '#7C3AED',
    primaryHover: '#6D28D9',
  },
};

<PartyLayerKit theme={myTheme} ...>`}</CodeBlock>

      <P>
        See <A href="/docs/theming">Theming</A> for full theme customization details.
      </P>

      <H2 id="how-it-works">How It Works</H2>
      <P><Code>{'PartyLayerKit'}</Code> internally:</P>
      <UL>
        <LI>Creates a <Code>{'PartyLayerClient'}</Code> via <Code>{'createPartyLayer()'}</Code></LI>
        <LI>Wraps children in <Code>{'PartyLayerProvider'}</Code> (React context for the SDK client)</LI>
        <LI>Wraps in <Code>{'ThemeProvider'}</Code> (theme context for styled components)</LI>
        <LI>Wraps in <Code>{'WalletIconsContext'}</Code> (icon override context)</LI>
        <LI>Handles client cleanup on unmount via <Code>{'client.destroy()'}</Code></LI>
      </UL>

      <Callout type="tip">
        The client is re-created when <Code>{'network'}</Code>, <Code>{'appName'}</Code>,
        <Code>{'registryUrl'}</Code>, <Code>{'channel'}</Code> or the content of
        <Code>walletConnect</Code>, <Code>bron</Code> or <Code>registryPublicKeys</Code> changes,
        or when the wallet ids in <Code>adapters</Code> or <Code>additionalAdapters</Code> change.
        Configuration objects written inline are compared by content, so a parent re-render never
        rebuilds the client, and callbacks such as <Code>walletConnect.onUri</Code> always reach
        the latest render. The same holds for <Code>sessionOptions</Code> and the session store.
        Theme, locale and direction changes preserve the connection.
        An adapter is keyed by its wallet id and, for a remote wallet, its <Code>configKey</Code> (URL and
        networks), so a remote wallet whose URL the user edits under the same id
        (<Code>{'createRemoteWalletAdapter({ id, url })'}</Code>) gets a new client automatically.
      </Callout>

      <PrevNext />
    </>
  );
}
