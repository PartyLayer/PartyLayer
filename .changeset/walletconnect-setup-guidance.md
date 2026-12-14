---
"@partylayer/core": patch
"@partylayer/sdk": patch
"@partylayer/adapter-walletconnect": patch
---

WalletConnect setup is easier to get right. WalletConnect still needs your application's own project id from https://dashboard.reown.com; PartyLayer does not ship a shared one.

- In a development build (`NODE_ENV=development`), the SDK now logs one console warning when the wallet catalog offers WalletConnect but no usable project id is configured. The warning says how to enable it. Production builds stay silent, and so does an app that passes its own `adapters`.
- An empty or whitespace project id, or example text such as `YOUR_PROJECT_ID`, now counts as no project id. WalletConnect stays hidden instead of contacting the relay with an id that cannot work. A real id is trimmed before use.
- `new WalletConnectAdapter()` now throws `WalletConnectSetupError` for such ids. Its `issue` is `not-configured`, `empty-project-id` or `placeholder-project-id`, and its message explains the fix. Before, it threw a plain `Error`, and only for an empty string.
- New `getWalletConnectSetup(config)` returns `{ status: 'ready', projectId }` or `{ status: 'needs-setup', issue, message, setupUrl }`, so a custom picker can show the same guidance.
