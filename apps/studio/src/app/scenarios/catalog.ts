// What Studio says about each scenario: the text pages render on the server,
// the metadata, the docs links and which wallet methods the panel controls.
// The runnable code lives in ./definitions.ts.

export const SITE_URL = 'https://studio.partylayer.xyz';
export const MAIN_SITE = 'https://partylayer.xyz';
export const DOCS_URL = `${MAIN_SITE}/docs`;
export const KIT_PLAYGROUND_URL = `${MAIN_SITE}/kit-demo`;
export const GITHUB_URL = 'https://github.com/PartyLayer/PartyLayer';

/** Wallet methods the Studio panel can steer. */
export type DriverMethod = 'connect' | 'signMessage' | 'submitTransaction';

export type ScenarioGroup = 'Wallet basics' | 'Session' | 'Integrations';

export interface DocLink {
  label: string;
  /** Path on partylayer.xyz, checked by gate:studio-scenarios against the MDX docs. */
  path: string;
}

export interface ScenarioInfo {
  slug: string;
  title: string;
  /** Short label for the navigation. */
  nav: string;
  group: ScenarioGroup;
  /** One sentence, also the meta description (under 160 characters). */
  summary: string;
  /** What the scenario shows, in a paragraph. */
  intro: string;
  /** What to try, in order. */
  steps: string[];
  /** The APIs the visible code uses. */
  apis: string[];
  docs: DocLink[];
  /** Methods the wallet panel shows answers for. Empty: no panel. */
  driver: DriverMethod[];
}

const MOCK_DOC: DocLink = { label: 'The mock wallet (@partylayer/testing)', path: '/docs/testing#announce' };

