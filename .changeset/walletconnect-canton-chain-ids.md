---
'@partylayer/adapter-walletconnect': patch
---

WalletConnect now proposes the chain ids Canton wallets register: `canton:devnet`, `canton:testnet` and `canton:mainnet`. It used to propose `canton:da-devnet` and the like, which no Canton wallet registers, so pairing failed on every network. Canton WalletConnect chain ids are wallet-defined: if your wallet uses another id, set `chainId`, and a wallet reporting that chain counts as being on your configured network.

The session's network now comes from the wallet (`status`, the primary account, or `getActiveNetwork`), so a wallet on another network raises `session:networkMismatch`. A transaction the wallet reports as `rejected` reaches `tx:status` as `rejected`, and a status the adapter does not know is no longer reported as `failed`.
