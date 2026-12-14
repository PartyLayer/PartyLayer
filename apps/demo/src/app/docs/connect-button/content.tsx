'use client';

import { useDocs } from '../layout';

export default function ConnectButtonPage() {
  const { H1, H2, H3, P, Code, CodeBlock, PropsTable, Callout, PrevNext, A, UL, LI, Strong } = useDocs();

  return (
    <>
      <H1>ConnectButton</H1>
      <P>
        <Code>{'ConnectButton'}</Code> is a ready-to-use component that handles the entire
        wallet connection lifecycle. It renders a connect button when disconnected and shows
        the connected party ID with a disconnect dropdown when connected.
      </P>

      <H2 id="basic-usage">Basic Usage</H2>
      <CodeBlock language="tsx">{`import { ConnectButton } from '@partylayer/react';

function Navbar() {
  return (
    <nav>
      <h1>My dApp</h1>
      <ConnectButton />
    </nav>
  );
}`}</CodeBlock>

      <H2 id="props">Props</H2>
      <PropsTable data={[
        { prop: 'label', type: 'string', default: '"Connect Wallet"', description: 'Text shown on the button when disconnected.' },
        { prop: 'accountStatus', type: '"avatar" | "address" | "full"', default: '"full"', description: 'Choose avatar-only, address-only or full account button display.' },
        { prop: 'connectedLabel', type: '"address" | "wallet" | "custom"', default: '"address"', description: 'What to display when connected: the party short form (hint::abcd…wxyz), the wallet name from the registry, or a custom format.' },
        { prop: 'formatAddress', type: '(partyId: string) => string', description: 'Custom formatter for the connected label. Only used when connectedLabel="custom".' },
        { prop: 'className', type: 'string', description: 'CSS class name for the outer container.' },
        { prop: 'style', type: 'CSSProperties', description: 'Inline styles for the outer container.' },
        { prop: 'showDisconnect', type: 'boolean', default: 'true', description: 'Show the account dropdown and disconnect action. False renders a compact account display without the menu.' },
        { prop: 'holdings', type: 'AccountHoldings', description: 'Authorized holdings bound to the exact party and CAIP-2 network; shows available and locked balances in the account panel.' },
        { prop: 'showNetwork', type: '"auto" | "always" | "never"', default: '"auto"', description: 'Network chip beside the account. "auto" shows Devnet and Testnet and hides Mainnet; "always" also shows Mainnet; "never" hides it. The menu always names the network.' },
        { prop: 'layout', type: '"compact" | "wide"', default: '"compact"', description: 'Layout of the wallet modal and the account panel (see the WalletModal docs). Also a PartyLayerKit prop.' },
        { prop: 'explorerUrl', type: '(partyId: string, network: string) => string | undefined', description: 'A link to the party on a block explorer, shown in the account panel as "View on Explorer". Only https links are shown; return undefined to hide it.' },
        { prop: 'balance', type: 'ReactNode', description: 'Optional balance shown after the party ID in the connected button, for example a formatted amount from your own ledger read.' },
      ]} />

      <H2 id="states">Button States</H2>
      <P>With optional backend authentication, the same button also offers explicit sign-in and
        app sign-out. Transactions recorded through useTransactionFlow appear in the account
        panel automatically. The panel shows the actual connected network, wallet-side change
        guidance and any supplied authorized holdings. See <A href="/docs/authentication">Authentication</A>,
        <A href="/docs/transaction-lifecycle">Transaction lifecycle</A> and <A href="/docs/wallet-balances">Wallet balances</A>.</P>
      <P>
        <Code>{'ConnectButton'}</Code> automatically transitions between three states:
      </P>

      <P>
        Every state is 40px tall with a 148px minimum width, so switching between them does not move
        the layout. Hover, press and keyboard focus come from one stylesheet the component inserts once;
        keyboard focus shows a 2px ring in the theme&apos;s focus colour.
      </P>

      <H3>Disconnected</H3>
      <P>
        Shows the accent button with the connect label. Clicking opens the <Code>{'WalletModal'}</Code>.
        The picker is a separate chunk: the button loads it on demand and prefetches it on hover,
        focus and when the browser is idle, so it adds nothing to the initial bundle.
      </P>
      <CodeBlock language="tsx">{`<ConnectButton label="Connect Wallet" />`}</CodeBlock>

      <H3>Connecting</H3>
      <P>
        While a wallet connection is in progress, the button shows a loading spinner.
        This state is automatic, no configuration needed.
      </P>
      <P>
        While a saved session is restored, the server render and the first moments of the restore
        show the plain disconnected button, disabled and <Code>{'aria-busy'}</Code>, so a first visit
        (nothing to restore) never shows &quot;Connecting...&quot;; it appears only when the restore
        takes longer than 300 ms.
      </P>

      <H3>Connected</H3>
      <P>
        Shows the party in its short form, <Code>{'hint::abcd…wxyz'}</Code>: the hint in the interface
        font and the fingerprint in monospace, skipping the <Code>{'1220'}</Code> prefix every party shares.
        The hint is chosen by whoever created the party, so it is never shown without fingerprint
        characters. On Devnet and Testnet a network chip sits beside it (see <Code>{'showNetwork'}</Code>);
        its name is part of the button&apos;s accessible label, not a separate stop. A ring on the avatar
        marks a transaction that is awaiting approval or whose outcome is unknown.
      </P>
      <P>The account menu (a popover, or a bottom sheet on narrow screens) shows:</P>
      <UL>
        <LI><Strong>Identity</Strong>: the hint, the fingerprint, the wallet and the network</LI>
        <LI><Strong>Callouts</Strong>: wrong network, an unknown transaction outcome, or an approval in progress</LI>
        <LI><Strong>Recent transactions</Strong> and authorized <Strong>holdings</Strong></LI>
        <LI><Strong>Copy party ID</Strong>: copies the full id, never the short form</LI>
        <LI><Strong>Disconnect</Strong>: asks first while a transaction is open, with Stay connected as the default, because disconnecting does not cancel it</LI>
      </UL>

      <H2 id="keyboard">Keyboard Navigation</H2>
      <P>
        Opening the wallet dialog moves focus inside. Tab and Shift+Tab stay within
        the dialog; Escape closes it and returns focus to the opener. Wallet-owned
        approval windows keep their own keyboard handling.
      </P>
      <P>
        The connected account menu supports Enter/Space, Arrow Up/Down, Home/End,
        Escape to close and return to the account button, and Tab to leave the menu.
        Avatar-only buttons include an accessible account name. The component's
        buttons do not submit an enclosing application form.
      </P>

      <H2 id="connected-label">Connected Label Formats</H2>
      <CodeBlock language="tsx">{`// Party short form (default)
<ConnectButton connectedLabel="address" />
// Result: "alice::7f3a…1d3f"

// The wallet's name from the registry
<ConnectButton connectedLabel="wallet" />
// Result: "Console Wallet"

// Custom format
<ConnectButton
  connectedLabel="custom"
  formatAddress={(partyId) => \`Connected: \${partyId.slice(0, 12)}...\`}
/>
// Result: "Connected: party::abc1..."`}</CodeBlock>

      <H2 id="custom-styling">Custom Styling</H2>
      <P>
        You can override styles with the <Code>{'style'}</Code> and <Code>{'className'}</Code> props:
      </P>
      <CodeBlock language="tsx">{`<ConnectButton
  style={{ borderRadius: 8, fontSize: 16 }}
  className="my-connect-button"
/>`}</CodeBlock>

      <Callout type="tip" title="Custom Button">
        If you need full control over the button rendering, use the <Code>{'WalletModal'}</Code> component
        directly with your own trigger button, plus the <Code>{'useAccount'}</Code> and <Code>{'useDisconnect'}</Code> hooks.
        See <A href="/docs/wallet-modal">WalletModal</A> for details.
      </Callout>

      <H2 id="without-connect-button">Building a Custom Connect Button</H2>
      <P>
        For full control, skip <Code>{'ConnectButton'}</Code> and use hooks directly:
      </P>
      <CodeBlock language="tsx">{`import { useState } from 'react';
import { WalletModal, useAccount, useDisconnect, formatPartyId } from '@partylayer/react';

function CustomConnect() {
  const [modalOpen, setModalOpen] = useState(false);
  const { isConnected, party } = useAccount();
  const { disconnect } = useDisconnect();

  if (isConnected) {
    return (
      <div>
        <span title={String(party)}>{formatPartyId(String(party)).short}</span>
        <button onClick={() => disconnect()}>Disconnect</button>
      </div>
    );
  }

  return (
    <>
      <button onClick={() => setModalOpen(true)}>Connect</button>
      <WalletModal
        isOpen={modalOpen}
        onClose={() => setModalOpen(false)}
        onConnect={() => setModalOpen(false)}
      />
    </>
  );
}`}</CodeBlock>

      <PrevNext />
    </>
  );
}
