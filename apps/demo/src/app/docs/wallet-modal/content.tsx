'use client';

import { useDocs } from '../layout';

export default function WalletModalPage() {
  const { H1, H2, H3, P, Code, CodeBlock, PropsTable, Callout, PrevNext, UL, LI, Strong } = useDocs();

  return (
    <>
      <H1>WalletModal</H1>
      <P>
        <Code>{'WalletModal'}</Code> is a multi-state modal dialog that guides users through the
        wallet connection flow. It displays available wallets, handles the connection process, and
        shows success, error, or installation states.
      </P>

      <Callout type="tip">
        <Code>{'ConnectButton'}</Code> uses <Code>{'WalletModal'}</Code> internally. Use <Code>{'WalletModal'}</Code> directly
        only if you need a custom trigger button or want to control the modal state yourself.
      </Callout>

      <H2 id="basic-usage">Basic Usage</H2>
      <CodeBlock language="tsx">{`import { useState } from 'react';
import { WalletModal } from '@partylayer/react';

function App() {
  const [isOpen, setIsOpen] = useState(false);

  return (
    <>
      <button onClick={() => setIsOpen(true)}>
        Connect Wallet
      </button>
      <WalletModal
        isOpen={isOpen}
        onClose={() => setIsOpen(false)}
        onConnect={(sessionId) => {
          console.log('Connected!', sessionId);
          setIsOpen(false);
        }}
      />
    </>
  );
}`}</CodeBlock>

      <H2 id="props">Props</H2>
      <PropsTable data={[
        { prop: 'isOpen', type: 'boolean', description: 'Controls whether the modal is visible.' },
        { prop: 'onClose', type: '() => void', description: 'Called when the modal is dismissed (overlay click, close button, or Escape key).' },
        { prop: 'onConnect', type: '(sessionId: string) => void', description: 'Called when a wallet connection succeeds. Receives the new session ID.' },
        { prop: 'walletIcons', type: 'Record<string, string>', description: 'Custom wallet icon URLs, keyed by walletId. Overrides registry and PartyLayerKit icons.' },
        { prop: 'rememberLastWallet', type: 'boolean', default: 'true', description: 'List the wallet of the last successful connection first, marked "Last used", while it is still listed on the same network. Stores only the wallet id and network in localStorage (partylayer:last-wallet:v1). Also a PartyLayerKit prop.' },
        { prop: 'layout', type: '"compact" | "wide"', default: '"compact"', description: 'The modal\'s layout; see Layout below. Also a ConnectButton and PartyLayerKit prop.' },
        { prop: 'appName', type: 'string', description: 'Your app\'s name in the modal\'s brand header. Defaults to PartyLayerKit\'s appName.' },
        { prop: 'appIcon', type: 'string', description: 'URL of your app\'s icon for the brand header. Also a PartyLayerKit prop.' },
        { prop: 'walletConnectSetup', type: 'WalletConnectSetupStatus | null', description: 'Development builds only: the result of getWalletConnectSetup(). When it says needs-setup, the list ends with a "WalletConnect: setup needed" row linking to the project dashboard. Never shown in production or test builds. PartyLayerKit passes it for the default catalog.' },
      ]} />

      <H2 id="layout">Layout</H2>
      <P>
        Two layouts, chosen with <Code>{'layout'}</Code> on the modal, the ConnectButton or PartyLayerKit.
        <Code>{'"compact"'}</Code> (the default) is one column of about 390px: your app&apos;s icon and name
        above large wallet cards with status chips (Last used, Detected), and a height that morphs between
        views. <Code>{'"wide"'}</Code> is two panes on desktop: the wallet list, grouped into Last used,
        Detected, CIP-0103 Native and Available, beside a pane that explains what a Canton wallet is and
        then shows the QR code, the connecting state or the error for the wallet you picked. Both draw the
        QR code with your wallet&apos;s logo in its centre, show a ring that orbits the wallet&apos;s logo while
        it waits, and take the outcome&apos;s colour when it answers.
      </P>
      <P>
        On wide screens the modal is a centred panel (440px; the theme&apos;s <Code>{'modalWidth'}</Code>).
        At 560px and below, or on a touch screen up to 768px, it becomes a bottom sheet: full width,
        top corners rounded, no backdrop blur, and the bottom padded by the safe-area inset. The inset
        is non-zero only when the page sets <Code>{'viewport-fit=cover'}</Code> in its viewport meta tag.
        The switch is pure CSS. Motion follows <Code>{'prefers-reduced-motion'}</Code> and the
        theme&apos;s <Code>{'motion'}</Code> option.
      </P>

      <H2 id="flow-states">Modal Flow States</H2>
      <P>
        The modal transitions through several states during the connection process:
      </P>

      <H3>1. Wallet List</H3>
      <P>
        The default view showing all available wallets. Wallets are grouped into two categories:
      </P>
      <UL>
        <LI><Strong>CIP-0103 Native</Strong>: wallets flagged <Code>{'cip0103.native'}</Code> in the registry (shown first with a "CIP-0103" badge)</LI>
        <LI><Strong>Registry Wallets</Strong>: verified wallets from the PartyLayer registry</LI>
      </UL>
      <P>
        Each row shows the wallet name, icon and where the connection happens (extension, phone,
        popup). Badges: CIP-0103, Beta, and Detected for a wallet that announced itself in this
        browser. The last wallet used on this network is listed first, marked &quot;Last used&quot;.
        The wallet guide (&quot;New to Canton wallets?&quot;) explains each badge. With more than five
        wallets a search field appears.
      </P>

      <H3>2. Connecting</H3>
      <P>
        After selecting a wallet, the modal shows a connecting state with the wallet{"'"}s icon
        and a progress ring. The wallet{"'"}s native UI (extension popup, QR code, deep link)
        activates during this phase. The view appears only once the attempt has run 150 ms, so a
        wallet that answers at once goes straight to its outcome. After 8 seconds a hint says where
        the request may be (another browser window, or behind this one for a popup wallet).
      </P>
      <P>
        For a QR pairing, a Copy link button copies the pairing link (only a WalletConnect
        <Code>{' wc:'}</Code> URI or an allowlisted wallet page is ever copied), and on phones an
        &quot;Open in wallet&quot; button opens it. A custom-scheme link opens in the same tab.
      </P>

      <H3>3. Success</H3>
      <P>
        On successful connection, the <Code>{'onConnect'}</Code> callback fires at once with the session ID,
        then a success animation plays and the modal calls <Code>{'onClose'}</Code> after a brief delay. You
        can close the modal as soon as the session arrives without losing the callback.
      </P>

      <H3>4. Error</H3>
      <P>
        If connection fails, the modal shows the error message with a "Try Again" button.
        Common errors include user rejection, timeout, and transport failures. If the browser blocks the
        wallet&apos;s approval window, the modal says so and offers an &quot;Open wallet&quot; button that opens it again
        within that click. A blocked window is never reported as a cancellation.
      </P>

      <H3>5. Not Installed</H3>
      <P>
        If the selected wallet isn{"'"}t detected, the modal shows an installation prompt with a
        link to the wallet{"'"}s website (from the wallet{"'"}s <Code>{'website'}</Code> field, with a
        built-in fallback URL for known wallets). Mobile flows may also show a deep-link button.
      </P>

      <H2 id="registry-status">Registry Status</H2>
      <P>
        The modal displays a subtle registry status indicator showing whether wallet data is
        from a live registry fetch, cached, or if the registry is unreachable (with an offline badge).
      </P>

      <H2 id="keyboard">Keyboard Navigation</H2>
      <UL>
        <LI>On open, focus goes to the search field (with a mouse or trackpad) or the first wallet; on a touch screen the search is never focused, so the keyboard does not cover the list</LI>
        <LI>On every view change, focus moves to the new view&apos;s heading, which also labels the dialog</LI>
        <LI>Status that is not focused (loading, search results, copy feedback, the waiting hint) is announced through one polite live region</LI>
        <LI><Code>{'Escape'}</Code>: closes the modal (explicit handler)</LI>
        <LI>Wallet options are standard buttons, so <Code>{'Tab'}</Code> moves focus between them and <Code>{'Enter'}</Code> or <Code>{'Space'}</Code> activates the focused wallet (native browser behavior)</LI>
      </UL>

      <H2 id="custom-icons">Custom Wallet Icons</H2>
      <P>
        You can override wallet icons at the modal level (in addition to <Code>{'PartyLayerKit'}</Code>):
      </P>
      <CodeBlock language="tsx">{`<WalletModal
  isOpen={isOpen}
  onClose={() => setIsOpen(false)}
  onConnect={handleConnect}
  walletIcons={{
    console: '/my-custom-console-icon.png',
    loop: '/my-custom-loop-icon.svg',
  }}
/>`}</CodeBlock>

      <Callout type="note">
        Icons passed to <Code>{'WalletModal'}</Code> merge with (and override) icons from <Code>{'PartyLayerKit'}</Code>{"'"}s
        {' '}<Code>{'walletIcons'}</Code> prop.
      </Callout>

      <PrevNext />
    </>
  );
}
