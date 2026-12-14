---
'@partylayer/react': minor
---

Connect UI: two layouts, an identicon account panel and a development-only WalletConnect hint.

- New `layout` prop on `ConnectButton`, `WalletModal` and `PartyLayerKit`: `'compact'` (default) is one column with your app's icon and name above large wallet cards with status chips and a height that morphs between views; `'wide'` puts the grouped wallet list (Last used, Detected, CIP-0103 Native, Available) beside a pane that explains what a Canton wallet is and then shows the QR code, the connecting state or the error. Both become a bottom sheet on phones.
- The connecting view shows a ring orbiting the wallet's logo that takes the outcome's colour; the QR code is drawn as dots with the wallet's logo in its centre.
- The connected button and account panel show a party identicon; the panel has a banner, the party's short form with copy, the network, recent activity with outcome states, and an optional "View on explorer" link (`explorerUrl` prop, https only). The panel opens toward the other side when it would cross the edge of the viewport.
- `WalletModal` takes `appName` and `appIcon` for its brand header (`PartyLayerKit` passes `appName` and a new `appIcon`).
- In development builds only, when the default catalog runs without a usable WalletConnect project id, the wallet list ends with a "WalletConnect: setup needed" row linking to the project dashboard. Production and test builds never show it.