export const SCENARIOS: ScenarioInfo[] = [
  {
    slug: 'connect',
    title: 'Connect a wallet',
    nav: 'Connect a wallet',
    group: 'Wallet basics',
    summary:
      'Connect a Canton wallet with PartyLayerKit and ConnectButton, then read the party, network and status with useAccount.',
    intro:
      'The setup the quick start teaches: one PartyLayerKit at the app boundary and a ConnectButton. The picker lists the wallets from the public PartyLayer registry and the Studio mock wallet, which announces itself over CIP-0103 discovery the way a browser extension does. useAccount reads the session and useAccountEffect logs each transition.',
    steps: [
      'Press Connect Wallet and choose Mock Wallet.',
      'Set Connect to Reject in the wallet panel and connect again: the picker shows the USER_REJECTED state.',
      'Add a response delay to see the connecting state, then disconnect from the account menu.',
    ],
    apis: ['PartyLayerKit', 'ConnectButton', 'useAccount', 'useAccountEffect'],
    docs: [
      { label: 'Quick start', path: '/docs/quick-start' },
      { label: 'ConnectButton', path: '/docs/connect-button' },
      { label: 'useAccount', path: '/docs/hooks#use-account' },
      MOCK_DOC,
    ],
    driver: ['connect'],
  },
  {
    slug: 'sign-message',
    title: 'Sign a message',
    nav: 'Sign a message',
    group: 'Wallet basics',
    summary:
      'Ask a connected Canton wallet to sign a message with useSignMessage and read the signature or the PartyLayer error code.',
    intro:
      'useSignMessage sends the message to the connected wallet and resolves to a SignedMessage with the signature, the signing party and the message. When the wallet refuses or fails it resolves to null and the hook exposes a PartyLayer error with a stable code.',
    steps: [
      'Connect Mock Wallet, then press Sign message.',
      'Set Sign message to Reject in the wallet panel and sign again: the error reads USER_REJECTED.',
      'Set it to Transport error: the same call reports TRANSPORT_ERROR.',
    ],
    apis: ['useSignMessage', 'useAccount', 'SignedMessage'],
    docs: [
      { label: 'useSignMessage', path: '/docs/hooks#use-sign-message' },
      { label: 'How hooks report errors', path: '/docs/error-handling#react-errors' },
      { label: 'Error codes', path: '/docs/error-handling#error-codes' },
      MOCK_DOC,
    ],
    driver: ['signMessage'],
  },
  {
    slug: 'submit-transaction',
    title: 'Submit a transaction',
    nav: 'Submit a transaction',
    group: 'Wallet basics',
    summary:
      'Submit a Daml command with useSubmitTransaction, follow tx:status events and tell a rejected transaction from an unknown outcome.',
    intro:
      'One wallet approval signs and executes the command. The client reports each status the wallet sends as a tx:status event, and the receipt carries the update id. On failure, outcome tells the app what happened: rejected or failed did not commit, unknown may still commit and blocks the next submission until the app acknowledges it.',
    steps: [
      'Connect Mock Wallet and submit: the statuses arrive and the receipt shows an update id.',
      'Set Submit to Ledger rejected: TRANSACTION_REJECTED, outcome rejected, safe to send again.',
      'Set it to Outcome unknown: SUBMISSION_OUTCOME_UNKNOWN blocks the next submission until you acknowledge it.',
    ],
    apis: ['useSubmitTransaction', 'usePartyLayer', "client.on('tx:status')"],
    docs: [
      { label: 'useSubmitTransaction', path: '/docs/hooks#use-submit-transaction' },
      { label: 'Transaction lifecycle', path: '/docs/transaction-lifecycle' },
      { label: 'Which errors mean it did not commit', path: '/docs/error-handling#did-not-commit' },
      MOCK_DOC,
    ],
    driver: ['submitTransaction'],
  },
  {
    slug: 'session-reconnect',
    title: 'Session resilience: reconnect',
    nav: 'Reconnect a session',
    group: 'Session',
    summary:
      'Restore a live Canton wallet session the way a page reload does with useSession().restore(): reconnecting, then connected again.',
    intro:
      'PartyLayerKit owns a session store, and useSession exposes it. restore() is the call the store makes when the page loads: the status goes to reconnecting, the wallet confirms the session is still live, and the app is connected again without a new prompt.',
    steps: [
      'Connect Mock Wallet.',
      'Press Simulate a reload and watch the status log: connected, reconnecting, connected.',
    ],
    apis: ['useSession', 'session.restore()'],
    docs: [
      { label: 'useSession', path: '/docs/hooks#use-session' },
      { label: 'Testing session lifecycles', path: '/docs/testing#session-harness' },
      MOCK_DOC,
    ],
    driver: ['connect'],
  },
  {
    slug: 'session-disconnect',
    title: 'Session resilience: disconnect',
    nav: 'Disconnect is final',
    group: 'Session',
    summary:
      'An explicit disconnect ends a Canton wallet session for good: restore() after useSession().disconnect() stays disconnected.',
    intro:
      'The other side of resilience. When the user disconnects, the store forgets the session, and a later restore() finds nothing to bring back. The app stays disconnected until the user connects again, so a disconnect is never undone behind the user’s back.',
    steps: [
      'Connect Mock Wallet, then press disconnect().',
      'Press Then try restore(): the status log ends in disconnected.',
    ],
    apis: ['useSession', 'session.disconnect()', 'session.restore()'],
    docs: [
      { label: 'useSession', path: '/docs/hooks#use-session' },
      { label: 'useDisconnect', path: '/docs/hooks#use-disconnect' },
      MOCK_DOC,
    ],
    driver: ['connect'],
  },
  {
    slug: 'react-query',
    title: 'TanStack Query and DevTools',
    nav: 'TanStack Query',
    group: 'Integrations',
    summary:
      'Use the @partylayer/react/query hooks as real TanStack queries and mutations, and inspect them in React Query DevTools.',
    intro:
      'The hooks in @partylayer/react/query are TanStack Query hooks in the app’s own QueryClient: the wallet list is a query, connect and signMessage are mutations, all under the partyLayerKeys scope. Open the DevTools panel in the preview to watch them change.',
    steps: [
      'Press connect.mutate(), then sign.mutate().',
      'Open the DevTools button in the preview corner and find the partylayer keys.',
      'Set Sign message to Reject and sign again: the mutation goes to error with USER_REJECTED.',
    ],
    apis: ['useWallets', 'useConnect', 'useSignMessage', 'partyLayerKeys', 'QueryClientProvider'],
    docs: [
      { label: 'Data hooks', path: '/docs/hooks#query-hooks' },
      { label: 'Testing TanStack Query code', path: '/docs/testing#query' },
      MOCK_DOC,
    ],
    driver: ['connect', 'signMessage'],
  },
  {
    slug: 'frameworks',
    title: 'React, Vue and vanilla TypeScript',
    nav: 'React, Vue, vanilla',
    group: 'Integrations',
    summary:
      'The same Canton wallet connection in React with PartyLayerKit, in Vue with @partylayer/vue and in plain TypeScript with the SDK client.',
    intro:
      'One wallet, three setups, each the way its docs page writes it. React mounts PartyLayerKit and reads hooks. Vue provides the session store from createPartyLayerSession and renders its own wallet list. Vanilla TypeScript calls the SDK client directly and listens to its events.',
    steps: [
      'Switch between React, Vue and Vanilla above the editor.',
      'Connect Mock Wallet in each and compare the code.',
      'Set Connect to Reject: React and vanilla report USER_REJECTED; the Vue session store, which reads the CIP-0103 provider, reports the wallet’s 4001.',
    ],
    apis: ['PartyLayerKit', 'createPartyLayerSession', 'useSession (Vue)', 'createPartyLayer', 'client.on()'],
    docs: [
      { label: 'Vue setup', path: '/docs/vue#setup' },
      { label: 'Vanilla JS client', path: '/docs/vanilla-js#create-client' },
      { label: 'React quick start', path: '/docs/quick-start' },
      MOCK_DOC,
    ],
    driver: ['connect'],
  },
];

