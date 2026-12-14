---
'@partylayer/session': patch
'@partylayer/react': patch
'@partylayer/vue': patch
'@partylayer/react-native': patch
---

`useAccountEffect` fires `onDisconnect` for wallet A and then `onConnect` for wallet B again when the user switches wallets. Since the session store stays `connected` through a switch, the hooks had no status change to react to, so per-account work (sign-in, data loads) never ran for the new wallet, and nothing fired at all when both wallets used the same party. The session store now emits `session:switched { previous, current }` once the new wallet's accounts are applied, and the React, Vue and React Native hooks use it.
