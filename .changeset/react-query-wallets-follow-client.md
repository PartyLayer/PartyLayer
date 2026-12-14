---
'@partylayer/react': patch
---

The TanStack `useWallets` and `useSuspenseWallets` from `@partylayer/react/query` now follow the client. They refetch when the client reports `wallets:changed` (for example a browser extension that announces late) or `registry:updated`. When the app swaps the client, for example from devnet to mainnet, they drop the previous list and load the new client's list. Before, a custom picker kept the old network's wallets until a window-focus refetch.
