# {{PROJECT_NAME}}

A [PartyLayer](https://partylayer.xyz) dApp: Nuxt 3 + Vue 3 + Pinia, with a custom connection UI, default PartyLayer attribution and explicit SSR UI session hints.

## Develop

```bash
npm run dev
```

## How it's wired

- **Server** ([lib/session.ts](lib/session.ts)) reads the session cookie via Nuxt's SSR-aware `useCookie()`, wrapped as a `CookieAdapter` and fed to `@partylayer/session`'s `createCookieStorage` → the connected party renders in the **initial HTML** (no flash). `app.vue` gates on `getServerSession()`.
- **Client** ([plugins/partylayer.client.ts](plugins/partylayer.client.ts)) creates the PartyLayer client and provides the session store (`createPartyLayerSession`), using `createCookieStorage()` (the same cookie, `document.cookie`).
- **Pinia** ([stores/session.ts](stores/session.ts)) surfaces the PartyLayer session (`isConnected` / `party` / `status` / `lastError` + `connect`/`disconnect`) as a store. Components read the store. This is the idiomatic "PartyLayer + Pinia" pattern.
- **Wallet picker** ([app.vue](app.vue)): "Connect Wallet" lists the wallets from `$partylayer.listWallets()` and connects the one the user picks with `connect({ walletId })`. `connect()` never throws: a failure (not installed, rejected, timed out) is shown from `lastError`.
- Nuxt's cookie API is used only in your app (`lib/session.ts`), never in `@partylayer/session`. The library stays framework-agnostic (the same `CookieAdapter` the Next template feeds with `cookies()`).

## Enable WalletConnect (1 minute)

WalletConnect lets users connect a mobile Canton wallet by scanning a QR code. It needs
your own free project id; PartyLayer does not ship a shared one.

1. Sign in at [dashboard.reown.com](https://dashboard.reown.com), create a project and copy its **Project ID**.
2. Copy `.env.example` to `.env` and set it:

   ```bash
   NUXT_PUBLIC_WALLETCONNECT_PROJECT_ID=<your project id>
   ```

3. Turn on WalletConnect support. It is a separate package, so apps that do not use it never
   download it. (Skip this step if you passed the id when scaffolding: it is already done.)

   ```bash
   npm install @partylayer/adapter-walletconnect
   ```

   ```ts
   // lib/walletconnect.ts
   import { walletConnect } from '@partylayer/adapter-walletconnect';

   export function walletConnectOption(projectId: string) {
     return projectId ? walletConnect({ projectId }) : undefined;
   }
   ```

4. Restart the dev server. **WalletConnect** now appears in Connect Wallet.
5. Before you deploy, add your production domain to the project's allowed domains in the
   Reown dashboard, and set `NUXT_PUBLIC_WALLETCONNECT_PROJECT_ID` in your host's environment.

`.env` is git-ignored. You can also pass the id when scaffolding:
`npm create partylayer-app@latest -- --walletconnect-project-id <id>`. Until an id is set the
WalletConnect row stays hidden, and development builds log one console warning that explains
how to enable it. `plugins/partylayer.client.ts` reads the variable.

## Build

```bash
npm run build && npm run preview
```

## Docs

- [PartyLayer docs](https://partylayer.xyz/docs)
- [@partylayer/vue composables](https://www.npmjs.com/package/@partylayer/vue)

Wallet SDKs are included. Configure the client in `plugins/partylayer.client.ts`:
Vala is on Devnet and Mainnet (`network: 'devnet'` or `network: 'mainnet'`). In the Send Connect browser extension, select the same network as the dApp.
WalletConnect needs your project ID in `NUXT_PUBLIC_WALLETCONNECT_PROJECT_ID` (see [Enable WalletConnect](#enable-walletconnect-1-minute)); Bron needs OAuth/API
configuration through `bron`. No per-wallet installation is required.

The cookie/server session is a UI hint, not application authentication. Never use
its party ID alone to authorize backend access. See [authentication](https://partylayer.xyz/docs/authentication)
for backend verification. Wallet login/approval and ledger settlement require their own checks.
