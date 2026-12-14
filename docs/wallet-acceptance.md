# Wallet acceptance evidence and test environments

Review date: 2026-10-24. This page distinguishes automated code evidence, actual
wallet approvals and independently confirmed ledger outcomes. The candidate is
not a certification of every wallet deployment or complete WCAG conformance.

## Accessibility

The 2026-10-30 candidate adds a separate Chromium/Firefox/WebKit compatibility
matrix covering desktop and emulated mobile profiles. The initial 70 UI/docs
checks pass; the expanded matrix also includes the updated authentication,
holdings, transaction and swap guides. These are controlled local UI tests,
not physical iOS/Android wallet acceptance or complete screen-reader speech.
The workflow saves machine-readable evidence; manual/live records below are
not promoted to passed by this automation.

`apps/demo/e2e/accessibility.spec.ts` runs axe-core's WCAG 2 A/AA, 2.1 A/AA and
2.2 AA rule tags against the kit UI, without disabling rules or excluding a
reported violation. It runs in the PR browser suite and attaches JSON reports.

The four wallet-kit Chromium scenarios pass:

- Light picker, empty search and wallet education.
- Dark picker, empty search and wallet education.
- 320 × 720 Turkish/RTL picker, labels and page reflow.
- Connected account menu labels, roles and contrast with a controlled demo wallet.

The initial scan found faded attribution text at 3.06:1 in light mode and 4.39:1
in dark mode. Removing its opacity restores the theme's readable foreground.
Native Chrome accessibility inspection also found duplicate wallet names from
icons plus adjacent text; picker icons are now decorative. Existing keyboard
specs cover modal focus containment, Escape and trigger focus restoration.

`apps/demo/e2e/docs-accessibility.spec.ts` adds six full-page axe/reflow cases:
introduction, installation and quick start at 1440 px and 320 px. The docs shell now
keeps prose inside the viewport, gives mobile navigation/search and GitHub controls
accessible names, uses readable light/dark-surface text, and makes overflowing
code examples keyboard-scrollable. The tests disable no rules or exclusions and
attach JSON reports. All six pass; they are part of the PR browser command.

These tests use a development-only wallet. They do not prove vendor approval,
cryptographic verification or live transaction execution. They do not cover every
possible custom theme, browser/assistive technology or dynamic application state.

### VoiceOver: basic reading confirmed; full acceptance remains open

On 2026-10-24 the maintainer enabled VoiceOver and confirmed that the local
Connect Wallet screen was being read aloud. This is user-assisted speech evidence;
the automation's application inventory/launch probe did not reliably establish
whether the reader was running. Do not use that probe alone as an acceptance result.

With that session active, native keyboard checks observed:

- Tab from the search input focuses a wallet button with a single wallet name.
- Escape closes the picker and returns focus to Connect Wallet.
- The education view focuses Back; keyboard activation returns to the picker,
  and Escape again restores the trigger.

