# Wallet integration and verification matrix

Reviewed on 2026-12-02 against the registry and installed
published wallet runtimes. This is an integration inventory, not a certification
that every deployed wallet can sign or settle every transaction.

The stable registry contains fifteen entries, including WalletConnect. Five of them are
marked beta and badged in the picker: Vala on Devnet and Mainnet, Ekiden on Testnet and Mainnet, Grofty on Mainnet, Supanova on Devnet and Mainnet, and Fordefi on Mainnet. The runtime
catalog filters by network, credentials and actual implemented capabilities.
Use `client.listWallets()` and the connected session capability snapshot rather
than interpreting registry metadata as a guarantee that a method is available.

## Connection paths

| Wallet | Default runtime path | Registry networks | Important boundary |
| --- | --- | --- | --- |
| Console | CIP-0103 announce through official discovery | Devnet, Testnet, Mainnet | Native account/network responses, base64 message encoding and Ledger API forwarding through the Console provider. |
| Send | CIP-0103 announce through official discovery | Devnet, Testnet, Mainnet | The user selects the dApp network in Send Connect. See the live acceptance record for verification by network. |
| Cauri | Official Cauri SDK through shared discovery | Devnet, Mainnet | After popup approval, PartyLayer verifies live session status before accepting a negative acknowledgement from session creation. |
| OneSwap V2 | Hosted CIP-0103 profile through shared discovery | Devnet, Mainnet | `prepareExecuteAndWait` is unsupported; negotiate once, then use `prepareExecute`. Fresh explicit connection is required after reload. The hosted protocol sends only `commands`, so the wallet submits under its own command id: a lookup by the app's `commandId` (including `resolveCommand`) cannot find a OneSwap command. Correlate by the receipt's update id or a business reference. |
| Walley | Official `WalleyAdapter` through shared discovery | Devnet, Testnet, Mainnet | The bridge serializes Ledger API request bodies and resolves path and query parameters for Walley's authenticated proxy. Ledger access depends on the active wallet session. |
| Vala | Official `ValaProvider` through shared discovery | Devnet, Mainnet, beta only | Closing the login window cancels the attempt. A stale acknowledgement is resolved only after authentication from the same popup and a positive live status. The deployment must enable dApp signing. |
| Ekiden | CIP-0103 announce through shared discovery | Testnet, Mainnet, beta only | Install the official browser extension. Authenticated signing and ledger acceptance are open. |
| Grofty | CIP-0103 announce through shared discovery | Mainnet, beta only | Install Grofty Wallet 2.0.4 or newer. The provider supplies approval-based submission and a limited set of ledger reads. The kit exposes the standard provider without advertising general Ledger API access. |
| Fordefi | CIP-0103 announce through shared discovery | Mainnet, beta only | Install the Fordefi browser extension; it announces itself as `fordefi`, as the reference dApp SDK lists it. Fordefi supports Canton on Mainnet. Not yet tested with a live Fordefi vault. |
| Supanova | Official Supanova Connect provider through shared CIP-0103 discovery | Devnet, Mainnet, beta only | Held sessions are scoped to the wallet gateway and project. Ledger reads require exact party and template or interface filters. An optional public project ID enables verified dApp identity after the domain is registered. |
| Loop | Loop's own CIP-0103 provider (`@fivenorth/loop-sdk`) through shared discovery, hosted Loop profile | Devnet, Testnet, Mainnet | QR or popup; Loop approves over its own socket, so a closed Loop window is never read as a refusal. One Loop initialization per page: reload before changing networks. Typed transfer through the profile's hook. The bundled `LoopAdapter` is deprecated; an app that passes it keeps the old path. Sessions it saved sign out once; Loop keeps its authorization, so the reconnect shows no QR. Automated run on 2026-12-14: real pairing tickets on all three networks, close gives `USER_REJECTED` (see [acceptance](./wallet-acceptance.md)). |
| Cantor8 | Existing compatibility integration with official C8 SDK | Devnet, Mainnet | Hosted popup. The kit uses the wallet's message signing method and checks the active party around approval. Submission acknowledgement contains the command ID. |
| Nightly | CIP-0103 announce through official discovery, over Nightly's own announce channel | Mainnet | Extension 1.51.54 reports only Canton Mainnet. A pushed `failed` is never final: the call's own answer decides, otherwise `SUBMISSION_OUTCOME_UNKNOWN`. No transfer method; use `submitTransaction`. A reload starts disconnected, so a saved session expires. The bundled `NightlyAdapter` is deprecated: 1.51.54 no longer has the callback methods it submits and transfers with. |
| WalletConnect | Existing integration with official Canton SDK | Devnet, Testnet, Mainnet | Requires an application project ID and an actual compatible wallet/approved session. |
| Bron | Existing OAuth/remote signer integration | Devnet, Testnet, Mainnet | Requires enterprise credentials. Submission is not implemented by this integration. |

