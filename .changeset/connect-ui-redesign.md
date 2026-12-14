---
'@partylayer/react': minor
'@partylayer/core': minor
'@partylayer/react-native': minor
---

Redesigned connect button, wallet modal and account menu.

- **Party ids** show as `hint::abcd…wxyz`: the hint plus fingerprint characters, never the hint alone, without the `1220` prefix every party shares. The new `formatPartyId` export (in `@partylayer/core`, re-exported by `@partylayer/react`) gives this short form, a screen-reader label and the full id. `truncatePartyId` is unchanged and now deprecated.
- **Visible keyboard focus** on every control, and hover and press styles in one stylesheet instead of JavaScript handlers. The theme gains optional tokens (`focusRing`, network chip colours, badge colours, QR colours, `shadows`, `motion`, `modalWidth`, `zIndex`, `fontFamilyMono`); existing themes work unchanged.
- **Primary buttons in the modal use the theme's `primaryForeground`**, so dark accents get readable labels.
- **Mobile**: at 560px and below (or a touch screen up to 768px) the modal and the account menu become bottom sheets, with no backdrop blur and safe-area padding.
- **Wallet list**: the last wallet used on this network is listed first, marked "Last used" (wallet id and network only, in `localStorage`; turn off with `rememberLastWallet={false}` on `PartyLayerKit` or `WalletModal`). Loading shows skeleton rows. A wallet that answers within 150 ms goes straight to its result without a connecting flash, and after 8 seconds a hint says where the request may be.
- **QR pairing**: a Copy link button (only for a WalletConnect `wc:` link or an allowlisted wallet page). Custom-scheme links open in the same tab.
- **Connected button**: a network chip on Devnet and Testnet (`showNetwork`), "Wrong network" in the normal font, the wallet's registry name for `connectedLabel="wallet"`, and a ring on the avatar while a transaction is waiting for approval or its outcome is unknown.
- **Account menu**: Copy party ID (copies the full id), a callout when a transaction's outcome is unknown, and Disconnect asks for confirmation while a transaction is open, with "Stay connected" as the default.
- **Screen readers**: the dialog is labelled by each view's heading, focus moves to that heading on every view change, and one polite live region announces loading, search results and copy feedback.
- **Smaller initial bundle**: the wallet picker loads on demand (prefetched on hover, focus and idle). The initial connect surface drops from 29.9 kB to 23.2 kB gzip.
- 25 new strings in all 14 languages.
- **React Native**: pressing the connected `ConnectButton` opens an account sheet (network, Copy party ID through the new `onCopy` prop, Disconnect, Cancel) instead of disconnecting at once. Both sheets have top-only corners and a handle. Every chrome string can be translated with the new `messages` prop (`defaultMessages` holds the English), connect errors show per-code copy instead of the adapter's raw message, native wallets get a CIP-0103 badge, and `lastWalletStorage` lists the last connected wallet first.
