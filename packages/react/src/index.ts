/**
 * @partylayer/react
 * React hooks and components for PartyLayer
 */

export * from './context';
export * from './hooks';
export * from './modal';

// PartyLayerKit: zero-config wrapper
export { PartyLayerKit, useWalletIcons, resolveWalletIcon } from './kit';
export type { PartyLayerKitProps, WalletIconMap } from './kit';
export { PartyLayerAuthenticationProvider, useAuthentication } from './authentication';
export type { PartyLayerAuthenticationProviderProps, PartyLayerAuthenticationAdapter, UseAuthenticationReturn } from './authentication';
export type { AuthenticationIdentity, AuthenticationChallenge } from '@partylayer/core';

// ConnectButton: RainbowKit-style connection button
export { ConnectButton, truncatePartyId, PartyAvatar } from './connect-button';
export type { ConnectButtonProps, PartyAvatarProps } from './connect-button';
export type { ConnectLayout, WalletConnectSetupStatus, WalletConnectSetupIssue } from './connect-layout';
// Canton party id display form (hint::abcd…wxyz), shared with React Native via core.
export { formatPartyId } from '@partylayer/core';
export type { FormattedPartyId, FormatPartyIdOptions } from '@partylayer/core';

// CostPreview: presentational traffic-cost panel (dApp passes cost data as props)
export { CostPreview } from './cost-preview';
export type { CostPreviewProps } from './cost-preview';

// Cost constructor + types re-exported from core: a react-only consumer building
// CostPreview props should not need to install @partylayer/core just to construct
// a TrafficCost / CostEstimation.
export { toTrafficCost } from '@partylayer/core';
export type { CostEstimation, TrafficCost } from '@partylayer/core';

// TransactionToast: presentational transaction-status toast (dApp passes mutation state as props)
export { TransactionToast } from './transaction-toast';
export type { TransactionToastProps, TransactionToastStatus } from './transaction-toast';
export { useTransactionFlow, UnresolvedTransactionError } from './use-transaction-flow';
export type { UseTransactionFlowParameters, UseTransactionFlowReturn, TransactionFlowRecord, TransactionFlowStatus, TransactionConfirmation, TransactionFlowMetadata } from './use-transaction-flow';
export { RecentTransactions, useRecentTransactions, useClearRecentTransactions } from './transaction-history';
export type { ClearRecentTransactionsOptions } from './transaction-history';
export type { TransactionJournal, TransactionJournalOptions } from './transaction-journal';
export { TokenBalances } from './token-balances';
export type { TokenBalancesProps, AccountHoldings } from './token-balances';

// SynchronizerSwitcher: presentational synchronizer picker (dApp handles onSwitch)
export { SynchronizerSwitcher } from './synchronizer-switcher';
export type { SynchronizerSwitcherProps, SynchronizerOption } from './synchronizer-switcher';

// Theme system
export { ThemeProvider, useTheme, lightTheme, darkTheme, createTheme, accentPresets } from './theme';
export type { PartyLayerTheme, PartyLayerShadows, ThemeOverrides, ThemeInput, DynamicTheme, CallableTheme } from './theme';

// Professional theme families (additive; original palettes, WCAG AA verified).
// Each family ships a light and a dark callable theme, plus the `themes` catalog
// (e.g. `themes.midnight.dark`) for discoverability.
export {
  midnightLightTheme,
  midnightDarkTheme,
  slateLightTheme,
  slateDarkTheme,
  tealLightTheme,
  tealDarkTheme,
  goldLightTheme,
  goldDarkTheme,
  warmLightTheme,
  warmDarkTheme,
  themes,
} from './theme';

// Native CIP-0103 adapter (for advanced usage)
export { NativeCIP0103Adapter, createNativeAdapter, createSyntheticWalletInfo } from './native-cip0103-adapter';

// Session hooks: backed by @partylayer/session. `useSession` is now the
// reactive session-store hook (UseSessionReturn); the legacy SDK-layer getter is
// preserved VERBATIM as `useClientSession` (via `export * from './hooks'`).
// Migrate `useSession()` (old) → `useClientSession()`. BREAKING note in changeset.
export { useAccount, useAccountEffect, useSession } from './session-hooks';
export type {
  UseAccountReturn,
  UseAccountEffectParameters,
  UseSessionReturn,
  SessionChain,
  NetworkMismatchInfo,
} from './session-hooks';
// Party-focused reactive state (the party's view of useAccount; reactive store
// state via useSyncExternalStore, NOT a TanStack query, so it lives here).
export { usePartyState } from './use-party-state';
export type { UsePartyStateReturn } from './use-party-state';
// Browser localStorage adapter for the session store (SSR-safe).
export { createLocalStorage } from './session-storage';

// Cookie-backed adapter for the session store: the SSR-friendly option, readable
// on both the server (injected adapter) and client (document.cookie). See
// cookie-storage-react.ts for the cross-boundary hydration pattern.
export { createCookieStorage, documentCookieAdapter } from './cookie-storage-react';
export type {
  CookieAdapter,
  CookieStorageOptions,
  CookieSetOptions,
} from './cookie-storage-react';

// Backward compatibility aliases
export { PartyLayerProvider as CantonConnectProvider } from './context';
export { usePartyLayer as useCantonConnect } from './hooks';

// Re-export registry status type
export type { RegistryStatus } from '@partylayer/registry-client';

// SDK types the hooks return or accept, so an app needs no direct SDK import.
export type { Session, WalletInfo, WalletId, PartyId, ConnectOptions } from '@partylayer/sdk';

// UI localization for PartyLayerKit and advanced provider compositions.
export { PartyLayerLocaleProvider, useLocale as usePartyLayerLocale } from './localization';
export type { PartyLayerLocale, PartyLayerDirection, PartyLayerLocaleProviderProps } from './localization';

export { LanguageSelector } from './language-selector';
export type { LanguageSelectorProps } from './language-selector';
export { partyLayerLocales } from './locales/catalog';