The empty-search message was visible but had no status semantics. The new browser
regression reproduced the missing region before the fix. The picker now mounts a
persistent `role="status"` region before the query changes, preserving the
translated empty-result message and focus in the input. This lets assistive
technology announce the message politely; it is not an assertive alert.
See [WCAG 2.2 status messages](https://www.w3.org/WAI/WCAG22/Understanding/status-messages.html).

The search-status fix passed 24 PR browser tests and 339 React unit tests.
The documentation follow-up passes the expanded 30-test PR browser suite, with
zero skips or retries. The
light/dark browser cases assert the initially empty region, its empty-search
message, retained input focus and clearing when results return. Automated
semantics do not establish that an individual reader spoke the announcement.

The maintainer deferred spoken confirmation of the new empty-search announcement
on 2026-10-24; it is neither passed nor failed. That check remains open, along with
connection progress/error announcements, connected account actions and equivalent
mobile assistive-technology acceptance. Basic reading alone is not a complete
VoiceOver or WCAG conformance pass. Earlier temporary activation attempts were
returned to their original off setting; the maintainer subsequently enabled the
reader for this user-assisted run.

Reproduce automated acceptance locally:

```bash
pnpm --filter @partylayer/react build
pnpm --filter partylayer-demo exec playwright test accessibility.spec.ts connection-keyboard.spec.ts
```

Do not run multiple Next dev/build processes against the same app output directory.

## Wallet code checks

The controlled browser session check now covers wallet-owned restoration with
the same party, explicit logout in both tabs (SDK and reactive UI), and rejection
of a stale application marker after wallet authorization is revoked. This and
Send's Devnet network-filter checks are included in `test:e2e:pr`, as well as the
broader nightly suite. They use protocol fixtures, not real wallet accounts.

The [integration matrix](./wallet-cip0103-matrix.md) records the actual default
paths, registry networks, installed versions and upgrade decisions. All registry
entries are exercised by catalog/capability/network tests. Packed npm consumers
load the real default factories rather than requiring per-wallet imports.

`prepare-execute.test.ts` and `native-session.test.ts` check that a contradictory
returned command ID cannot become a successful normalized or raw-provider result.
`vendor-receipt-contract.test.ts` exercises Vala's installed published runtime with
controlled HTTP/popups: matching command accepted, unrelated executed event
rejected, no second write. It does not contact the live Vala service.

A server-side authentication verifier must still validate the exact message and
independently authorized party key. Shape/echo validation is not cryptographic
verification. See [authentication](./authentication.md).

## Available transaction test environments

| Environment | Verified purpose | Requirements and limits |
| --- | --- | --- |
| [OneSwap Devnet](https://devnet.oneswap.cc) | Public Devnet application; launch reaches its login. Official docs explicitly support Devnet swaps. | A test account, supported pair/liquidity, test balance and a valid deposit/command flow. Integrator API uses a server-only key and explicit `environment: 'devnet'`; its default is Mainnet. No swap or deposit was submitted in this review. |
| [Loop Devnet](https://wallet.devnet.looptech.io) | Official wallet testing environment. | Separate Devnet account and balance. Loop documents no public Devnet/Testnet faucet: request funding from Loop with the network and party ID. The observed key-unlock problem remains wallet-side acceptance work. |
| [Vala Devnet](https://dev.vala-wallet.cc) | Existing beta wallet integration and maintainer test account. | Deployment must enable the dApp API, plus test balance and a vendor-valid `prepareExecute` example. Those remain prerequisites to actual ledger acceptance. |
| [PartyLayer tokenization](https://tokenization.partylayer.xyz) and [DvP](https://dvp.partylayer.xyz) | Repository documents live Devnet demo backends. | Gateway submits as participant-local demo parties, independently of the connected wallet. Useful for token hooks/ledger behavior, **not** proof of wallet signing. Devnet resets require re-onboarding; current remote health was not established in this review. |
| [Canton dAppBooster](https://github.com/BootNodeDev/canton-dappbooster) | Open-source local Canton development stack. | Node, Docker and Daml SDK setup. Suitable for reproducible local contract/ledger tests; local success does not establish compatibility with a vendor's hosted Devnet wallet. Not installed or provisioned in this review. |

[OneSwap quickstart](https://docs.oneswap.cc/quickstart) documents Devnet selection
and server-only credentials. Its [swap lifecycle](https://docs.oneswap.cc/guides/swaps)
also provides a deposit-party flow: sending the input token initiates the swap,
and the protocol later returns output or a refund. Reconcile that protocol's final
outcome as well as the wallet's input transfer; a deposit alone is not swap success.
[Loop's official integration guide](https://support.looptech.io/en/articles/16925385-how-to-integrate-your-app-with-loop)
provides its test URLs and funding instructions.

Send Connect 0.6.5 exposes Devnet, Testnet and Mainnet. On all three, the
extension announced itself, reported its network through `status` and opened
its approval window from the local PartyLayer picker. Authenticated
Devnet and Testnet submission tests require funded test accounts and valid
commands. For any submission, reconcile the resulting ledger update rather
than relying on the wallet's acknowledgement alone. Nightly's published
CantonSwap docs identify a Mainnet RPC; they are not evidence of a Devnet faucet.

## Browser wallet coverage review, 2026-12-02

Each extension test used its official Chrome Web Store package and a fresh
browser profile. The stable and beta checks used the same Mainnet catalog
entries offered by the public registry.

| Wallet | Browser discovery or connection evidence | Account approval and ledger evidence |
| --- | --- | --- |
| Metatarz 1.5.0 | One named item in stable and beta. The direct connection request requires a Canton account to be activated in the extension. The provider documents Mainnet and Testnet. | Open |
| MahaWallet 1.2.9 | One named item in stable and beta. The direct provider reports that the wallet is locked or uninitialized. The wallet documents an early-access code. | Open |
| Grofty 2.0.10 | One installed wallet item in stable and beta. The extension announcement and the direct provider both report `grofty-wallet` from `status`. The SDK connection request opened the extension's onboarding page. The Mainnet beta entry adds a catalog and installation entry for users without the extension. | Open |
| Loop SDK 0.18.0 | Devnet, Testnet and Mainnet each returned an HTTP 201 pairing ticket. Each generated URL points at the corresponding Five North wallet host. | Open |

The extension results cover discovery of installed providers. The registry list
for users who have yet to install an extension is curated separately. Loop
Testnet is discoverable by SDK and adapter versions that support it. Loop's optional CIP-0103
provider returned error 4900 after switching the SDK initialization from Testnet
to Devnet in the same page. The kit now uses that CIP-0103 provider for Loop and
initializes it once per page: reload before changing Loop networks.

Metatarz and MahaWallet continue to use installed-provider discovery. The
Canton Foundation directory records
[Metatarz's evidence](https://github.com/canton-foundation/wallets/blob/main/wallets/metatarz.yaml)
and [MahaWallet's declaration](https://wallets.canton.foundation/wallet.html?id=mahawallet).
Record the supported network and each PartyLayer approval result before adding
catalog capability claims for those integrations.

## Automated real-environment run, 2026-12-14

An automated run on 2026-12-14 (08:10 to 08:41 UTC) drove real vendor servers and
the official Chrome Web Store extensions, without wallet accounts. It used
`@partylayer/sdk` 0.23.0, a fresh headless Chromium profile per run, and the
generic paths behind the demo's `/debug` toggles next to the bundled adapters.

| Area | Result | Account approval and ledger evidence |
| --- | --- | --- |
| Loop, generic path (`@fivenorth/loop-sdk` 0.18.0 CIP-0103 provider) | Devnet, Testnet and Mainnet each created a real pairing ticket (HTTP 201) at that network's Loop host and showed the QR. Closing Loop's window gave `USER_REJECTED` with no session. Same result as the bundled `LoopAdapter`. | Open |
| Nightly 1.51.54, generic announce path | The announce adapter was selected for `nightly` on Mainnet, and the installed-extension row on Devnet and Testnet. Without a wallet, connect opens no Nightly UI. The bundled `NightlyAdapter` reports "Nightly is not initialized"; the extension no longer has the callback methods it submits with. | Open |

This shows that the generic paths reach the right vendor hosts and that a closed
window ends the attempt cleanly. It does not show a connected session. Approving a
connection, signing, submission outcomes, restore with a live session, and Loop's
typed transfer still need a real account on each network.

## Canton Coin transfer lab

On 2026-12-11, Walley authorized a 0.01 CC Devnet transfer through the local
PartyLayer lab. An independent ledger read confirmed the exact sender,
recipient, issuer and amount, including creation of the recipient's holding.
A second live Devnet run completed with the same outcome. The authenticated
Ledger API returned a different command ID from the one originally sent to
Walley. The lab now reconciles that response using the exact reviewed transfer
inputs, including the factory, input holdings and transfer timestamps. The
Walley browser fixture reproduces the two command IDs and checks that one
wallet submission produces a verified completion.

The transfer lab checks scoped ledger read access before showing the form.
It includes the review reference in the CIP-0056 choice metadata. Confirmation
requires the same update ID, reference, sender, recipient, issuer, amount,
input holding contracts and transfer timestamps. A confirmed transfer also
requires a recipient holding in the ledger result. This rule applies to every
wallet connection path.

The local Devnet, Testnet and Mainnet paths use separate Scan registries and
bind the wallet session to the selected network. Chromium exercises the full
review, simulated approval and ledger confirmation sequence on all three
networks. Testnet and Mainnet live wallet approvals remain unverified in this
run. Compatibility on each wallet and network also depends on the provider
offering the necessary submission and authenticated ledger reads.

## Final live acceptance procedure

For each supported wallet/network, record wallet/runtime version, origin, time,
party and effective network; then test connect approval/rejection, message
signing/rejection, restoration and disconnect. Confirm unsupported operations are
not offered. Do not repeat account login tests already accepted solely because
another code test ran.

For send, obtain a funded test party, a controlled receiver, exact instrument ID
including issuer/admin, decimal-string amount, expiry and a valid command payload.
Preview what will be approved, submit once, then independently read the actual
ledger update and verify the intended sender, receiver, instrument and amount.
A command ID, a hash-shaped string or a resolved Promise is not proof.

For swap, additionally validate the protocol's quote, expiry/slippage, input and
output instruments, disclosures/approvals and final settlement or refund. Confirm
both ledger legs (or the documented protocol lifecycle), not just wallet approval.
Keep uncertain outcomes unknown and reconcile read-only before any explicit retry.

The live results remain in
[release validation](./releasing.md#default-wallet-release-validation). Final
screen-reader and vendor/ledger acceptance are still open; public npm publication
requires a separate final review of the tested package set.
