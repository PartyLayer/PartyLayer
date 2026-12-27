/**
 * Hand-written integration notes, one per wallet. This module IS the content
 * gate for /wallets/<id>: a wallet with an entry here gets an indexable page in
 * the sitemap, a wallet without one gets a generated page marked noindex.
 *
 * HOW THESE ARE WRITTEN, and it is not a style preference.
 *
 * CONTRIBUTING.md, "A document citing no source outside itself is not evidence",
 * records a failure that happened on these exact pages' subject matter: a
 * document stated that a third-party wallet "signs; it does not submit", sourced
 * only from this repository's own adapter for it. An adapter that implements no
 * submit path is evidence about the adapter, not about the vendor's service.
 *
 * So every sentence here is a claim about OUR integration, sourced from our
 * adapter code and our registry entry, and is written that way:
 *
 *   yes  "ConsoleAdapter exposes no switchNetwork path."
 *   no   "Console Wallet cannot switch networks."
 *
 * Where something is not available, `notAvailable` names the reason without
 * telling the vendor what to build. Anything about what a wallet's own service
 * does belongs to that wallet's documentation, which `homepage` links to.
 */

export interface NotAvailable {
  /** The capability a reader might reasonably expect. */
  what: string;
  /** Why it is not available through this adapter. About our code, not theirs. */
  why: string;
}

export interface Gotcha {
  title: string;
  body: string;
}

export interface Trouble {
  /** What the developer sees. Verbatim message text where the adapter has one. */
  symptom: string;
  /** Why it happens, sourced from the adapter. */
  cause: string;
  /** What to do about it. */
  fix: string;
}

export interface WalletNote {
  /** One paragraph: what this integration is and who it suits. */
  summary: string;
  /** Extra package to install beyond @partylayer/react, if any. */
  installPackage: string;
  /** True when @partylayer/react does not include this wallet: the page then installs installPackage and shows `construct` as the main example. */
  separateInstall?: boolean;
  /** Real construction, mirroring apps/shared-adapters/src/index.ts. */
  construct: string;
  /** Whether construction needs configuration the app must supply. */
  requiresConfig: boolean;
  /** What the connect call actually does, in order. */
  connectionFlow: string;
  /** What this wallet's transport class means for the app building against it. */
  transportImplication: string;
  notAvailable: NotAvailable[];
  gotchas: Gotcha[];
  troubleshooting: Trouble[];
}


