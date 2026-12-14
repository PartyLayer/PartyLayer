---
'@partylayer/sdk': patch
---

Under `networkEnforcement: 'strict'`, a write on a session whose network was assumed (`networkReported: false`) is now refused with `NETWORK_MISMATCH` also on devnet and testnet when the client has no native connection to ask the wallet for its network again (for example a custom adapter). Before, that path dispatched the write without any re-check.
