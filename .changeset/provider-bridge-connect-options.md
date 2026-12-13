---
'@partylayer/provider': patch
---

The provider bridge now passes `walletId`, `timeoutMs`, `signal`, `preferInstalled` and `onDisplayUri` from `connect` params to the client. `useSession().connect({ walletId })` (React and Vue) and `store.connect({ walletId })` connect the wallet that was asked for, instead of the first wallet in the list, and can be cancelled with a signal.
