# {{PROJECT_NAME}}

A Canton dApp using TypeScript, Vite and `@partylayer/sdk`. This template provides
its own connection UI with **Powered by PartyLayer** attribution. React apps can
use the ready-made kit and `ConnectButton` instead.

## Develop

The CLI installs dependencies unless `--no-install` was selected. If needed, run
`npm install`, then:

```bash
npm run dev
```

## How it works

`src/main.ts` creates the client, renders its wallet list and handles connection
from a user click. The SDK includes supported runtimes; no separate wallet package
installation is required.

```ts
import { createPartyLayer } from '@partylayer/sdk';

const client = createPartyLayer({
  network: 'devnet',
  app: { name: '{{PROJECT_NAME}}' },
});

const wallets = await client.listWallets();
// Connect the selected entry from a user click handler:
// await client.connect({ walletId: selectedWallet.walletId });

const active = await client.getActiveSession();
// A saved cache alone never establishes a live connection.
```

Dispose the application-owned client with `client.destroy()` when its owner is
removed. Use `client.disconnect()` for an explicit wallet disconnect.

## Wallet configuration

Change the `createPartyLayer` options in `src/main.ts`:

- `network: 'devnet'`, `'testnet'` or `'mainnet'` filters the catalog.
- Vala is on Devnet and Mainnet (`network: 'devnet'` or `network: 'mainnet'`).
- Select the dApp network in Send Connect.
- WalletConnect needs your project id in `VITE_WALLETCONNECT_PROJECT_ID` (see [Enable WalletConnect](#enable-walletconnect-1-minute)).
- Bron needs application-owned OAuth/API configuration through `bron`.
- `additionalAdapters` extends defaults; `adapters` replaces them.

Wallet accounts, login/approval and test funding remain prerequisites. A returned
message signature is not proof of a transfer, swap or authenticated backend login.

## Enable WalletConnect (1 minute)

WalletConnect lets users connect a mobile Canton wallet by scanning a QR code. It needs
your own free project id; PartyLayer does not ship a shared one.

1. Sign in at [dashboard.reown.com](https://dashboard.reown.com), create a project and copy its **Project ID**.
2. Copy `.env.example` to `.env.local` and set it:

   ```bash
   VITE_WALLETCONNECT_PROJECT_ID=<your project id>
   ```

3. Turn on WalletConnect support. It is a separate package, so apps that do not use it never
   download it. (Skip this step if you passed the id when scaffolding: it is already done.)

   ```bash
   npm install @partylayer/adapter-walletconnect
   ```

   ```ts
   // src/walletconnect.ts
   import { walletConnect as enableWalletConnect } from '@partylayer/adapter-walletconnect';

   const projectId = import.meta.env.VITE_WALLETCONNECT_PROJECT_ID;
   export const walletConnect = projectId ? enableWalletConnect({ projectId }) : undefined;
   ```

4. Restart the dev server. **WalletConnect** now appears in Connect Wallet.
5. Before you deploy, add your production domain to the project's allowed domains in the
   Reown dashboard, and set `VITE_WALLETCONNECT_PROJECT_ID` in your host's environment.

`.env.local` is git-ignored. You can also pass the id when scaffolding:
`npm create partylayer-app@latest -- --walletconnect-project-id <id>`. Until an id is set the
WalletConnect row stays hidden, and development builds log one console warning that explains
how to enable it. `src/walletconnect.ts` reads the variable.

## Build

```bash
npm run build
npm run preview
```

## Documentation

- [Framework-independent SDK](https://partylayer.xyz/docs/vanilla-js)
- [Wallet configuration](https://partylayer.xyz/docs/wallets)
- [Authentication](https://partylayer.xyz/docs/authentication)
- [Transaction lifecycle](https://partylayer.xyz/docs/transaction-lifecycle)
