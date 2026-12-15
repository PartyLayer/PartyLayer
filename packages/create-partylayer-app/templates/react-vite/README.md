# {{PROJECT_NAME}}

A [PartyLayer](https://partylayer.xyz) dApp: React + Vite, with Canton wallet integration.

## Develop

The CLI installs dependencies unless `--no-install` was selected. If installation
was skipped, run `npm install` first. Pass `showAttribution` to `PartyLayerKit` to show
**Powered by PartyLayer** in the connection modal (off by default).

```bash
npm run dev
```

Open the app and click **Connect Wallet**. The modal lists supported wallets for the configured network and channel.

## How it's wired

```tsx
import { PartyLayerKit, ConnectButton } from '@partylayer/react';

<PartyLayerKit network="devnet" appName="{{PROJECT_NAME}}">
  <ConnectButton />
</PartyLayerKit>
```

`<PartyLayerKit>` creates the client, loads the supported default wallet catalog, and provides session context. `<ConnectButton>` handles the full connect flow. Read the connected session with `useAccount()`.

Switch networks by changing `network` to `"testnet"` or `"mainnet"` in `src/App.tsx`.

A wallet session is not backend authentication. Use the [authentication guide](https://partylayer.xyz/docs/authentication) for sign-in and independently verify ledger outcomes for transfers/swaps. Select the dApp network in Send Connect.

## Enable WalletConnect (1 minute)

WalletConnect lets users connect a mobile Canton wallet by scanning a QR code. It needs
your own free project id; PartyLayer does not ship a shared one.

1. Sign in at [dashboard.reown.com](https://dashboard.reown.com), create a project and copy its **Project ID**.
2. Copy `.env.example` to `.env.local` and set it:

   ```bash
   VITE_WALLETCONNECT_PROJECT_ID=<your project id>
   ```

3. Restart the dev server. **WalletConnect** now appears in Connect Wallet.
4. Before you deploy, add your production domain to the project's allowed domains in the
   Reown dashboard, and set `VITE_WALLETCONNECT_PROJECT_ID` in your host's environment.

`.env.local` is git-ignored. You can also pass the id when scaffolding:
`npm create partylayer-app@latest -- --walletconnect-project-id <id>`. Until an id is set the
WalletConnect row stays hidden, and development builds log one console warning that explains
how to enable it. `src/App.tsx` reads the variable.

## Build

```bash
npm run build && npm run preview
```

## Docs

- [PartyLayer docs](https://partylayer.xyz/docs)
- [@partylayer/react](https://www.npmjs.com/package/@partylayer/react)

Wallet SDKs are included. Vala requires Devnet with `channel="beta"`. WalletConnect needs your project id (see [Enable WalletConnect](#enable-walletconnect-1-minute)); Bron requires OAuth/API configuration through `bron`. No separate wallet SDK installation or registration is needed.
