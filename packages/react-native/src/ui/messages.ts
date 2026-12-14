/**
 * Chrome strings of the React Native connect UI.
 *
 * The keys are the same as `@partylayer/react`'s message keys, so an app that
 * already translates the web UI can pass the same strings. English is the
 * default; pass `messages` to `ConnectButton` or `ConnectModal` to translate.
 * `{name}` placeholders are replaced by value.
 */
export const defaultMessages = {
  connectWallet: 'Connect Wallet',
  connecting: 'Connecting...',
  close: 'Close',
  cancel: 'Cancel',
  tryAgain: 'Try again',
  loadingWallets: 'Loading wallets...',
  walletListFailed: "Couldn't load wallets",
  walletListFailedBody: 'Check your connection and try again.',
  noWallets: 'No wallets available',
  noWalletsBody: 'No wallet can connect to this app on this network right now.',
  // Neutral on purpose: how a wallet is reached is the adapter's business, so the
  // copy never claims an app switch that may not happen.
  connectingTo: 'Connecting to {wallet}',
  waitingForWallet: 'Waiting for the wallet to respond...',
  connectionFailed: 'Connection failed',
  requestCancelled: 'Request cancelled',
  connectTo: 'Connect {wallet}',
  beta: 'Beta',
  lastUsed: 'Last used',
  account: 'Account',
  accountA11y: 'Account {hint}, ID ending {tail}',
  accountA11yNetwork: 'Account {hint}, ID ending {tail}, {network}',
  copyPartyId: 'Copy party ID',
  partyIdCopied: 'Party ID copied',
  disconnect: 'Disconnect',
  networkDevnet: 'Devnet',
  networkTestnet: 'Testnet',
  networkMainnet: 'Mainnet',
  cancelled: 'Connection was cancelled.',
  connectionTimeout: 'Connection timed out. Please try again.',
  notDetected: 'Wallet not detected. Please ensure it is installed and set up.',
  originDenied: 'This app is not authorized to connect.',
  errWalletRefused: 'The wallet declined the request. Open the wallet and try again.',
  errSessionExpired: 'Your wallet session has ended. Connect again.',
  errUnreachable: 'The wallet could not be reached. Check your connection and try again.',
  errWalletUnavailable: 'This wallet is not available on this network.',
  errAppMisconfigured: 'This wallet is not set up in this app. Choose another wallet.',
  errGeneric: 'Something went wrong. Please try again.',
} as const;

export type ReactNativeMessages = { [K in keyof typeof defaultMessages]: string };
export type MessageKey = keyof ReactNativeMessages;

/** Resolve a message and fill its `{placeholders}`. */
export function format(messages: ReactNativeMessages, key: MessageKey, values?: Record<string, string>): string {
  return messages[key].replace(/\{(\w+)\}/g, (match, name: string) => values?.[name] ?? match);
}

const ERROR_KEYS: Record<string, MessageKey> = {
  USER_REJECTED: 'cancelled',
  TIMEOUT: 'connectionTimeout',
  WALLET_NOT_INSTALLED: 'notDetected',
  ORIGIN_NOT_ALLOWED: 'originDenied',
  WALLET_REFUSED: 'errWalletRefused',
  SESSION_EXPIRED: 'errSessionExpired',
  TRANSPORT_ERROR: 'errUnreachable',
  WALLET_NOT_FOUND: 'errWalletUnavailable',
  ADAPTER_NOT_REGISTERED: 'errAppMisconfigured',
  CAPABILITY_NOT_SUPPORTED: 'errAppMisconfigured',
};

/**
 * The user-facing copy for a connect error, by code. The SDK's own message is
 * English and sometimes meant for a developer, so it is never shown as the copy.
 */
export function errorMessage(messages: ReactNativeMessages, error: unknown): string {
  const code = error && typeof error === 'object' && 'code' in error ? String((error as { code: unknown }).code) : '';
  return format(messages, ERROR_KEYS[code] ?? 'errGeneric');
}

/** A readable network name: Devnet / Testnet / Mainnet, else the id as given. */
export function networkName(messages: ReactNativeMessages, network: string): string {
  const id = network.replace(/^canton:(?:da-)?/, '').toLowerCase();
  return id === 'devnet' ? messages.networkDevnet : id === 'testnet' ? messages.networkTestnet
    : id === 'mainnet' ? messages.networkMainnet : network;
}
