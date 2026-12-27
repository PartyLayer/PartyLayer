# {{PROJECT_NAME}}

A Canton dApp using Next.js App Router, PartyLayer's default `ConnectButton` and
explicit cookie-based UI session hints. Pass `showAttribution` to `PartyLayerKit` to
show **Powered by PartyLayer** in the connection modal (off by default).

## Develop

The CLI installs dependencies unless `--no-install` was selected. If installation
was skipped, run `npm install` first.

```bash
npm run dev
```

## Application structure

- `app/providers.tsx` is the client boundary. It mounts `QueryClientProvider` and
  `PartyLayerKit` and supplies stable cookie storage through `sessionOptions`.
- `lib/session.ts` reads the same UI cookie on the server through a Next.js cookie
  adapter. This can render an initial account hint without waiting for browser storage.
- The default button reads the live session after hydration; wallet restoration still
  requires the SDK's live identity/network checks.

**The UI cookie is not authentication or authorization.** Do not protect backend data
or actions with its party ID. For protected server routes, use a backend challenge,
independent signature/key verification and a server-managed authenticated session.

## Wallet configuration

Change `network` in `app/providers.tsx`; keep the application name and any server-side
network assumptions aligned. The default is Devnet. Runtime dependencies are included;
no per-wallet installation or registration is needed.

- Vala: Devnet or Mainnet, set with `network` on `PartyLayerKit`.
- Send Connect uses the network selected in the extension.
- WalletConnect: your project ID, read from `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` (see [Enable WalletConnect](#enable-walletconnect-1-minute)).
- Bron: your OAuth/API configuration through `bron`.
- `additionalAdapters` extends the defaults; `adapters` replaces them.

User login/approval and test funding are separate prerequisites. A connection or
signature does not verify a send/swap outcome.

## Enable WalletConnect (1 minute)

WalletConnect lets users connect a mobile Canton wallet by scanning a QR code. It needs
your own free project id; PartyLayer does not ship a shared one.

1. Sign in at [dashboard.reown.com](https://dashboard.reown.com), create a project and copy its **Project ID**.
2. Copy `.env.example` to `.env.local` and set it:

   ```bash
   NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID=<your project id>
   ```

3. Turn on WalletConnect support. It is a separate package, so apps that do not use it never
   download it. (Skip this step if you passed the id when scaffolding: it is already done.)

   ```bash
   npm install @partylayer/adapter-walletconnect
   ```

   ```ts
   // lib/walletconnect.ts
   import { walletConnect as enableWalletConnect } from '@partylayer/adapter-walletconnect';

   const projectId = process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID;
   export const walletConnect = projectId ? enableWalletConnect({ projectId }) : undefined;
   ```

4. Restart the dev server. **WalletConnect** now appears in Connect Wallet.
5. Before you deploy, add your production domain to the project's allowed domains in the
   Reown dashboard, and set `NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID` in your host's environment.

`.env.local` is git-ignored. You can also pass the id when scaffolding:
`npm create partylayer-app@latest -- --walletconnect-project-id <id>`. Until an id is set the
WalletConnect row stays hidden, and development builds log one console warning that explains
how to enable it. `lib/walletconnect.ts` reads the variable.

## Build

```bash
npm run build
npm start
```

## Documentation

- [Quick start](https://partylayer.xyz/docs/quick-start)
- [Kit configuration](https://partylayer.xyz/docs/partylayer-kit)
- [Authentication](https://partylayer.xyz/docs/authentication)
- [Transaction lifecycle](https://partylayer.xyz/docs/transaction-lifecycle)
