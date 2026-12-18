# Vendored CIP-0103 OpenRPC definitions

These are the machine-readable definitions of the CIP-0103 dApp API that the
[CIP-0103 specification](https://github.com/canton-foundation/cips/blob/main/cip-0103/cip-0103.md)
names as its ground truth. They are copied byte for byte from
[hyperledger-labs/splice-wallet-kernel](https://github.com/hyperledger-labs/splice-wallet-kernel),
`api-specs/`:

| File | Version (`info.version`) | Last upstream change | SHA-256 |
| --- | --- | --- | --- |
| `openrpc-dapp-api.json` | 0.5.0 | [`c537799e1284ef5a6aea30e3293a11e4aa423bd0`](https://github.com/hyperledger-labs/splice-wallet-kernel/blob/c537799e1284ef5a6aea30e3293a11e4aa423bd0/api-specs/openrpc-dapp-api.json) (2026-11-13) | `b7c9212e6cf239d3e09742b020a5fd9955cb1221bddc71e1189ef008b6f426ec` |
| `openrpc-dapp-remote-api.json` | 0.1.0 | [`b55386c70b541704934bd0a8f3022e84dbd26323`](https://github.com/hyperledger-labs/splice-wallet-kernel/blob/b55386c70b541704934bd0a8f3022e84dbd26323/api-specs/openrpc-dapp-remote-api.json) (2026-10-08) | `2021255e55b43fdcb33809825cd8d5ca097190251df1203fa0d48f5079284785` |

Fetched on 2026-12-17, when splice-wallet-kernel `main` was at
`3d57f7a31138254defb01f6bafff3f368b646fbf`.

The conformance runner validates results and events against
`openrpc-dapp-api.json`, and `gate:cip0103-parity` (tests/cip0103-parity)
validates both PartyLayer and the reference `@canton-network/dapp-sdk` against
it. Do not edit these files. When upstream changes them, the nightly
`cip0103-drift` job fails: copy the new files here, update this table, and run
`pnpm gate:cip0103-parity`.
