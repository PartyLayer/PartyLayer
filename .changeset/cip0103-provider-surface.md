---
'@partylayer/core': minor
'@partylayer/provider': minor
'@partylayer/sdk': minor
'@partylayer/session': patch
'@partylayer/react': patch
---

Breaking: the CIP-0103 provider (`client.asProvider()`, `createProviderBridge`, `PartyLayerProvider`) now answers exactly as the CIP-0103 OpenRPC definition (openrpc-dapp-api.json 0.5.0) and the reference `@canton-network/dapp-sdk` 1.12.0 do.

- `signMessage` returns `{ signature }` instead of a bare string. Migration: replace `const sig = await provider.request({ method: 'signMessage', ... })` with `const { signature } = await provider.request(...)`. `client.signMessage()` and `useSignMessage` are unchanged.
- `ledgerApi` on the provider returns the parsed response body on every path; `client.ledgerApi()` keeps `{ response: string }`.
- `connect`, `isConnected` and `status.connection` include `isNetworkConnected`; `disconnect` and `prepareExecute` return `null`. Calling `connect` while connected no longer logs in again.
- `connected` is no longer synthesized: only an asynchronous wallet emits it, with a `StatusEvent`. `PartyLayerProvider` reads that payload and is connected after an async login.
- A disconnected `statusChanged` reports the wallet's own status, with PartyLayer's reason in `connection.reason`.
- Every event a wallet pushes on an extension channel is forwarded, including `messageSignature`; a failed `txChanged` keeps the wallet's `error`.
- Error codes: `-32003` maps to `TRANSACTION_REJECTED` for every method, `-32004` to `CAPABILITY_NOT_SUPPORTED`, `-32000`/`-32602`/`-32600`/`-32700` to `INVALID_REQUEST`, and `TIMEOUT` to `-32002` with `data.originalCode: 'TIMEOUT'`.
- `canton:requestProvider` is dispatched with `detail: {}`; announce metadata reads `status.provider.id` and a string `network.ledgerApi`.
- On a user disconnect, the page-global `splice_discovery_client_session` hint is cleared when it names that wallet.
- `@partylayer/core` CIP-0103 types follow the OpenRPC definition; PartyLayer's preapproval fields move to `PartyLayerAccountExtension`.
