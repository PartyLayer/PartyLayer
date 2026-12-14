---
'@partylayer/react': patch
---

- Cookie SSR: a `storage` passed through `sessionOptions` now holds the session snapshot (party, network, timestamps) by default, so a server can render "Last connected as …" with `decodeSessionEnvelope`. Before, the kit stored only a `1` marker and the documented SSR hint never appeared. Pass `persistSnapshot: false` to keep only the marker.
- `useAccount()` and `useSession()` return `networkMismatch` (`{ expected, actual }` or `null`) while the wallet is on another network than the app. `isConnected` stays true; gate usable UI on `isConnected && !networkMismatch`.
- The connected account button's accessible name now contains the text it shows (WCAG 2.5.3, axe `label-content-name-mismatch`), so voice-control users can say what they see.
- README: "Powered by PartyLayer" is off by default (`showAttribution` turns it on), an omitted `locale` means English (`locale="auto"` opts into browser detection), relative links are absolute, and Loop's Testnet support is marked as an additional network.
