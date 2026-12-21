# Error Codes Reference

**References:**
- [Wallet Integration Guide](https://docs.digitalasset.com/integrate/devnet/index.html)

All errors extend `PartyLayerError` and have a stable `code` property for programmatic handling and UI messages.

## Error Codes

| Code | Class | Description | UX Message |
|------|-------|-------------|------------|
| `WALLET_NOT_FOUND` | `WalletNotFoundError` | No wallet with this id is known (not in registry, no adapter registered) | "Wallet not found. Please check the wallet ID." |
| `ADAPTER_NOT_REGISTERED` | `AdapterNotRegisteredError` | A popup/remote (discovery-adapter) wallet was selected but the app registered no matching provider adapter | "This wallet needs additional setup by the app." |
| `WALLET_NOT_INSTALLED` | `WalletNotInstalledError` | Wallet extension/SDK not installed. An extension that announced on the page but does not answer is not reported this way: it is `TIMEOUT`. Also `connect()` without a `walletId` when no wallet is installed on the page (`details.reason: 'no_installed_wallet'`): it never picks an uninstalled or popup wallet on its own, so pass a `walletId` from `listWallets()` or show a picker | "Please install [Wallet Name] to continue." |
| `USER_REJECTED` | `UserRejectedError` | User rejected the operation. Also a connect that a newer connect or a `disconnect()` replaced (`details.reason: 'superseded'`, no `error` event). A connect cancelled through its `signal` with a newer connect started right after it (a hook switching wallets) also emits no `error` event | "Operation cancelled by user." |
| `ORIGIN_NOT_ALLOWED` | `OriginNotAllowedError` | Origin not in allowlist | "This origin is not allowed to connect." |
| `SESSION_EXPIRED` | `SessionExpiredError` | Session has expired, or no wallet is connected (`details.reason: 'no_active_session'`). A wallet refusing a sign, submit or transfer call with 4100 also ends the session (`session:expired`) and releases the wallet's connection. A `ledgerApi` 4100 is a scope refusal: the error keeps `details.walletRpcCode: 4100` and the session stays | "Session expired. Please reconnect." |
| `CAPABILITY_NOT_SUPPORTED` | `CapabilityNotSupportedError` | Wallet doesn't support capability | "This wallet doesn't support [capability]." |
| `TRANSPORT_ERROR` | `TransportError` | Communication error with wallet, before a transaction reached it | "Failed to communicate with wallet. Please try again." |
| `TRANSACTION_REJECTED` | `TransactionRejectedError` | The wallet or the ledger definitively rejected a transaction that reached it: CIP-0103 `-32003`, or the wallet's explicit failed or rejected result (`details.transactionStatus`, `details.rpcCode`). It did not commit, and PartyLayer never submits it again on its own. A `-32003` that names exhausted traffic is `INSUFFICIENT_TRAFFIC` instead. A `-32003` after the wallet reported the command signed or committed is `SUBMISSION_OUTCOME_UNKNOWN` | "The transaction was rejected and did not go through. Review it before sending a new one." |
| `INVALID_REQUEST` | `InvalidRequestError` | The app's request was invalid and refused before anything reached a wallet, for example a transfer `amount` given as a number instead of a decimal string. Nothing was sent (`details.submitted: false`) | "This request is invalid." Fix the request in code; the user cannot. |
| `WALLET_REFUSED` | `WalletRefusedError` | The wallet refused the request for a reason of its own, not the user declining a prompt (`details.originalMessage` keeps its words) | "The wallet refused the request: [reason]." |
| `POPUP_BLOCKED` | `PopupBlockedError` | The browser blocked the wallet's approval window. Nobody saw a prompt | "Your browser blocked the wallet window. Click to try again." |
| `SUBMISSION_OUTCOME_UNKNOWN` | `SubmissionOutcomeUnknownError` | A transaction request reached the wallet and its outcome is not known: a timeout, a network drop, a disconnect or an internal error after the request was sent, or a refusal after the wallet reported the command signed or committed (also when the wallet chose the command id: a request without one, or a typed transfer). After a reported commit even a -32003 is unknown, with `details.updateId`. `-32002` on `asProvider()` | "Your transaction may still go through. Check its status in your wallet or on the ledger." Never resubmit it under a new command id. |
| `REGISTRY_FETCH_FAILED` | `RegistryFetchFailedError` | Failed to fetch registry | "Failed to load wallet registry. Using cached version." |
| `REGISTRY_VERIFICATION_FAILED` | `RegistryVerificationFailedError` | Registry signature invalid | "Registry verification failed. Using cached version." |
| `REGISTRY_SCHEMA_INVALID` | `RegistrySchemaInvalidError` | Registry schema invalid | "Invalid registry format. Using cached version." |
| `INTERNAL_ERROR` | `InternalError` | Internal SDK error | "An unexpected error occurred. Please try again." |
| `NETWORK_MISMATCH` | `NetworkMismatchError` | Wallet is on a different network than the dApp requires | "Your wallet is on the wrong network. Switch it, then reconnect." |
| `TIMEOUT` | `TimeoutError` | Operation timed out (on `submitTransaction` and `requestTransfer`, a timeout after the request was sent is `SUBMISSION_OUTCOME_UNKNOWN` instead). A connect to an extension that announced but did not answer within 5 seconds is `TIMEOUT` with `details.reason: 'extension_not_responding'`: ask the user to open the extension and try again | "Operation timed out. Please try again." |
| `INSUFFICIENT_TRAFFIC` | `InsufficientTrafficError` | Submission rejected because the member's traffic allowance (base rate plus purchased extra) is exhausted. From a wallet's `-32003` it is definite (`details.transactionStatus: 'failed'`) | "Not enough traffic to submit. Top up traffic, then try again." |
| `RATE_LIMITED` | `RateLimitedError` | The wallet's ledger proxy refused a `ledgerApi` read because it received too many requests: CIP-0103 `-32005` ("limit exceeded"), or an HTTP 429 the wallet's SDK names in its message (`details.rpcCode`, `details.httpStatus`). Nothing was read or written and the session stays. PartyLayer never retries it on its own; `retryable` is `true`. Only reads report it: a `-32005` on a submission keeps the submission's own outcome. On `asProvider()` the read keeps the wallet's own JSON-RPC error (5N Loop: `-32005`), as the reference CIP-0103 SDK does | "Too many requests to the wallet. Please wait a moment." Read again later; do not poll. |
| `SYNCHRONIZER_ERROR` | `SynchronizerError` | A synchronizer level condition the kit surfaces directly, for example a submission whose disclosed contracts span more than one synchronizer, or a synchronizer the app routes to being unavailable. Kit level and additive, with no CIP-0103 wire mapping | "A synchronizer is unavailable. Please retry, or switch synchronizer if your app supports it." |

## Synchronizer failures: a kit level code, dApp observed routing stays yours

The kit provides one additive, kit level code for the synchronizer conditions it
surfaces itself: `SYNCHRONIZER_ERROR` (`SynchronizerError`). It has no CIP-0103 wire
mapping, because CIP-0103 defines no dedicated synchronizer code, so it never modifies
CIP-0103 semantics. Use it to classify a synchronizer level failure the kit raises, for
example a combined disclosure set that spans more than one synchronizer.

Canton routing failures observed through the dApp's own ledger and registry calls do
NOT get this code, on purpose. Failures such as `NO_COMMON_DOMAIN`,
`NOT_CONNECTED_TO_ALL_CONTRACT_DOMAINS`, and `UNKNOWN_CONTRACT_DOMAINS`, and the token
standard registry's `409` for a contract that is mid reassignment, surface inside the
dApp's own ledger and registry calls. That is because the CIP-0056 token standard hooks
are Model 2: the dApp performs its own reads and submissions with its own fetchers, so
it observes these failures directly and maps them itself.

For the one case the kit can help with ahead of time, use `assertSingleSynchronizer`
from `@partylayer/react/query` as a preventive check on a combined disclosure set before
building a submission. It deliberately throws a plain `Error`, not a `PartyLayerError`,
because that module is framework free and imports nothing.

## Error Handling

```typescript
import {
  PartyLayerError,
  WalletNotFoundError,
  UserRejectedError,
  CapabilityNotSupportedError,
} from '@partylayer/sdk';

try {
  await client.connect();
} catch (error) {
  if (error instanceof WalletNotFoundError) {
    // Show wallet not found message
  } else if (error instanceof UserRejectedError) {
    // User cancelled - don't show error, just return
    return;
  } else if (error instanceof CapabilityNotSupportedError) {
    // Show capability not supported message
  } else if (error instanceof PartyLayerError) {
    // Generic handling: `code` is stable, see the table above
    console.error('Error:', error.code, error.message);
  } else {
    throw error; // not a PartyLayer error
  }
}
```

## Error Properties

All errors have:
- `code`: Stable error code (string literal)
- `message`: Human-readable message
- `details`: Additional context (walletId, phase, etc.)
- `isOperational`: Whether error is user-actionable
- `toJSON()`: Serialize for telemetry/logging