Network entries above describe the PartyLayer catalog, not live acceptance on all
networks. New wallets use the generic announce or official ProviderAdapter path;
**do not add a new per-wallet PartyLayer package**. See
[protocol ownership](./protocol-ownership.md) and [provider guide](./wallet-provider-guide.md).

## Installed versions and upgrade policy

The following versions were resolved in the lockfile and compared with npm metadata
on the review date. Latest means an upstream release exists, not that its API has
passed PartyLayer's compatibility and live acceptance checks.

| Published runtime | Installed | Latest reviewed | Decision |
| --- | --- | --- | --- |
| `@canton-network/core-wallet-discovery` | 1.20.0 | 1.20.0 | Official native discovery owner. The native provider and the installed wallet runtimes share the public lifecycle and account contract. |
| `@fivenorth/loop-sdk` | 0.18.0 | 0.18.0 | Pinned exactly by `@partylayer/sdk`; the hosted Loop profile loads it on demand and uses its CIP-0103 provider on Devnet, Testnet and Mainnet. The deprecated Loop adapter uses the same version. |
| `@console-wallet/dapp-sdk` | 2.2.8 | 3.0.0 | The legacy wrapper pins 2.2.8 for callback-first subscriptions. Published versions 2.4.0 and 3.0.0 require subscription options and return unsubscribe handlers. The default kit connects through native announce. |
| `@cantor8/wallet-connect-sdk` | 0.9.0 | 0.9.0 | The kit uses the published message signing and combined transaction submission methods. |
| `@edel-finance/supanova-connect` | 0.9.0 | 0.9.0 | The private bundle uses Titan Labs Limited's published browser provider. The vendor React entry is excluded. |
| `@k2flabs/walley-dapp-sdk` | 1.2.0 | 1.2.0 | Current. It declares a `@canton-network/dapp-sdk ^0.24.0` peer but its published code imports only `@canton-network/core-rpc-errors` and `@canton-network/core-splice-provider`, so `@partylayer/sdk` no longer pins that peer (removed 2026-12-17); npm and pnpm install it for Walley on their own. |
| `@lithiumdigital/cauri-dapp-sdk` | 0.2.0 | 0.2.0 | Current. |
| `@oneswap/wallet-cip0103-adapter` | 0.2.0 (test only) | 0.2.0 | Its `@partylayer/core ^0.12.1` peer excludes core 0.16. It is a development-only protocol oracle; the runtime uses an independent hosted profile. |
| `@vala-wallet/dapp-sdk` | 0.1.0 | 0.1.0 | Current; contradictory command IDs are rejected at the shared SDK/provider boundary. |

