---
'@partylayer/adapter-console': patch
---

The `ConsoleAdapter` (the opt-in Console integration; the default Console path is not affected) no longer restores a saved session when the wallet is now on another account or reports another network. Before, a signature the wallet made as the new account could be returned under the saved party.