export const GROUPS: ScenarioGroup[] = ['Wallet basics', 'Session', 'Integrations'];

export function scenarioBySlug(slug: string): ScenarioInfo | undefined {
  return SCENARIOS.find((scenario) => scenario.slug === slug);
}

export function scenarioUrl(slug: string): string {
  return `${SITE_URL}/s/${slug}`;
}

export function docsUrl(path: string): string {
  return `${MAIN_SITE}${path}`;
}

/** The answers the wallet panel offers per method, as @partylayer/testing scenario names. */
export interface DriverOption {
  value: '' | 'userRejected' | 'genericError' | 'ledgerRejected' | 'insufficientTraffic' | 'outcomeUnknown';
  label: string;
  /** The PartyLayer error code the app receives. */
  code: string | null;
}

export const DRIVER_OPTIONS: Record<DriverMethod, DriverOption[]> = {
  connect: [
    { value: '', label: 'Approve', code: null },
    { value: 'userRejected', label: 'Reject', code: 'USER_REJECTED' },
    { value: 'genericError', label: 'Transport error', code: 'TRANSPORT_ERROR' },
  ],
  signMessage: [
    { value: '', label: 'Approve', code: null },
    { value: 'userRejected', label: 'Reject', code: 'USER_REJECTED' },
    { value: 'genericError', label: 'Transport error', code: 'TRANSPORT_ERROR' },
  ],
  submitTransaction: [
    { value: '', label: 'Approve', code: null },
    { value: 'userRejected', label: 'Reject', code: 'USER_REJECTED' },
    { value: 'ledgerRejected', label: 'Ledger rejected', code: 'TRANSACTION_REJECTED' },
    { value: 'insufficientTraffic', label: 'No traffic', code: 'INSUFFICIENT_TRAFFIC' },
    { value: 'outcomeUnknown', label: 'Outcome unknown', code: 'SUBMISSION_OUTCOME_UNKNOWN' },
  ],
};

export const DRIVER_METHOD_LABEL: Record<DriverMethod, string> = {
  connect: 'Connect',
  signMessage: 'Sign message',
  submitTransaction: 'Submit',
};

export const DRIVER_DELAYS = [
  { value: 0, label: 'Instant' },
  { value: 1500, label: '1.5 s' },
  { value: 4000, label: '4 s' },
];