export const WALLET_NOTES: Record<string, WalletNote> = {
  supanova: {
    summary:
      'PartyLayer includes Supanova Wallet through its official CIP-0103 provider. Choose Devnet or Mainnet and the beta channel.',
    installPackage: '',
    construct: '',
    requiresConfig: false,
    connectionFlow:
      'Choose Supanova in Connect Wallet and approve the dApp in the Supanova window. PartyLayer verifies the active account and network and can restore an approved session when you return.',
    transportImplication:
      'Start connection, message signing and transaction approval from a user click. For a verified app identity, register the app domain with Supanova and pass its public project ID in the supanova option.',
    notAvailable: [
      { what: 'Testnet', why: 'The beta entry uses the Devnet and Mainnet gateways documented by Supanova.' },
      { what: 'Detached transaction signing', why: 'PartyLayer requests approval and submission together through prepareExecuteAndWait.' },
    ],
    gotchas: [
      { title: 'Scope ledger queries to the connected party', body: 'Specify named templates or interfaces in the Ledger API event format. The wallet controls which endpoints and party data it authorizes.' },
      { title: 'Read wallet events through the provider', body: 'Use client.asProvider() for CIP-0103 account, connection and transaction events, or await a submission receipt and reconcile its update ID.' },
    ],
    troubleshooting: [
      { symptom: 'The approval window does not open', cause: 'The browser can block popups opened outside user activation.', fix: 'Allow wallet popups for the site and retry directly from Connect Wallet.' },
    ],
  },
  grofty: {
    summary:
      'Connect to Grofty Wallet through standard CIP-0103 browser discovery. Select Mainnet and the beta channel. The Grofty team documents support for extension version 2.0.4 and newer.',
    installPackage: '',
    construct: '',
    requiresConfig: false,
    connectionFlow:
      'The kit matches the installed extension and connects to its announced provider. Account access, message signing and transaction approval are handled by the wallet.',
    transportImplication:
      'On desktop Chromium browsers the picker links to the Chrome Web Store. Complete Grofty onboarding in the extension before connecting.',
    notAvailable: [
      { what: 'Devnet and Testnet', why: 'The beta entry follows the Mainnet network documented by Grofty.' },
      { what: 'General Ledger API access', why: 'The provider documents a fixed set of read operations. The kit omits the general ledgerApi capability.' },
    ],
    gotchas: [
      {
        title: 'Reconcile transaction outcomes',
        body: 'Use the returned update ID and a supported read source to verify a completed operation. Account approval and message signing are separate wallet actions.',
      },
    ],
    troubleshooting: [],
  },
  fordefi: {
    summary:
      'Connect to the Fordefi browser extension through standard CIP-0103 browser discovery on Mainnet. The extension announces itself as fordefi, the id the reference dApp SDK lists. The entry is marked beta until it is tested with a live Fordefi vault.',
    installPackage: '',
    construct: '',
    requiresConfig: false,
    connectionFlow:
      'The kit matches the installed extension by its announced id and connects to its provider. Account access, message signing and transaction approval follow the policies of the Fordefi organization.',
    transportImplication:
      'On desktop Chromium browsers the picker links to the Chrome Web Store. A Canton vault in a Fordefi organization is needed before connecting; Fordefi enables Canton vaults on request.',
    notAvailable: [
      { what: 'Devnet and Testnet', why: 'Fordefi documents Canton support on Mainnet only.' },
    ],
    gotchas: [
      {
        title: 'Approvals can wait on organization policy',
        body: 'A transaction may need approvers in the Fordefi organization before it is signed. Keep the returned update ID or an unknown outcome as it is, and reconcile it rather than submitting again.',
      },
    ],
    troubleshooting: [],
  },
  vala: {
    summary:
      'Vala is available on Devnet and Mainnet as a beta wallet through its published ProviderAdapter. PartyLayer wraps the official factory through the generic discovery bridge; the registry supplies the wallet host for the active network.',
    installPackage: '@vala-wallet/dapp-sdk@0.1.0',
    construct: `import { valaAdapterFactory } from '@vala-wallet/dapp-sdk';

const vala = valaAdapterFactory;
// Pass vala to PartyLayerKit with network="devnet" or network="mainnet".
// PartyLayer resolves the host from the registry.`,
    requiresConfig: false,
    connectionFlow:
      'The factory constructs Vala with the host for the active network from the registry. Connect opens the Vala login popup when there is no saved session. After login, the bridge reads the primary account and network. Message signing and transaction submission open an approval popup; the published Vala SDK polls for the result and returns it to the caller.',
    transportImplication:
      'This is a hosted popup integration. Start connect, sign and submit from a user action so the browser can open the approval window. A Vala account is required; follow the wallet homepage for access.',
    notAvailable: [
      { what: 'testnet', why: 'The registry entry currently declares Devnet and Mainnet only.' },
      { what: 'provider event subscriptions', why: 'The discovery bridge exposes request results without declaring the events capability.' },
      { what: 'detached transaction signing', why: 'This integration declares submitTransaction, with signTransaction: false.' },
    ],
    gotchas: [
      { title: 'Match the dApp network', body: 'Set network="devnet" or network="mainnet" on PartyLayerKit. Vala is marked Beta in the picker on both networks; the default channel is stable.' },
      { title: 'Reload uses the saved wallet session', body: 'Vala supplies restore(), which the generic bridge calls when reviving a persisted PartyLayer session. If the wallet session is no longer valid, reconnect.' },
    ],
    troubleshooting: [
      { symptom: 'The browser blocked the Vala popup', cause: 'The browser did not allow the wallet approval window to open.', fix: 'Retry from a user click and allow popups for your dApp.' },
    ],
  },
  console: {
    summary:
      'PartyLayer discovers Console Wallet through CIP-0103 on Devnet, Testnet and Mainnet. The optional ConsoleAdapter configures the separate extension and mobile QR flows described below.',
    installPackage: '@partylayer/adapter-console',
    construct: `import { ConsoleAdapter } from '@partylayer/adapter-console';

// No configuration required. The default target is 'combined': the adapter
// tries the extension first and falls back to the QR and deep-link flow.
const console = new ConsoleAdapter();

// Pin a single path when you do not want the fallback:
//   new ConsoleAdapter({ target: 'local' })   extension only
//   new ConsoleAdapter({ target: 'remote' })  QR and deep link only`,
    requiresConfig: false,
    connectionFlow:
      'The default kit connects to the installed Console provider through Canton discovery. Applications that explicitly register ConsoleAdapter can use its combined mode or select the local or mobile path.',
    transportImplication:
      'Use the native browser extension with the default kit. For Console’s QR and deep-link flow, follow the advanced setup above and select the remote target.',
    notAvailable: [
      {
        what: 'switchNetwork',
        why: 'The registry entry declares switchNetwork: false, and ConsoleAdapter exposes no switchNetwork path. Configure the network on PartyLayerKit instead.',
      },
      {
        what: 'multi-party flows',
        why: 'The registry entry declares multiParty: false. Nothing in ConsoleAdapter implements a multi-party path.',
      },
    ],
    gotchas: [
      {
        title: 'signMessage sends base64, not raw text',
        body: "ConsoleAdapter base64-encodes the message's UTF-8 bytes before sending. The registry entry records this as adapter config signMessageBase64: true. If you compare a signature against one produced by signing raw bytes elsewhere, they will not match.",
      },
      {
        title: 'transfer requires an explicit deadline',
        body: 'ConsoleAdapter refuses a transfer intent with no executeBefore, throwing CapabilityNotSupportedError rather than choosing a deadline for you. Always set intent.executeBefore as an ISO 8601 timestamp.',
      },
      {
        title: 'connect throws rather than inventing a party id',
        body: "Earlier versions returned a generated party id of the form party-<timestamp> when the wallet returned none. That value never came from the wallet, and a session carrying it failed later, far from the cause. ConsoleAdapter.connect now throws instead. This was our defect, not the wallet's.",
      },
    ],
    troubleshooting: [
      {
        symptom: 'WalletNotInstalledError: "Console Wallet extension not detected. Install from https://consolewallet.io"',
        cause: "The adapter is running in 'local' target, or resolved to the local path, and checkExtensionAvailability() reported a status other than installed.",
        fix: "Leave target at the default 'combined' so the QR and deep-link path stays available, or gate the wallet behind an install call to action when you deliberately pin 'local'.",
      },
      {
        symptom: '"Console Wallet returned no party id from getPrimaryAccount, so there is no account to connect."',
        cause: 'The connect handshake completed but getPrimaryAccount came back without a partyId, so there is no account to build a session from.',
        fix: 'Treat it as a failed connect and let the user retry. Do not synthesise an id: this is the exact case where the adapter used to fabricate one and fail later instead.',
      },
      {
        symptom: 'CapabilityNotSupportedError mentioning "ledgerApi"',
        cause: 'The connected extension build does not expose the CIP-0103 ledgerApi method, so the adapter has nothing to proxy the request to.',
        fix: 'Feature-detect before offering ledger reads in your UI, and handle the rejection rather than assuming ledgerApi is always present.',
      },
      {
        symptom: 'Connect rejects with the wallet\'s own reason text',
        cause: 'The connect result came back with isConnected false; the adapter surfaces the reason the wallet gave rather than replacing it.',
        fix: 'Show that reason to the user. It is the wallet\'s message, not ours, and it is usually more specific than anything generic we could substitute.',
      },
    ],
  },

  loop: {
    summary:
      'PartyLayer connects Loop through Loop\'s own CIP-0103 provider from the official SDK, on Devnet, Testnet and Mainnet. The SDK loads when the user connects or restores a session. The bundled LoopAdapter is deprecated.',
    installPackage: '',
    construct: `// Deprecated: keeps the old LoopAdapter path during the deprecation window.
// It shadows the default path; the two never both initialize Loop on a page.
import { LoopAdapter } from '@partylayer/sdk';

<PartyLayerKit network="devnet" appName="My dApp" additionalAdapters={[new LoopAdapter()]} />`,
    requiresConfig: false,
    connectionFlow:
      'Choosing Loop opens Loop\'s QR or popup flow. Loop approves over its own connection, so closing a Loop window is never read as a refusal; cancelling the flow is. On a return visit PartyLayer restores the session Loop still authorizes, without a QR. Loop is initialized once per page, so reload before changing networks.',
    transportImplication:
      'There is no install state to render, which changes the shape of your picker: selecting this wallet always opens a flow, and a user with no Loop account discovers that only after the window appears. Budget for a visible cancel path and a retry, because a QR flow that the user abandons is a normal outcome here rather than an error condition.',
    notAvailable: [
      {
        what: 'signTransaction',
        why: 'The registry entry declares signTransaction: false. Loop approves and submits in one step; there is no detached sign-only path.',
      },
      {
        what: 'Preapproval fields',
        why: 'Loop\'s CIP-0103 account does not report payout preapproval, so the session carries none rather than a guessed value.',
      },
    ],
    gotchas: [
      {
        title: 'Upgrading from LoopAdapter signs users out once',
        body: 'A session saved by the bundled LoopAdapter is not restored on the new path: the first load after the upgrade emits session:expired. Loop keeps its own authorization, so connecting again shows no QR, and the new session restores on later reloads.',
      },
      {
        title: 'updateId is the ledger update id, and is omitted when absent',
        body: 'A transaction receipt carries Loop\'s update id only when Loop returns one. A request or submission id is never substituted, so a caller can tell "no update id" apart from a real one.',
      },
    ],
    troubleshooting: [
      {
        symptom: 'USER_REJECTED "Connection canceled by user"',
        cause: 'The user closed Loop\'s QR or connection window before approving.',
        fix: 'This is a user outcome, not a fault. Offer a retry and do not log it as an error.',
      },
      {
        symptom: '"Loop was initialized for another network. Reload the page before changing Loop networks."',
        cause: 'Loop\'s SDK can be initialized once per page, and this page already initialized it for another network.',
        fix: 'Reload the page after changing the app\'s network, then connect again.',
      },
      {
        symptom: '"Loop is in use on this page by the deprecated LoopAdapter; reload to switch."',
        cause: 'An explicitly registered LoopAdapter already initialized Loop on this page, so the default path refuses to initialize it a second time.',
        fix: 'Use one Loop path per page: remove LoopAdapter from adapters or additionalAdapters, or keep it everywhere on the page.',
      },
    ],
  },

  cantor8: {
    summary:
      'The Cantor8 integration uses the wallet SDK to sign messages and submit transactions through a hosted popup on Devnet and Mainnet.',
    installPackage: '@partylayer/adapter-cantor8',
    construct: `import { Cantor8Adapter } from '@partylayer/adapter-cantor8';

// dappUrl defaults to the page origin, which is what you want in a browser app.
const cantor8 = new Cantor8Adapter();

// Override only when the origin the wallet should see differs from the page's:
//   new Cantor8Adapter({ dappUrl: 'https://app.example.com' })`,
    requiresConfig: false,
    connectionFlow:
      'The adapter passes a dApp URL into the wallet SDK popup handshake, defaulting to the page origin. The wallet SDK owns the popup and the postMessage channel back to your page.',
    transportImplication:
      'The origin your page runs on is part of the handshake, so a deployment whose public origin differs from the one the browser sees, behind a proxy or on a preview URL, is the case to check first when a handshake never completes. Overriding dappUrl exists for exactly that, and is not something a normal browser app needs to set.',
    notAvailable: [
      {
        what: 'signTransaction',
        why: 'The registry entry declares signTransaction: false.',
      },
    ],
    gotchas: [
      {
        title: 'submitTransaction takes the wallet SDK\'s signAndExecute input',
        body: 'This adapter does not accept the same signedTx shape as the others. It requires the object the wallet SDK\'s signAndExecute expects: { note?, partyId, commandId, commandsJson, disclosedContracts? }. Passing a signed payload built for another adapter fails here.',
      },
      {
        title: 'Sign for the connected party',
        body: 'Use useSignMessage() with the complete challenge. The kit asks Cantor8 to sign the exact string and checks the connected party before and after approval.',
      },
    ],
    troubleshooting: [
      {
        symptom: '"Cantor8 returned no account after connect"',
        cause: 'The popup handshake resolved but carried no account for the adapter to build a session from.',
        fix: 'Treat it as a failed connect and retry. Check that the origin in the handshake matches the origin the browser is actually on.',
      },
      {
        symptom: 'submitTransaction rejects with a message about signedTx shape',
        cause: 'The payload was not the wallet SDK signAndExecute input this adapter forwards.',
        fix: 'Build { partyId, commandId, commandsJson } and pass disclosedContracts and note when you have them. The rejection names the required keys.',
      },
      {
        symptom: '"Browser environment required"',
        cause: 'A connect call ran with no window available, typically during server-side rendering.',
        fix: 'Move the call into a client-side effect.',
      },
    ],
  },

  nightly: {
    summary:
      'PartyLayer connects the Nightly extension (1.51.54 and later) through standard CIP-0103 announce discovery on Canton Mainnet. The bundled NightlyAdapter is deprecated: the extension no longer has the methods it submits and transfers with.',
    installPackage: '',
    construct: '',
    requiresConfig: false,
    connectionFlow:
      'The kit matches Nightly\'s announcement and talks to it over its own announce channel. Choosing Nightly opens Nightly\'s approval window; Nightly never approves a connect on its own. Nightly starts disconnected after a reload, so a saved session expires and the user connects again.',
    transportImplication:
      'Nightly is listed only where the extension announces itself, so presence is proven by the announcement. Nightly reports only Canton Mainnet: an app on Devnet or Testnet sees the installed extension but its network check blocks signing and submission.',
    notAvailable: [
      { what: 'Devnet and Testnet', why: 'Extension 1.51.54 reports only Canton Mainnet.' },
      { what: 'requestTransfer', why: 'Nightly\'s CIP-0103 surface has no transfer method. Build the transfer as Ledger commands and use submitTransaction.' },
      { what: 'signTransaction', why: 'Nightly approves and submits in one step; there is no detached sign-only path.' },
    ],
    gotchas: [
      {
        title: 'A pushed failure is not the final answer',
        body: 'Nightly pushes a failed transaction status on any error, including after it may already have sent the command. PartyLayer waits for the call\'s own answer: a refusal before signing stays rejected, and anything ambiguous is SUBMISSION_OUTCOME_UNKNOWN. Check the ledger before offering a resend.',
      },
    ],
    troubleshooting: [
      {
        symptom: 'TRANSPORT_ERROR "The wallet did not establish a connection"',
        cause: 'Nightly has no Canton wallet yet, or the user declined the connect in Nightly.',
        fix: 'Ask the user to finish Nightly onboarding, then connect again.',
      },
      {
        symptom: 'A network mismatch on Devnet or Testnet',
        cause: 'Nightly reports Canton Mainnet whatever network the app is on.',
        fix: 'Offer Nightly on Mainnet only.',
      },
    ],
  },

  bron: {
    summary:
      'BronAdapter is the only integration here that authenticates with OAuth2 against an API rather than talking to something in the browser. The registry classifies its transport as an enterprise API. It is also the only adapter in this set whose constructor requires configuration, and the only one that expects your application to own part of the auth flow rather than handling all of it internally.',
    installPackage: '@partylayer/adapter-bron',
    construct: `import { BronAdapter } from '@partylayer/adapter-bron';

// requiresConfig: true in the registry entry. Both blocks are mandatory.
const bron = new BronAdapter({
  auth: {
    authorizationUrl: process.env.NEXT_PUBLIC_BRON_AUTH_URL!,
    tokenUrl: process.env.NEXT_PUBLIC_BRON_TOKEN_URL!,
    clientId: process.env.NEXT_PUBLIC_BRON_CLIENT_ID!,
    redirectUri: \`\${window.location.origin}/callback\`,
    usePKCE: true, // recommended for a browser client
  },
  api: { baseUrl: process.env.NEXT_PUBLIC_BRON_API_URL! },
});`,
    requiresConfig: true,
    connectionFlow:
      'The adapter holds an auth client and an API client. It opens the authorization URL in a popup, and access tokens are kept in memory by default rather than written to storage. There is no URL-inferred or NODE_ENV-inferred mock: a test that wants one constructs it explicitly.',
    transportImplication:
      'Nothing about this adapter runs in the user\'s browser extension or a wallet popup you do not control, which means the failure modes are the ones you already know from OAuth rather than wallet ones: popup blockers, redirect URI mismatches, and token lifetime. It also means the wallet is only available to users your OAuth client already recognises, so it belongs behind a different entry point in most apps than the self-custody wallets.',
    notAvailable: [
      {
        what: 'submitTransaction',
        why: 'The registry entry declares submitTransaction: false, and BronAdapter implements no submit path. What the Bron service itself offers is a question for Bron, not something this repository has established.',
      },
      {
        what: 'transaction status',
        why: 'The registry entry declares transactionStatus: false.',
      },
    ],
    gotchas: [
      {
        title: 'Your application handles the OAuth callback, not the adapter',
        body: 'The adapter does not implement the redirect handler. It says so directly: an unimplemented callback path raises "OAuth callback not implemented in adapter, handle in app". You must serve the route named by redirectUri, read the authorization code from the query string, and complete the exchange yourself. This is the step most likely to be missed on first integration.',
      },
      {
        title: 'Use PKCE in the browser',
        body: 'BronAuthConfig accepts an optional clientSecret for server-side flows. Do not put one in a browser bundle. Set usePKCE: true instead, which is what the config documents as the browser recommendation.',
      },
      {
        title: 'It will not appear in a picker without config',
        body: 'Because the constructor requires config, the shared adapter builder in this repository returns null for Bron when none is supplied, and the wallet is simply absent from the list. If it is missing from your picker, check your configuration before looking at the registry.',
      },
    ],
    troubleshooting: [
      {
        symptom: '"OAuth callback not implemented in adapter, handle in app"',
        cause: 'The adapter deliberately stops at the point where your application must take over the redirect.',
        fix: 'Implement the route at redirectUri. Read the code parameter, complete the token exchange, and hand the result back to your session layer.',
      },
      {
        symptom: '"Failed to open auth popup"',
        cause: 'The browser blocked the popup, usually because the call did not originate from a user gesture.',
        fix: 'Trigger connect directly from a click handler. Do not start it from an effect, a timer, or after an await that breaks the gesture chain.',
      },
      {
        symptom: '"No authorization code in callback"',
        cause: 'The redirect landed on your callback route without a code parameter, typically a redirect URI that does not match the one registered with the authorization server.',
        fix: 'Check that redirectUri matches the registered value exactly, including scheme, host, port and trailing path.',
      },
      {
        symptom: '"OAuth flow requires browser environment"',
        cause: 'connect ran with no window available.',
        fix: 'Call it from the client. This adapter cannot complete an interactive OAuth flow during server rendering.',
      },
      {
        symptom: '"Transaction signing denied"',
        cause: 'The signing request was refused upstream.',
        fix: 'Surface it as a rejection rather than a retry loop, and check that the access token still covers the scopes the request needs.',
      },
    ],
  },

  walletconnect: {
    summary:
      'WalletConnect reaches mobile Canton wallets over a relay: the user scans a QR code, and nothing is installed in the page. It is the one wallet option that is a separate install, because the WalletConnect packages have their own license. It also needs your own project id.',
    installPackage: '@partylayer/adapter-walletconnect',
    separateInstall: true,
    construct: `import { walletConnect } from '@partylayer/adapter-walletconnect';
import { PartyLayerKit, ConnectButton } from '@partylayer/react';

// Your own project id, free at https://dashboard.reown.com
// Next.js shown. In Vite, read import.meta.env.VITE_WALLETCONNECT_PROJECT_ID.
const projectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID ?? '';

export default function App() {
  return (
    <PartyLayerKit network="devnet" appName="My dApp" walletConnect={walletConnect({ projectId })}>
      <ConnectButton />
    </PartyLayerKit>
  );
}`,
    requiresConfig: true,
    connectionFlow:
      'The kit shows the pairing QR code in the picker, and an "Open in wallet" button on phones. The Canton network comes from PartyLayerKit, so the two cannot drift. Set chainId only when a wallet registers another chain id.',
    transportImplication:
      'One integration reaches any Canton wallet on the relay rather than one vendor. The wallet shows the user your app name, or the metadata you pass, so fill it in properly. Pass onUri only if you draw your own QR code.',
    notAvailable: [
      {
        what: 'signTransaction',
        why: 'The registry entry declares signTransaction: false. Through this adapter the sign and submit steps are one call, so there is no detached signature to return; use submitTransaction.',
      },
      {
        what: 'transaction status',
        why: 'The registry entry declares transactionStatus: false.',
      },
    ],
    gotchas: [
      {
        title: 'Sign and submit are a single step',
        body: 'Calling signTransaction rejects with a message pointing you at submitTransaction, because on this path the two are fused and there is no intermediate signed payload to hand back. Structure your flow around one approval, not two.',
      },
      {
        title: 'submitTransaction throws rather than returning "pending"',
        body: "This adapter previously returned the literal string pending as a transactionHash when it had no real value. It now throws, matching the Send adapter. Handle the rejection. This was our defect, not the relay's.",
      },
      {
        title: 'The project id is not optional',
        body: 'Without a usable project id, WalletConnect is not offered. A development build ends the picker with a "WalletConnect: setup needed" row; a production build leaves it out. Supply the id from your own environment.',
      },
    ],
    troubleshooting: [
      {
        symptom: 'WalletConnect is missing from the picker, or a "WalletConnect: setup needed" row appears',
        cause: 'The package is not installed, the options are not wrapped in walletConnect(), or the project id is empty, often because the environment variable did not reach the browser.',
        fix: 'Install @partylayer/adapter-walletconnect and pass walletConnect({ projectId }). In Next.js the variable needs a NEXT_PUBLIC_ prefix, in Vite a VITE_ prefix. A development build names the exact cause.',
      },
      {
        symptom: 'The picker stays on "Opening WalletConnect…" for about a minute, then says the wallet could not be reached',
        cause: 'WalletConnect does not know the project id. The browser console shows "Project not found".',
        fix: 'Copy the Project ID again from dashboard.reown.com.',
      },
      {
        symptom: 'signTransaction rejects pointing at submitTransaction',
        cause: 'There is no detached signing step on this path.',
        fix: 'Call submitTransaction and treat the single approval as both steps.',
      },
      {
        symptom: '"Failed to restore WalletConnect session"',
        cause: 'A stored session could not be re-established against the relay, for example after it expired.',
        fix: 'Fall back to a fresh pairing. Clear any UI that assumed a live session first.',
      },
    ],
  },
};
