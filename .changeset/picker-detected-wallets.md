---
'@partylayer/sdk': patch
'@partylayer/react': patch
---

The wallet picker's "Detected" chip and "Last used" row now work as documented. `listWallets()` marks wallets that announced themselves in this browser (`metadata.announced: 'true'`), and an announced CIP-0103 extension outside the catalog is listed as a CIP-0103 native extension instead of a generic "Canton wallet". "Last used" now records every successful connection, including one made through `useConnect()` or the client, not only through the modal.
