---
"@partylayer/react": patch
---

Wallet picker polish:

- "Detected" is quiet secondary text instead of a green label, and it no longer truncates the wallet name next to it (a detected "Console Wallet" shows in full in the compact picker).
- In the wide layout, "Get a wallet" opens at the top: the heading and the first wallets were above the scroll area and could not be reached, because the pane centred an overflowing list.
- Wallet icons load with the picker instead of lazily, so they no longer pop in after the list appears.
- The "Powered by PartyLayer" footer shows the real PartyLayer mark, including the ring's gradient sweep, drawn from the logo's own geometry.
