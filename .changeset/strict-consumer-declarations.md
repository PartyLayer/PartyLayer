---
"@partylayer/core": patch
"@partylayer/sdk": patch
---

The published type declarations now compile in a project with `exactOptionalPropertyTypes: true` and `skipLibCheck: false`. `WalletAdapter.supportsNetwork` and `WalletAdapter.requestTransfer` may be `undefined`, and the generic announce and discovery adapters no longer fail to implement `WalletAdapter` there.
