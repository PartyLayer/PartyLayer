---
'create-partylayer-app': patch
---

The `vue-nuxt-pinia` template's "Connect Wallet" button now opens a wallet list and connects the wallet the user picks, and shows a failed connection (for example "Wallet "console" is not installed") instead of doing nothing visible. `--doctor` names who declared each version requirement (the application or a package's `peerDependencies`), so the React and React Query lines are no longer printed twice with the same text, and a `file:`, `link:`, `portal:` or `workspace:` dependency now passes against the version it installed instead of warning that it cannot be compared.
