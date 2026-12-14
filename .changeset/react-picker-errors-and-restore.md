---
'@partylayer/react': patch
---

Connect picker and button fixes:

- Connect errors now show translated, user-facing copy per error code. The SDK's own English message, which is sometimes meant for developers, moves under a "Details" toggle. A cancelled request gets the neutral title "Request cancelled". A strict network refusal opens the wrong-network view with readable network names.
- Error, wrong-network, not-installed and unavailable views are announced to screen readers. Loading and connecting progress are polite status updates.
- If the wallet list fails to load, the picker says so and offers Try Again, instead of "No wallets found. Install a wallet". `useWallets()` gains `refetch()`. Its `error` now clears once a list loads, and it no longer picks up failed signatures or transactions.
- The wallet list loads independently of the saved session, so a slow restore no longer holds the picker on "Loading wallets...". While the session restores, `ConnectButton` shows a disabled "Connecting..." instead of a clickable "Connect Wallet". After a connect, focus moves to the account button.
- The Beta badge and the CIP-0103 tooltip are translated, and the not-installed copy no longer says to refresh the page.
