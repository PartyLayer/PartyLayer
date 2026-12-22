<div align="center">

# PartyLayer

**The Canton wallet connection kit**

One installation. Supported wallet runtimes included. A ready-made Connect Wallet experience.

[![npm](https://img.shields.io/npm/v/@partylayer/react.svg?style=flat-square)](https://www.npmjs.com/package/@partylayer/react)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](./LICENSE)

[Documentation](https://partylayer.xyz/docs) · [Quick start](https://partylayer.xyz/docs/quick-start) · [Wallets](https://partylayer.xyz/wallets) · [Live demo](https://partylayer.xyz/kit-demo) · [Integration help](https://partylayer.xyz/docs/integration-support) · [Contributing](./CONTRIBUTING.md)

</div>

## What is PartyLayer?

PartyLayer connects Canton dApps to supported wallets through a shared TypeScript API and CIP-0103 integrations. React applications get wallet selection, connection states, an account menu, themes and optional **Powered by PartyLayer** attribution (`showAttribution`). Applications can also use the framework-independent SDK or Vue bindings.

Reviewed wallet runtimes are dependencies of the kit. Popup and hosted runtimes load when the wallet list is first read (the kit reads it at mount) so a wallet window opens inside the user's click; heavier wallet UI loads only when used. Developers do not install or register a PartyLayer package for each wallet. Network support, the registry channel, application credentials and each wallet's actual capabilities determine what is available.

> **Version scope:** This guide covers React **3.1.0+** / SDK **0.20.0+**. See [release validation](./docs/releasing.md#default-wallet-release-validation) for automated checks, outstanding manual/live acceptance and release status.

## Quick start

### 1. Install

One command per stack. Wallet runtimes come with it; there is no per-wallet package to install.

| Stack | Command |
| --- | --- |
| New app (any template) | `npm create partylayer-app@latest my-dapp` |
| React, Vite, Next.js | `npm install @partylayer/react @tanstack/react-query` |
| Vue, Nuxt | `npm install @partylayer/vue @partylayer/session @tanstack/vue-query` |
| React Native, Expo | `npm install @partylayer/react-native` (add `react-native-svg` for the `./ui` entrypoint) |
| Any other framework | `npm install @partylayer/sdk` |

In an existing React application:

```bash
npm install @partylayer/react @tanstack/react-query
```

The SDK and supported wallet runtimes come with this command. React 18+ is required. TanStack Query is a required peer; its provider is needed only when using the optional `/query` data hooks.

### 2. Mount the kit and button

```tsx
// App.tsx — in Next.js, put this inside a 'use client' component.
import { PartyLayerKit, ConnectButton } from '@partylayer/react';

export default function App() {
  return (
    <PartyLayerKit network="devnet" appName="My dApp">
      <ConnectButton />
    </PartyLayerKit>
  );
}
```

No stylesheet import or wallet-specific imports are required. The kit owns the client lifecycle and supplies theme, session and discovery context. `ConnectButton` opens the wallet picker and displays the account menu after connection. Read the connected party and network with `useAccount()`.

Follow the [complete quick start](https://partylayer.xyz/docs/quick-start) for Next.js App Router, Vite, configuration and troubleshooting.

### Starting a new app?

```bash
npm create partylayer-app@latest my-dapp -- --template react-vite --pm npm
```

The CLI creates the project and installs its dependencies. Then run `cd my-dapp` and `npm run dev`. Also available: `next-ssr`, `vue-nuxt-pinia`, `vanilla`, `react-tokenization` and `react-dvp`. See [the CLI guide](./packages/create-partylayer-app/README.md) for each template's scope.

## Coming from RainbowKit?

Read the [Canton React wallet connection guide](https://partylayer.xyz/docs/rainbowkit-for-canton) for installation, familiar UI patterns and Canton-specific requirements. PartyLayer is independent from RainbowKit; the comparison concerns developer experience, not EVM compatibility or complete feature parity.

## Wallet configuration

| Requirement | Configuration |
| --- | --- |
| Supported wallets on your network | Set `network="devnet"`, `"testnet"` or `"mainnet"` |
| Beta wallets | Included; the picker marks them with a Beta badge |
| Send | Select the same Canton network in your dApp and Send Connect |
| WalletConnect | Pass a stable `walletConnect={{ projectId }}` with your own id from [dashboard.reown.com](https://dashboard.reown.com) ([setup](https://partylayer.xyz/docs/quick-start#enable-walletconnect)) |
| Bron | Pass application-owned OAuth/API configuration through `bron` |
| Extend the catalog | Use `additionalAdapters` |
| Replace the catalog | Use `adapters` explicitly |

Wallet installation, hosted-wallet login, approval and test funding remain user/vendor prerequisites. Including a runtime does not create a wallet account or enable an operation the wallet does not implement.

## Supported wallets

This generated table describes the stable catalog's effective PartyLayer capabilities, not completed live acceptance. Check the selected wallet and `session.capabilitiesSnapshot` at runtime. The [integration matrix](./docs/wallet-cip0103-matrix.md) explains provider paths and limits.

<!-- WALLETS:START (generated by scripts/gen-readme.mjs, do not edit) -->
| Wallet | Networks | Capabilities | Opt-in | Additional setup |
|--------|----------|--------------|--------|---------|
| Console Wallet | devnet, testnet, mainnet | signMessage, submitTransaction, ledgerApi, restore, events | No | Included |
| 5N Loop | devnet, mainnet, testnet (additional) | signMessage, submitTransaction, ledgerApi, restore, events | No | Included |
| Cantor8 | devnet, mainnet | signMessage, submitTransaction, restore, events | No | Included |
| Bron | devnet, testnet, mainnet | signMessage, signTransaction, ledgerApi, restore | Yes | Your OAuth/API configuration |
| Nightly | mainnet | signMessage, submitTransaction, ledgerApi, restore, events | No | Included |
| Cauri Wallet | devnet, mainnet | signMessage, submitTransaction, ledgerApi, restore, events | No | Included |
| OneSwap V2 Wallet | devnet, mainnet | signMessage, submitTransaction, restore | No | Included |
| Send | mainnet, testnet, devnet | signMessage, submitTransaction, ledgerApi, restore, events | No | Included |
| Walley | mainnet, testnet, devnet | signMessage, submitTransaction, ledgerApi, restore | No | Included |
| WalletConnect | devnet, testnet, mainnet | signMessage, submitTransaction, ledgerApi, restore, events | Yes | Your project ID |
| Vala Wallet | devnet, mainnet | signMessage, submitTransaction, ledgerApi, restore | No | Included |
| Ekiden Wallet | testnet, mainnet | signMessage, submitTransaction, restore, events | No | Included |
| Supanova Wallet | devnet, mainnet | signMessage, submitTransaction, ledgerApi, restore | No | Included |
| Grofty Wallet | mainnet | signMessage, submitTransaction, restore, events | No | Included |
| Fordefi | mainnet | signMessage, submitTransaction, ledgerApi, restore, events | No | Included |
<!-- WALLETS:END -->

A network marked *(additional)* comes from the registry entry's `additionalNetworks`: the SDK offers it only when the wallet's integration has a host for it (5N Loop on Testnet), and registry clients that read only `supportedNetworks` do not list it.

**Beta wallets:** Vala (Devnet, Mainnet), Ekiden (Testnet, Mainnet), Supanova (Devnet, Mainnet), Grofty (Mainnet) and Fordefi (Mainnet) are in the stable catalog with a **Beta** badge in the picker. They are still in preview. The [wallet directory](https://partylayer.xyz/wallets) and [release evidence](./docs/releasing.md#default-wallet-release-validation) cover the beta entries and remaining wallet tests. Wallet marks belong to their respective owners; see [notices](./registry/wallets/NOTICE.md).

## Usage examples

### Framework-independent TypeScript

```bash
npm install @partylayer/sdk
```

```ts
import { createPartyLayer } from '@partylayer/sdk';

const client = createPartyLayer({
  network: 'devnet',
  app: { name: 'My dApp' },
});

const wallets = await client.listWallets();
for (const wallet of wallets) {
  console.log(wallet.walletId, wallet.name, wallet.capabilities);
}
// Render your picker using these wallet IDs. In a user click handler:
// await client.connect({ walletId: selectedWallet.walletId });

const session = await client.getActiveSession();
console.log(session?.partyId);

// When this application-owned client is no longer needed:
client.destroy();
```

Popup-based connections must start from a user gesture. For React, use the default `ConnectButton` and let `PartyLayerKit` manage the client. See [Vanilla JS](https://partylayer.xyz/docs/vanilla-js) for a custom integration.

### Themes, language and attribution

```tsx
<PartyLayerKit network="devnet" appName="My dApp" theme="auto" locale="en">
  <ConnectButton />
</PartyLayerKit>
```

English is the default; Turkish is also supported. Set `direction="rtl"` explicitly for right-to-left layouts. **Powered by PartyLayer** is off by default; pass `showAttribution` to show it in the connection modal footer. Custom UI remains available. See [theming](https://partylayer.xyz/docs/theming) and [ConnectButton](https://partylayer.xyz/docs/connect-button).

## Authentication and transactions

Wallet connection establishes a wallet session. Application sign-in requires a backend-issued challenge and independent signature/key verification; use the [authentication guide](./docs/authentication.md).

Message signing does not prove a transfer or swap works. Your app or protocol constructs valid Canton commands, supplies authorized data and verifies the final ledger result. PartyLayer exposes supported wallet actions and a one-submission transaction flow with read-only reconciliation. An unknown outcome is not automatically retried.

- [Transaction lifecycle](./docs/transaction-lifecycle.md)
- [Typed token transfers](./docs/typed-transfer.md) and [wallet support](./docs/typed-transfer-support.md)
- [Authorized holdings and balances](./docs/wallet-balances.md)
- [Production checklist](./docs/production-checklist.md)

## CIP-0103 (Canton dApp Standard) compliance

Browser-native connections use official Canton discovery as their connection owner. `client.asProvider()` exposes the connected native provider through a stable facade, including accounts, events and raw Ledger API results. Existing compatibility integrations have narrower contracts; capabilities must be checked before use.

Use the [AI integration guide](./docs/ai-integration.md) with your coding assistant.

Upgrading an existing app? Start with the [current migration guide](./docs/migration.md). Native cached sessions may require one explicit reconnect. Native `asProvider()` Ledger API results are raw JSON; migrate callers that parsed `result.response`. See [protocol ownership and migration](./docs/protocol-ownership.md) and the [CIP-0103 guide](https://partylayer.xyz/docs/cip-0103).

## API reference

| Start here | Purpose |
| --- | --- |
| [React kit](https://partylayer.xyz/docs/partylayer-kit) | Network, catalog, UI and session configuration |
| [React hooks](https://partylayer.xyz/docs/hooks) | Reactive account, connection and operation APIs |
| [SDK API](./docs/api.md) | Framework-independent client and types |
| [Wallet integrations](./docs/wallet-cip0103-matrix.md) | Per-wallet paths, versions and capability limits |
| [Documentation index](./docs/README.md) | All repository guides |
| [AI coding reference](https://partylayer.xyz/llms-full.txt) | Plain-text React setup, SDK usage and wallet network requirements |

## Try it live

- [Kit demo](https://partylayer.xyz/kit-demo): wallet picker, themes and connection tools.
- [PartyLayer Studio](https://studio.partylayer.xyz): editable examples using a mock wallet.
- [Pattern cookbook](https://partylayer.xyz/docs/cookbook): integration recipes.
- [Tokenization](https://tokenization.partylayer.xyz) and [DvP](https://dvp.partylayer.xyz): Devnet demos using participant-local demo parties. These do not establish connected-wallet signing; Devnet resets may require re-onboarding.

## Development

Use the repository's pinned pnpm version and Node.js 18+; individual generated frameworks may require a newer Node release.

```bash
pnpm install
pnpm build
pnpm test
pnpm typecheck
pnpm lint
```

Run the site with `pnpm --filter partylayer-demo dev`. Run `pnpm gate` for the full release regression pipeline. See [contributing](./CONTRIBUTING.md) and [release process](./docs/releasing.md).

## Roadmap

The [platform roadmap](./docs/platform-roadmap.md) records the Canton connection-kit target and evidence required for completion. Automated tests, manual accessibility checks, wallet approvals and ledger settlement are tracked separately. SDK maintenance uses reviewed dependency-update PRs rather than automatically deploying every upstream release.

## Support and license

[Report a bug](https://github.com/PartyLayer/PartyLayer/issues) with package versions, browser, wallet, network and reproduction steps. Never include secrets in a report.

PartyLayer is [MIT licensed](./LICENSE).
