---
'@partylayer/sdk': patch
---

Export `configureWindowRules` and its `GenericWindowRules` type. An app that passes an official discovery factory in `adapters` can now turn off the closed-window rule for a wallet that approves outside its window: `configureWindowRules(factory, { closedWindow: false })`. Before, the rule was on for every such factory with no way to turn it off. The default is unchanged, and wallets PartyLayer ships keep their own rules.