The OneSwap peer conflict was confirmed in a clean public npm consumer on
2026-11-15. Its [documented hosted protocol](https://www.npmjs.com/package/@oneswap/wallet-cip0103-adapter)
is implemented through the shared hosted-popup channel, with account, signing,
execution, error and popup-lifecycle parity checked against the published package.
This preserves the default wallet without installing an older core at runtime.
The hosted provider reports the last wallet-approved account and connection
state, not proof that a remote wallet session remains fresh. Closing an idle
popup is not verified logout; an explicit request can reopen the popup. A new
approved connect response supplies any changed account. Explicit disconnect or
teardown clears the local identity. A lost execution response is an unknown
ledger outcome, so it never causes automatic write replay or a fabricated failed
transaction event. Live login and funded acceptance remain separate checks.

Daily dependency PRs and release gates review upgrades. Do not automatically ship
an unreviewed upstream runtime, or rewrite the version table without checking the
lockfile and current upstream metadata. See [release maintenance](./releasing.md).

### Supanova application identity

Supanova's beta entry uses the generic CIP-0103 gateway on Devnet and Mainnet.
Applications can pass `supanova: { projectId }` to `createPartyLayer` or the
`supanova={{ projectId }}` prop to `PartyLayerKit`. A project ID is public.
Register and verify the app's domain in the
[Supanova developer portal](https://developers.supanova.app/) to show its
verified identity in the approval popup.

## Submission and signature guarantees

- A native provider keeps its real account list, key metadata, ledger response and
  events. Compatibility projections do not invent those values.
- Message signature shape, party/echo consistency and post-approval live identity
  checks are separate from cryptographic verification. Authentication backends must
  verify the exact challenge with independently authorized party keys.
- Prefer `prepareExecuteAndWait`; fall back only on an explicit unsupported-method
  response (4200 or -32601). Rejection, timeout and an incomplete accepted receipt
  never trigger a second submission.
- When a request supplies `commandId`, a contradictory returned command ID is an
  unknown outcome, not success. This applies to normalized submissions and native
  `asProvider()` execution calls. Missing IDs still require independent correlation.
- A plain acknowledgement or command ID is not ledger confirmation. Read the real
  ledger update and reconcile the expected parties, instrument, amount and outcome.
- A successful signature does not validate token transfer or swap commands. An app
  or protocol must construct those commands and provide its authorized read sources.

### Vala upstream correlation limitation

The published 0.1.0 provider's `prepareAndWait` assigns the polled event's
`commandId` before comparing it, so a different ID can pass its local filter.
PartyLayer's installed-runtime contract test feeds an unrelated completed event
through the public provider and verifies it is rejected without another write.
A matching event remains accepted. This is controlled evidence, not a claim that
an unrelated live event was observed. Vala should correlate polling with the
created request; PartyLayer cannot repair its server or prove omitted identifiers.

## Evidence and remaining acceptance

Automated default-catalog tests cover every registry wallet across all three
network filters, optional credentials, capabilities and beta restrictions.
Generic/native tests cover lifecycle, identity, origin, network and submission
boundaries. Packed consumers exercise the real installed default factories.
The Vala and Cauri connection tests run the published providers with controlled
HTTP and popup responses. They cover approval, disconnected status and, for
Vala, popup dismissal, retry and session restoration. Real wallet approval and
ledger acceptance require a separate live test.

The current live results are in
[release validation](./releasing.md#default-wallet-release-validation).
[Acceptance evidence and test environments](./wallet-acceptance.md) records the
accessibility checks, Devnet options and remaining prerequisites.
[Typed transfer support](./typed-transfer-support.md) describes the optional
intent-level API separately from generic command submission.

## Primary references

- [Canton CIP-0103](https://github.com/canton-foundation/cips/blob/main/cip-0103/cip-0103.md)
- [Official Canton wallet SDK](https://github.com/canton-network/wallet)
- [Loop integration and test funding](https://support.looptech.io/en/articles/16925385-how-to-integrate-your-app-with-loop), [API reference](https://github.com/fivenorth-io/loop-sdk/blob/main/docs/api-reference.md)
- [Cauri SDK](https://github.com/lithiumdigital/cauri-dapp-sdk)
- [OneSwap SDK quickstart](https://docs.oneswap.cc/quickstart), [swap lifecycle](https://docs.oneswap.cc/guides/swaps)
- [Walley SDK](https://www.npmjs.com/package/@k2flabs/walley-dapp-sdk)
- [Cantor8 documentation](https://cantor8.mintlify.app/), published 0.4.0 and 0.9.0 package types/README
- [Console SDK](https://www.npmjs.com/package/@console-wallet/dapp-sdk), published 2.2.8 and 3.0.0 package types/README
- [Nightly Canton commands](https://docs.nightly.app/docs/canton/canton/transaction_commands/)
- [Vala SDK](https://www.npmjs.com/package/@vala-wallet/dapp-sdk), published 0.1.0 provider source/types
- [Grofty dApp SDK](https://github.com/groftywallet/grofty-dapp-sdk), browser extension requirements and supported request methods
- [Fordefi in the reference dApp SDK](https://github.com/canton-network/wallet-gateway/pull/3187), the extension's CIP-0103 announcement id, and [Fordefi's supported blockchains](https://docs.fordefi.com/user-guide/manage-chains/supported-blockchains)
- [Supanova Connect](https://docs.supanova.app/connect/guides/discovery), the official CIP-0103 discovery and hosted wallet guide
- [Supanova transaction and ledger guide](https://docs.supanova.app/connect/guides/transactions#reading-the-ledger), reviewed submission and scoped ledger queries
