---
'@partylayer/conformance-runner': minor
'@partylayer/testing': minor
'@partylayer/provider': patch
'@partylayer/sdk': patch
---

The CIP-0103 conformance runner now checks what the standard defines, and the test wallets answer as a real CIP-0103 wallet does.

- `@partylayer/conformance-runner`: every result and event payload is validated against the CIP-0103 OpenRPC definition (`openrpc-dapp-api.json` 0.5.0, vendored with its source commit). A method that needs a session must answer 4100 or 4900 before connecting, and an unknown method 4200 or -32601. The transaction lifecycle runs only with `options.prepareExecuteParams`, a command the wallet can execute; without one it is reported as skipped, never as passed. `signed` is no longer required. The report adds `skipped` and `openRpcVersion`. Breaking for callers that relied on the lifecycle passing without a command: pass `prepareExecuteParams`.
- `@partylayer/testing`: `announceMockWallet` and `mockWalletInjectionScript` answer `SPLICE_WALLET_EXT_READY` with `SPLICE_WALLET_EXT_ACK`, so the reference `@canton-network/dapp-sdk` lists them as it lists a real extension. `mockWalletInjectionScript` returns `{ signature }`, the full `ConnectResult`, the parsed Ledger API body, 4100 before connecting and -32602 for a `prepareExecute` without `commands`.
- `@partylayer/provider`: the bridge refuses a `prepareExecute` without a `commands` array with -32602, before anything is signed or sent.
- `@partylayer/sdk`: when a wallet ends the session itself, `asProvider()` reports the wallet's own disconnected `statusChanged`, as the reference SDK does.
