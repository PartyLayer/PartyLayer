'use client';

import { useDocs } from '../layout';

export default function QuickStartPage() {
  const { H1, H2, H3, P, Code, CodeBlock, Callout, PrevNext, A, OL, UL, LI, Strong, TabGroup } = useDocs();

  return (
    <>
      <H1>Quick start</H1>
      <P>
        Add the PartyLayer wallet picker and account menu to your React app. One installation
        includes the SDK and reviewed wallet runtimes. No wallet-specific imports or stylesheet
        import are required.
      </P>
      <Callout type="note" title="Version scope">
        This guide requires React 3.1.0+ / SDK 0.20.0+. See{' '}
        <A href="https://github.com/PartyLayer/PartyLayer/blob/main/docs/releasing.md#default-wallet-release-validation">release validation</A>{' '}
        for publication and acceptance evidence.
      </Callout>
      <P>
        Use React 18+ and a supported Node LTS version that meets your framework requirements.
        To complete a real connection, users need a wallet account or extension on your selected network.
      </P>

      <H2 id="new-app">Start a new app</H2>
      <P>The CLI creates your project and installs its dependencies:</P>
      <CodeBlock language="bash">{`npm create partylayer-app@latest my-dapp -- --template react-vite --pm npm
cd my-dapp
npm run dev`}</CodeBlock>
      <P>
        Use <Code>--template next-ssr</Code> for Next.js App Router. The{' '}
        <A href="https://github.com/PartyLayer/PartyLayer/tree/main/packages/create-partylayer-app">CLI guide</A>{' '}
        lists all six templates. Generated React apps already use the PartyLayer button and attribution.
        For an existing app, follow the steps below.
      </P>

      <H2 id="step-1">Step 1: Install</H2>
      <TabGroup tabs={[
        { label: 'npm', content: 'npm install @partylayer/react @tanstack/react-query', language: 'bash' },
        { label: 'pnpm', content: 'pnpm add @partylayer/react @tanstack/react-query', language: 'bash' },
        { label: 'yarn', content: 'yarn add @partylayer/react @tanstack/react-query', language: 'bash' },
      ]} />
      <P>
        You do not need a separate SDK, core or wallet package installation. TanStack Query is a
        required peer. Its <Code>QueryClientProvider</Code> is needed for optional{' '}
        <Code>@partylayer/react/query</Code> data hooks; the base connect UI works without that provider.
      </P>

      <H2 id="step-2">Step 2: Mount the kit</H2>
      <TabGroup tabs={[
        { label: 'Vite + React', language: 'tsx', content: `// src/main.tsx
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { PartyLayerKit } from '@partylayer/react';
import App from './App';

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <PartyLayerKit network="devnet" appName="My dApp">
      <App />
    </PartyLayerKit>
  </StrictMode>,
);` },
        { label: 'Next.js', language: 'tsx', content: `// app/providers.tsx
'use client';

import type { ReactNode } from 'react';
import { PartyLayerKit } from '@partylayer/react';

export function Providers({ children }: { children: ReactNode }) {
  return (
    <PartyLayerKit network="devnet" appName="My dApp">
      {children}
    </PartyLayerKit>
  );
}` },
      ]} />
      <P>In Next.js, mount the provider in your server-rendered root layout:</P>
      <CodeBlock language="tsx">{`// app/layout.tsx — keep this a Server Component
import type { ReactNode } from 'react';
import { Providers } from './providers';

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body><Providers>{children}</Providers></body>
    </html>
  );
}`}</CodeBlock>
      <P>
        Use one kit at your application boundary. It owns discovery, client cleanup, theme and
        session context. Keep <Code>walletConnect</Code>, <Code>bron</Code> and{' '}
        <Code>additionalAdapters</Code> objects stable outside render or with <Code>useMemo</Code>;
        changes recreate the client.
      </P>

      <H2 id="step-3">Step 3: Add ConnectButton</H2>
      <P>Use <Code>src/App.tsx</Code> in Vite or <Code>app/page.tsx</Code> in Next.js:</P>
      <CodeBlock language="tsx">{`'use client';

import { ConnectButton } from '@partylayer/react';

export default function Home() {
  return (
    <main>
      <h1>My Canton dApp</h1>
      <ConnectButton />
    </main>
  );
}`}</CodeBlock>
      <P>
        Users choose a wallet and approve its connection. The connected button opens the account
        panel. Hosted login and extension installation remain wallet prerequisites. Pass{' '}
        <Code>showAttribution</Code> to show <Strong>Powered by PartyLayer</Strong> in the modal
        footer; it is off by default.
      </P>

      <H3 id="choose-a-layout">Choose a layout</H3>
      <P>
        <Code>layout</Code> on <Code>PartyLayerKit</Code> (or on <Code>ConnectButton</Code> and{' '}
        <Code>WalletModal</Code>) picks one of two connect layouts. Both become a bottom sheet on
        phones, follow <Code>prefers-reduced-motion</Code>, and support every theme, locale and
        right-to-left text.
      </P>
      <P>
        <Strong>Compact</Strong> (the default) is one column: your app&apos;s icon and name, then large
        wallet cards with status chips such as <Strong>Detected</Strong> and <Strong>Last used</Strong>.
        The height follows each view.
      </P>
      <CodeBlock language="tsx">{`import { PartyLayerKit, ConnectButton } from '@partylayer/react';

export function App() {
  return (
    <PartyLayerKit network="devnet" appName="Acme Markets" appIcon="/acme-icon.png" layout="compact">
      <ConnectButton />
    </PartyLayerKit>
  );
}`}</CodeBlock>
      <P>
        <Strong>Wide</Strong> shows two panes on desktop: the wallet list, grouped into Last used,
        CIP-0103 Native and Available, beside a pane that explains what a Canton wallet is. Picking a
        wallet puts its QR code, connecting state or error in that pane while the list stays in view.
      </P>
      <CodeBlock language="tsx">{`import { PartyLayerKit, ConnectButton } from '@partylayer/react';

export function App() {
  return (
    <PartyLayerKit network="devnet" appName="Acme Markets" layout="wide">
      <ConnectButton explorerUrl={(party) => \`https://explorer.example/party/\${encodeURIComponent(party)}\`} />
    </PartyLayerKit>
  );
}`}</CodeBlock>
      <P>
        <Code>explorerUrl</Code> adds <Strong>View on Explorer</Strong> to the account panel (https
        links only). <Code>balance</Code> puts a balance you read from the ledger beside the party ID
        in the connected button.
      </P>

      <H2 id="using-hooks">Read the connected account</H2>
      <CodeBlock language="tsx">{`import { useAccount } from '@partylayer/react';

export function Account() {
  const { isConnected, status, party, networkId } = useAccount();
  if (!isConnected) return <p>Wallet: {status}</p>;
  return <p>{party} · {networkId}</p>;
}`}</CodeBlock>
      <P>
        Render this inside the kit. A wallet session is not application authentication; use the{' '}
        <A href="/docs/authentication">authentication guide</A> for server-verified sign-in.
        For optional data hooks, wrap the kit in <Code>QueryClientProvider</Code>. In a Next.js client
        provider, create its stable client with <Code>useState(() =&gt; new QueryClient())</Code> rather
        than sharing it across server requests. See <A href="/docs/hooks#query-hooks">data hooks</A>.
      </P>

      <H2 id="wallet-config">Configure wallets</H2>
      <UL>
        <LI><Strong>Network:</Strong> set <Code>network</Code> to <Code>devnet</Code>, <Code>testnet</Code> or <Code>mainnet</Code>. The catalog follows network support.</LI>
        <LI><Strong>Beta wallets (Vala, Ekiden, Supanova, Grofty):</Strong> included on their networks; the picker marks them Beta.</LI>
        <LI><Strong>Send:</Strong> Select the same Canton network in Send Connect and the dApp.</LI>
        <LI><Strong>WalletConnect:</Strong> supply your own project ID through <Code>walletConnect</Code>.</LI>
        <LI><Strong>Bron:</Strong> supply your OAuth/API configuration through <Code>bron</Code>.</LI>
        <LI><Strong>Custom integrations:</Strong> <Code>additionalAdapters</Code> extends the catalog; <Code>adapters</Code> replaces it.</LI>
        <LI><Strong>Appearance:</Strong> use <Code>theme="auto"</Code>; 14 UI languages, English by default with opt-in browser-language detection (<Code>locale="auto"</Code>), automatic Arabic RTL and explicit locale/direction overrides are supported.</LI>
      </UL>
      <H3 id="enable-walletconnect">Enable WalletConnect</H3>
      <P>
        WalletConnect needs your application&apos;s own project id. PartyLayer never ships a shared id,
        because the relay meters usage and checks page origins per project.
      </P>
      <OL>
        <LI>Create a free project at <A href="https://dashboard.reown.com">dashboard.reown.com</A> and copy its Project ID.</LI>
        <LI>Put it in your environment: <Code>VITE_WALLETCONNECT_PROJECT_ID</Code> (Vite), <Code>NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID</Code> (Next.js) or <Code>NUXT_PUBLIC_WALLETCONNECT_PROJECT_ID</Code> (Nuxt). Apps made with <Code>create-partylayer-app</Code> read it already and ship a <Code>.env.example</Code>; <Code>--walletconnect-project-id &lt;id&gt;</Code> writes it for you.</LI>
        <LI>Pass it to the kit. No extra wallet package is needed.</LI>
      </OL>
      <CodeBlock language="tsx">{`const projectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID;
const walletConnect = projectId ? { projectId } : undefined;

<PartyLayerKit network="devnet" appName="My dApp" walletConnect={walletConnect}>
  <ConnectButton />
</PartyLayerKit>`}</CodeBlock>
      <P>
        Before deploying, add your production domain to the project&apos;s allowed domains in the Reown dashboard.
      </P>
      <Callout type="note">
        Without a usable id the WalletConnect row is hidden. In a development build
        (<Code>NODE_ENV=development</Code>) the SDK logs one console warning that says how to enable it;
        production builds stay silent. An empty or whitespace id (usually an unset variable) and example
        text such as <Code>YOUR_PROJECT_ID</Code> count as no id. <Code>new WalletConnectAdapter()</Code> throws{' '}
        <Code>WalletConnectSetupError</Code> for them, with an <Code>issue</Code> of <Code>not-configured</Code>,{' '}
        <Code>empty-project-id</Code> or <Code>placeholder-project-id</Code>. To check an id yourself, call{' '}
        <Code>getWalletConnectSetup(config)</Code> from <Code>@partylayer/sdk</Code>.
      </Callout>
      <P>
        Runtimes ship with the kit and load as needed. A listing or capability declaration is not
        proof of completed live testing. See <A href="/docs/wallets">wallet capabilities</A> and the{' '}
        <A href="https://github.com/PartyLayer/PartyLayer/blob/main/docs/wallet-acceptance.md">acceptance evidence</A>.
      </P>

      <H2 id="verify">Verify the connection</H2>
      <OL>
        <LI>Open Connect Wallet and check the list against your network and channel.</LI>
        <LI>Select a wallet from the button flow; complete login, installation and approval if needed.</LI>
        <LI>Confirm <Code>useAccount()</Code> reports the party and actual wallet network.</LI>
        <LI>Disconnect and confirm the account clears. Test reload/restoration separately; a cached hint alone is not a live connection.</LI>
        <LI>
          Open a second tab. Tabs follow each other: a connect, a wallet switch or a disconnect in one tab
          shows in the other (the other tab restores the new session without a wallet prompt, or ends its own
          without disconnecting the wallet). This uses the client&apos;s default browser storage; with a custom{' '}
          <Code>{'storage'}</Code> that fires no <Code>{'storage'}</Code> events, pass{' '}
          <Code>{'sessionOptions={{ broadcast: true }}'}</Code> to carry a disconnect, party change and network
          change instead.
        </LI>
      </OL>
      <Callout type="note">
        Connection or message signing does not verify a transfer or swap. Those need valid
        commands, test balance and independent ledger confirmation. See{' '}
        <A href="/docs/transaction-lifecycle">transaction lifecycle</A>.
      </Callout>

      <H2 id="troubleshooting">Troubleshooting</H2>
      <UL>
        <LI><Strong>Missing wallet:</Strong> check network/channel, WalletConnect/Bron settings and whether <Code>adapters</Code> replaced defaults.</LI>
        <LI><Strong>Empty picker:</Strong> check registry/discovery errors, filters and custom adapter configuration.</LI>
        <LI><Strong>Popup blocked:</Strong> start from a user click; use the default button to preserve the supported popup flow.</LI>
        <LI><Strong>Signing rejected:</Strong> check session capabilities, actual network and wallet authentication. Inspect the vendor error.</LI>
        <LI><Strong>Signature verification failed:</Strong> verify exact challenge bytes/encoding, nonce, origin and independently authorized key. There is no universal vendor algorithm.</LI>
        <LI><Strong>Old native session:</Strong> caches without an official provider hint need one reconnect. Live party/network checks still apply.</LI>
        <LI><Strong>Next.js hydration:</Strong> keep the kit in a client boundary. SSR cookie state is a UI hint; protect server content with backend authentication.</LI>
      </UL>

      <H2 id="next-steps">Next steps</H2>
      <UL>
        <LI><A href="/docs/partylayer-kit">Kit configuration</A> and <A href="/docs/connect-button">ConnectButton</A>.</LI>
        <LI><A href="/docs/authentication">Authentication</A>, <A href="/docs/transaction-lifecycle">transaction lifecycle</A> and <A href="/docs/wallet-balances">wallet balances</A>.</LI>
        <LI><A href="/docs/token-transfers">Token transfers</A> and their wallet-specific command requirements.</LI>
        <LI><A href="https://github.com/PartyLayer/PartyLayer/blob/main/docs/protocol-ownership.md">Protocol ownership and migration</A> for existing apps.</LI>
        <LI><A href="/docs/vanilla-js">Framework-independent SDK</A> for a custom application stack.</LI>
      </UL>
      <PrevNext />
    </>
  );
}
