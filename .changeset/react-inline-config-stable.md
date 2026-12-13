---
'@partylayer/react': patch
---

`PartyLayerKit` and `PartyLayerProvider` no longer rebuild the client or the session store when a parent re-renders with inline configuration, such as `walletConnect={{ projectId }}` or `sessionOptions={{ storage }}`. Before, each render destroyed the live client, aborted an open wallet approval, dropped the session and fired `onConnect` again. Configuration is now compared by content, and callbacks such as `walletConnect.onUri` and `onInvalidate` always reach the latest render. A change to the wallet ids in the `adapters` prop now rebuilds the client; before, it was ignored.
