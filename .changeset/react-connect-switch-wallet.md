---
'@partylayer/react': patch
---

A custom wallet picker built on `useConnect` can now switch wallets while the first one is still opening. Before, picking a second wallet was refused with "Another wallet connection is still in progress", and neither wallet connected. The hook now waits for the cancelled attempt to settle and asks again, so the user ends up connected to the wallet they picked last. The TanStack `useConnect` from `@partylayer/react/query` can now cancel: a new connect, `reset()`, unmount or a client change aborts the pending wallet request, and a `signal` you pass is honoured.
