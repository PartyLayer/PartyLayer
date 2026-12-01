'use client';

import { useDocs } from '../../layout';

export default function SendContent() {
  const { H1, H2, H3, P, Code, CodeBlock, Callout, PrevNext, A, UL, LI, Strong } = useDocs();

  return (
    <>
      <H1>Send Wallet</H1>

      <P>
        <Strong>Send Connect</Strong> is a passkey-based Canton browser wallet. PartyLayer discovers
        it through <Code>canton:announceProvider</Code> and uses the wallet’s CIP-0103 provider for
        connections and requests. <A href="https://sigilry.org">Sigilry</A> is Send’s open-source
        implementation of the dApp connection API.
      </P>

      <H2 id="how-send-differs">How Send Differs</H2>

      <div style={{ overflowX: 'auto', marginBottom: 24 }}>
        <table style={{
          width: '100%', borderCollapse: 'collapse', fontSize: 14,
          fontFamily: 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif',
          border: '1px solid rgba(15,23,42,0.10)', borderRadius: 10, overflow: 'hidden',
        }}>
          <thead>
            <tr style={{ background: '#F5F6F8' }}>
              {['Property', 'Send', 'Notes'].map(h => (
                <th key={h} style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 600, color: '#0B0F1A', borderBottom: '1px solid rgba(15,23,42,0.10)', fontSize: 13 }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[
              { prop: 'Authentication', send: 'Passkey (WebAuthn-PRF)', note: 'Touch ID / Face ID prompt per signature' },
              { prop: 'Discovery', send: 'canton:announceProvider', note: 'EIP-6963-style discovery; requests use the selected provider' },
              { prop: 'Networks', send: 'Devnet, Testnet, Mainnet', note: 'Use the same network in Send Connect and the dApp' },
            ].map(r => (
              <tr key={r.prop} style={{ borderBottom: '1px solid rgba(15,23,42,0.10)' }}>
                <td style={{ padding: '10px 14px', fontWeight: 500, color: '#0B0F1A' }}>{r.prop}</td>
                <td style={{ padding: '10px 14px', color: '#0B0F1A', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12.5 }}>{r.send}</td>
                <td style={{ padding: '10px 14px', color: '#64748B' }}>{r.note}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <H2 id="installation">Installation</H2>
      <P>
        Install <A href="https://chromewebstore.google.com/detail/send-connect/ldmohiccoioolenadmogclhoklmanpgi">Send Connect</A>{' '}
        in Chrome. Open the extension, select the network your dApp uses, and sign in on that network.
      </P>
      <CodeBlock language="bash">{`npm install @partylayer/react @tanstack/react-query`}</CodeBlock>
      <P>
        Use <Code>PartyLayerKit</Code> with your dApp’s network. The kit discovers the installed
        extension automatically and the registry supplies its listing.
      </P>
      <P>
        Existing apps should resolve <Code>@partylayer/core</Code> to version <Code>0.16.2</Code> or
        later for Send Connect’s network checks. Check your lockfile when updating the SDK.
      </P>
      <CodeBlock language="tsx">{`import { ConnectButton, PartyLayerKit } from '@partylayer/react';

export function WalletConnection() {
  return (
    <PartyLayerKit network="devnet" appName="My dApp">
      <ConnectButton />
    </PartyLayerKit>
  );
}`}</CodeBlock>

      <H2 id="connection-flow">Connection Flow</H2>
      <CodeBlock language="tsx">{`import { useConnect } from '@partylayer/react';

function ConnectWithSend() {
  const { connect, isConnecting } = useConnect();
  return (
    <button
      onClick={() => connect({ walletId: 'send' })}
      disabled={isConnecting}
    >
      {isConnecting ? 'Connecting…' : 'Connect with Send'}
    </button>
  );
}`}</CodeBlock>
      <P>End-to-end user experience:</P>
      <UL>
        <LI>User clicks <Strong>Connect with Send</Strong>.</LI>
        <LI>Send extension shows its{' '}<Strong>Connect to Site?</Strong>{' '}permission prompt.</LI>
        <LI>On approval, the OS surfaces a{' '}<Strong>passkey prompt</Strong> (Touch ID / Face ID).</LI>
        <LI>After approval, PartyLayer loads the primary account and the wallet-reported network.</LI>
      </UL>
      <Callout type="note">
        Send Connect manages passkey prompts for connection, signing and transaction approval.
      </Callout>

      <H2 id="reading-the-ledger">Reading the Ledger</H2>
      <P>
        Send proxies the Canton v2 JSON Ledger API through Sigilry{"'"}s <Code>{'ledgerApi'}</Code> RPC
        method. Use <Code>{'useLedgerApi'}</Code> for any read-side query:
      </P>
      <CodeBlock language="tsx">{`import { useLedgerApi } from '@partylayer/react';
import { useEffect, useState } from 'react';

function LedgerEndDisplay() {
  const { ledgerApi } = useLedgerApi();
  const [offset, setOffset] = useState<string | null>(null);

  useEffect(() => {
    ledgerApi({
      requestMethod: 'GET',
      resource: '/v2/state/ledger-end',
    }).then((result) => {
      if (!result) return;
      const parsed = JSON.parse(result.response) as { offset: string };
      setOffset(parsed.offset);
    });
  }, [ledgerApi]);

  return <div>Ledger end: {offset ?? 'loading…'}</div>;
}`}</CodeBlock>
      <P>
        For active-contracts queries with <Code>{'eventFormat'}</Code>, see the{' '}
        <A href="/docs/wallet-balances">Wallet Balances</A> guide, Send accepts the same
        request shape as the other ledger-API-capable adapters.
      </P>

      <H2 id="token-transfers">Token Standard Transfers (CIP-56)</H2>
      <P>
        Send signs and submits transactions in a single step via{' '}
        <Code>{'prepareExecuteAndWait'}</Code>. Your dApp supplies the commands and any required choice context. Send Connect handles signing
        and submission. Call{' '}
        <Code>{'submitTransaction'}</Code> with a <Code>{'JsPrepareSubmissionRequest'}</Code>:
      </P>
      <CodeBlock language="tsx">{`import { useSubmitTransaction } from '@partylayer/react';

const { submit } = useSubmitTransaction();

await submit({
  signedTx: {
    commandId: crypto.randomUUID(),
    commands: [
      {
        ExerciseCommand: {
          templateId:
            '#splice-api-token-transfer-instruction-v1:Splice.Api.Token.TransferInstructionV1:TransferFactory',
          contractId: factoryCid,
          choice: 'TransferFactory_Transfer',
          choiceArgument: { /* …Scan-derived shape… */ },
        },
      },
    ],
    actAs: [session.partyId],
  },
});`}</CodeBlock>
      <P>
        See <A href="/docs/token-transfers">Token Transfers</A> for the full CIP-56 flow including the
        Scan <Code>{'/registry/transfer-instruction/v1/transfer-factory'}</Code> endpoint and the
        choice-context tagged-union shape.
      </P>
      <H2 id="capabilities">Capability Matrix</H2>
      <UL>
        <LI><Strong>connect</Strong>, supported (Sigilry <Code>{'connect'}</Code> RPC + <Code>{'getPrimaryAccount'}</Code>)</LI>
        <LI><Strong>disconnect</Strong>, supported</LI>
        <LI><Strong>restore</Strong>, supported (silent <Code>{'status'}</Code> probe; no popup on reload)</LI>
        <LI><Strong>signMessage</Strong>, supported (passkey-signed)</LI>
        <LI><Strong>signTransaction</Strong>, <Strong>not supported</Strong>; fused into{' '}
          <Code>{'prepareExecute'}</Code>. Calling it throws{' '}
          <Code>{'CapabilityNotSupportedError'}</Code> pointing at <Code>{'submitTransaction'}</Code>.</LI>
        <LI><Strong>submitTransaction</Strong>, supported via{' '}
          <Code>{'prepareExecuteAndWait'}</Code>; receipt populated from{' '}
          <Code>{'tx.payload.updateId'}</Code>.</LI>
        <LI><Strong>ledgerApi</Strong>, supported for routes allowed by Send Connect.</LI>
        <LI><Strong>events</Strong>, supported; <Code>{'txChanged'}</Code> bridged to PartyLayer{' '}
          <Code>{'tx:status'}</Code>.</LI>
        <LI><Strong>Discovery</Strong> uses the extension’s announcement to route requests to Send Connect.</LI>
      </UL>

      <H2 id="network-support">Network Support</H2>
      <P>
        Send Connect 0.6.5 exposes <Code>canton:devnet</Code>, <Code>canton:testnet</Code> and{' '}
        <Code>canton:mainnet</Code>. Select the same network in Send Connect and in{' '}
        <Code>PartyLayerKit</Code>. If the active wallet is on a different network, switch in the
        extension and reconnect before signing or submitting.
      </P>
      <Callout type="note">
        The <A href="/kit-demo">Kit Demo</A> lets you choose a network. A successful connection
        establishes the wallet session. Confirm the ledger update separately when testing transfers
        or traffic purchases.
      </Callout>

      <H2 id="troubleshooting">Troubleshooting</H2>
      <UL>
        <LI><Strong>Send is missing.</Strong> Install or enable Send Connect for the dApp origin,
          reload the page and check the dApp network.</LI>
        <LI><Strong>Wrong network.</Strong> Switch to the dApp’s network in Send Connect, sign in on
          that network and reconnect.</LI>
        <LI><Strong>Connection cancelled.</Strong> Reopen Send when you’re ready to approve the
          connection.</LI>
        <LI><Strong>Transaction errors with hint{' '}{'"Execute Unknown on Unknown"'}</Strong>, legacy{' '}
          <Code>{'Amulet_Transfer'}</Code> exercise on <Code>{'Splice.Amulet:Amulet'}</Code>. Migrate to
          CIP-56 <Code>{'TransferFactory_Transfer'}</Code>; see{' '}
          <A href="/docs/token-transfers">Token Transfers</A>.</LI>
      </UL>

      <H2 id="security-notes">Security Notes</H2>
      <UL>
        <LI><Strong>Private keys never leave the extension.</Strong> Passkey signing happens on the
          user{"'"}s device through WebAuthn-PRF; PartyLayer never touches the underlying key
          material.</LI>
        <LI><Strong>Keep authorization in the wallet.</Strong> PartyLayer keeps access tokens out
          of its session view and checks the live provider when restoring a native session.
          See <A href="/docs/advanced#session-persistence">session persistence</A>.</LI>
        <LI><Strong>Separate wallet identities.</Strong> PartyLayer matches the extension’s
          announcement and routes requests to the selected provider.</LI>
      </UL>

      <H3 id="references">References</H3>
      <UL>
        <LI><A href="https://info.send.it/docs/send-connect/overview">Send Connect documentation</A></LI>
        <LI><A href="https://sigilry.org">Sigilry, open-source dApp SDK powering Send</A></LI>
        <LI><A href="/docs/token-transfers">CIP-56 Token Standard guide</A></LI>
        <LI><A href="/docs/wallets">Supported wallet capability matrix</A></LI>
      </UL>

      <PrevNext />
    </>
  );
}
