---
'@partylayer/react': minor
---

Connect UI: two layouts, an identicon account panel and a development-only WalletConnect hint.

- New `layout` prop on `ConnectButton`, `WalletModal` and `PartyLayerKit`: `'compact'` (default) is one column with your app's icon and name above large wallet cards with status chips and a height that morphs between views; `'wide'` puts the grouped wallet list (Last used, Detected, CIP-0103 Native, Available) beside a pane that explains what a Canton wallet is and then shows the QR code, the connecting state or the error. Both become a bottom sheet on phones.
- The connecting view shows a ring orbiting the wallet's logo that takes the outcome's colour; the QR code is drawn as dots with the wallet's logo in its centre.
- The connected button and account panel show a party identicon; the panel has a banner, the party's short form with copy, the network, recent activity with outcome states, and an optional "View on explorer" link (`explorerUrl` prop, https only). The panel opens toward the other side when it would cross the edge of the viewport.
- `WalletModal` takes `appName` and `appIcon` for its brand header (`PartyLayerKit` passes `appName` and a new `appIcon`).
- In development builds only, when the default catalog runs without a usable WalletConnect project id, the wallet list ends with a "WalletConnect: setup needed" row linking to the project dashboard. Production and test builds never show it.
- "Powered by PartyLayer" in the modal footer is now off by default; pass `showAttribution` to show it.
- A new "What is a Canton wallet?" explainer (your party ID, approving transactions, privacy by design) with "Get a Wallet", which lists each wallet's install page for this device first, and "Learn More".
- The connected button takes an optional `balance`; the account panel adds Switch Wallet, the wallet's logo, activity timestamps and calmer callouts. A restoring session shows a skeleton pill.
- Keyboard and search: arrow keys move between wallets; search appears with more than six wallets and matches letters in order or the wallet id. When exactly one wallet is detected it gets the emphasis.
- Hovering or focusing Connect Wallet warms the picker, the wallet icons and the client's connect plans. Offline, the modal says so and reloads the list when the browser is back online.
- Copy rewritten in all 14 languages to be shorter and more specific ("Connect a Wallet", "Copy Link", "Get a Wallet").
