/**
 * Failure scenarios for the mock CIP-0103 wallet.
 *
 * Every scenario maps to an EXISTING CIP-0103 / JSON-RPC code in the repo's
 * error model (`@partylayer/provider` ProviderRpcError + RPC_ERRORS /
 * JSON_RPC_ERRORS). You can also pass a raw `ProviderRpcError` or a
 * `{ code, message }` pair to model any other failure.
 *
 * Scenario → wallet code → what the SDK reports for a transaction
 * (`submitTransaction`, `prepareExecute`, `requestTransfer`):
 *
 *   userRejected        → 4001   → USER_REJECTED (definite). On
 *                                  `submitTransaction` it is raised at the
 *                                  wallet's approval, before signing.
 *   ledgerRejected      → -32003 → TRANSACTION_REJECTED (definite: it did not
 *                                  commit)
 *   insufficientTraffic → -32003 "Insufficient traffic" → INSUFFICIENT_TRAFFIC
 *                                  (definite)
 *   synchronizerError   → 4901   → SUBMISSION_OUTCOME_UNKNOWN (a disconnect
 *                                  after sending proves nothing)
 *   transactionTimeout  → -32603 → SUBMISSION_OUTCOME_UNKNOWN
 *   outcomeUnknown      → -32002 → SUBMISSION_OUTCOME_UNKNOWN
 *   genericError        → -32603 → SUBMISSION_OUTCOME_UNKNOWN
 *
 * On a method that sends no transaction (`connect`, `signMessage`,
 * `ledgerApi`) the same codes surface as USER_REJECTED, TRANSACTION_REJECTED,
 * INSUFFICIENT_TRAFFIC or TRANSPORT_ERROR. A committed transaction is the
 * default: no scenario.
 */

import {
  ProviderRpcError,
  chainDisconnected,
  internalError,
  resourceUnavailable,
  transactionRejected,
  userRejected,
} from '@partylayer/provider';

/** Built-in named failure scenarios. */
export type MockScenarioName =
  | 'userRejected'
  | 'ledgerRejected'
  | 'insufficientTraffic'
  | 'synchronizerError'
  | 'transactionTimeout'
  | 'outcomeUnknown'
  | 'genericError';

/**
 * A scenario is either a built-in name, a fully-formed `ProviderRpcError`, or
 * a `{ code, message }` pair (which must use an existing numeric code).
 */
export type MockScenario =
  | MockScenarioName
  | ProviderRpcError
  | { code: number; message: string };

const PRESETS: Record<MockScenarioName, () => ProviderRpcError> = {
  userRejected: () => userRejected('User rejected the request'),
  ledgerRejected: () => transactionRejected('The ledger rejected the transaction'),
  insufficientTraffic: () =>
    transactionRejected('Insufficient traffic credits to submit the transaction (AboveTrafficLimit)'),
  synchronizerError: () => chainDisconnected('Synchronizer error'),
  transactionTimeout: () => internalError('Transaction timed out; ledger outcome unknown', { kind: 'timeout' }),
  outcomeUnknown: () => resourceUnavailable('The wallet could not confirm the transaction; it may still commit'),
  genericError: () => internalError('RPC handler error'),
};

/** All built-in scenario names (useful for table-driven tests). */
export const MOCK_SCENARIO_NAMES = Object.keys(PRESETS) as MockScenarioName[];

/** Resolve a `MockScenario` into the `ProviderRpcError` the mock will throw. */
export function scenarioToError(scenario: MockScenario): ProviderRpcError {
  if (scenario instanceof ProviderRpcError) return scenario;
  if (typeof scenario === 'string') return PRESETS[scenario]();
  return new ProviderRpcError(scenario.message, scenario.code);
}
