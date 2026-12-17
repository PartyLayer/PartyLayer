/**
 * CIP-0103 Conformance Test Suite
 *
 * Validates that a Provider implementation conforms to CIP-0103 and its
 * machine-readable definition, openrpc-dapp-api.json (vendored in
 * ../openrpc, version and source in openrpc/README.md):
 * - Interface shape (request, on, emit, removeListener)
 * - All 10 mandatory methods are handled
 * - Every result and every event payload matches its OpenRPC schema
 * - Error responses carry the CIP-0103 codes (4100 before connecting, 4200 or
 *   -32601 for an unknown method), with a numeric code and a message
 * - The transaction lifecycle, when the caller supplies a command to submit
 *
 * "Mandatory" means the specification's synchronous method table, and nothing
 * else. It iterates CIP0103_MANDATORY_METHODS, which is written out explicitly
 * rather than derived from CIP0103_METHODS: this SDK speaks one method the
 * prose table does not list (prepareExecuteAndWait), and that method is
 * DELIBERATELY EXCLUDED here. A vendor running this suite reads its output as a
 * list of their obligations, so an extension of ours appearing in it would tell
 * them the standard requires something it does not. See the comment on
 * CIP0103_MANDATORY_METHODS in @partylayer/core.
 *
 * The lifecycle checks submit a transaction, so they run only with
 * `options.prepareExecuteParams`: a JsPrepareSubmissionRequest (`commands`,
 * optional `commandId`, ...) that the wallet under test can execute. Without
 * one they are reported as skipped, never as passed or failed. A wallet must
 * emit `txChanged` and reach `executed` or `failed`; `signed` is optional, as
 * the specification makes it.
 *
 * This suite can be run against:
 * - PartyLayerProvider (native path)
 * - createProviderBridge() (bridge path)
 * - Any third-party CIP-0103 Provider
 */

import type { CIP0103Provider } from '@partylayer/core';
import { CIP0103_MANDATORY_METHODS, CIP0103_EVENTS } from '@partylayer/core';
import { validateOpenRpc, OPENRPC_DAPP_API_VERSION } from './openrpc-validate';

export { validateOpenRpc, OPENRPC_DAPP_API_VERSION } from './openrpc-validate';

// ─── Types ──────────────────────────────────────────────────────────────────

export interface CIP0103TestResult {
  name: string;
  category: 'interface' | 'method' | 'event' | 'error' | 'lifecycle' | 'schema';
  passed: boolean;
  /** Not run, with the reason in `error`; counted neither as passed nor as failed. */
  skipped?: boolean;
  error?: string;
  details?: Record<string, unknown>;
}

export interface CIP0103ConformanceReport {
  /** Results that ran (skipped ones excluded). */
  total: number;
  passed: number;
  failed: number;
  skipped: number;
  /** The openrpc-dapp-api.json version the schema checks used. */
  openRpcVersion: string;
  results: CIP0103TestResult[];
}

export interface CIP0103ConformanceOptions {
  /**
   * A JsPrepareSubmissionRequest the wallet under test can execute, e.g.
   * `{ commands: [{ CreateCommand: { ... } }], commandId: 'conformance-1' }`.
   * The lifecycle checks submit it once. Omitted: they are skipped.
   */
  prepareExecuteParams?: Record<string, unknown>;
  /** How long to wait for a terminal txChanged after prepareExecute answers (ms). Default 10000. */
  lifecycleTimeoutMs?: number;
  /** The message `signMessage` is asked to sign. Default `partylayer-conformance`. */
  message?: string;
}

/** Event name → its schema in openrpc-dapp-api.json. */
const EVENT_SCHEMAS: Record<string, string> = {
  statusChanged: 'StatusEvent',
  connected: 'StatusEvent',
  accountsChanged: 'accountsChanged',
  txChanged: 'txChanged',
  messageSignature: 'messageSignature',
};

/** Method → its result schema in openrpc-dapp-api.json, for the methods this suite calls successfully. */
const RESULT_SCHEMAS: Record<string, string> = {
  connect: 'connect',
  isConnected: 'isConnected',
  status: 'status',
  getActiveNetwork: 'getActiveNetwork',
  listAccounts: 'listAccounts',
  getPrimaryAccount: 'getPrimaryAccount',
  signMessage: 'signMessage',
  ledgerApi: 'ledgerApi',
  disconnect: 'disconnect',
  prepareExecute: 'prepareExecute',
};

// ─── Runner ─────────────────────────────────────────────────────────────────

export async function runCIP0103ConformanceTests(
  provider: CIP0103Provider,
  options: CIP0103ConformanceOptions = {},
): Promise<CIP0103ConformanceReport> {
  const results: CIP0103TestResult[] = [];
  const message = options.message ?? 'partylayer-conformance';

  // ── Interface shape tests ─────────────────────────────────────────────

  for (const name of ['request', 'on', 'emit', 'removeListener'] as const) {
    results.push({
      name: `Provider has ${name}() method`,
      category: 'interface',
      passed: typeof provider[name] === 'function',
    });
  }

  // Every event payload seen during the run is checked against its schema.
  const seen: Array<{ event: string; payload: unknown }> = [];
  const recorders = Object.keys(EVENT_SCHEMAS).map((event) => {
    const listener = (...args: unknown[]) => seen.push({ event, payload: args[0] });
    provider.on(event, listener);
    return () => provider.removeListener(event, listener);
  });

  const schemaResult = (name: string, schema: string, value: unknown): void => {
    const errors = validateOpenRpc(schema, value);
    results.push({
      name: `${name} matches the OpenRPC schema`,
      category: 'schema',
      passed: errors.length === 0,
      ...(errors.length ? { error: errors.join('; '), details: { value } } : {}),
    });
  };

  const call = async (method: string, params?: unknown): Promise<{ ok: true; value: unknown } | { ok: false; error: unknown }> => {
    try {
      const value = await provider.request(params === undefined ? { method } : { method, params: params as Record<string, unknown> });
      return { ok: true, value };
    } catch (error) {
      return { ok: false, error };
    }
  };

  try {
    // ── Before connecting: answered, or refused with 4100 ───────────────────

    await call('disconnect');
    const before = await call('getPrimaryAccount');
    const beforeError: unknown = before.ok ? undefined : before.error;
    const beforeCode = isNumericCodeError(beforeError) ? beforeError.code : undefined;
    results.push({
      name: 'A method that needs a session answers 4100 (Unauthorized) or 4900 (Disconnected) before connect',
      category: 'error',
      passed: beforeCode === 4100 || beforeCode === 4900,
      ...(before.ok
        ? { error: 'getPrimaryAccount succeeded without a session' }
        : beforeCode === undefined
          ? { error: `Expected a numeric code, got: ${String(beforeError)}` }
          : { details: { code: beforeCode } }),
    });

    const idle = await call('isConnected');
    if (idle.ok) schemaResult('isConnected (before connect)', 'isConnected', idle.value);

    // ── Method presence and result shapes ───────────────────────────────

    const connect = await call('connect');
    const connected = connect.ok && (connect.value as { isConnected?: unknown } | null)?.isConnected === true;
    results.push({
      name: 'connect establishes a session',
      category: 'method',
      passed: connected,
      ...(connected ? {} : { error: connect.ok ? `connect answered ${JSON.stringify(connect.value)}` : String((connect.error as Error)?.message ?? connect.error) }),
    });
    if (connect.ok) schemaResult('connect result', RESULT_SCHEMAS.connect, connect.value);

    const paramsFor: Record<string, unknown> = {
      signMessage: { message },
      ledgerApi: { requestMethod: 'get', resource: '/v2/state/ledger-end' },
    };
    for (const method of CIP0103_MANDATORY_METHODS) {
      if (method === 'connect' || method === 'disconnect' || method === 'prepareExecute') continue;
      const outcome = await call(method, paramsFor[method]);
      if (outcome.ok) {
        results.push({ name: `Method "${method}" is handled`, category: 'method', passed: true });
        schemaResult(`${method} result`, RESULT_SCHEMAS[method] ?? method, outcome.value);
        continue;
      }
      const failure: unknown = outcome.error;
      const valid = isNumericCodeError(failure);
      const code = valid ? failure.code : undefined;
      const unsupported = code === 4200 || code === -32601;
      results.push({
        name: `Method "${method}" is handled`,
        category: 'method',
        passed: valid && !unsupported,
        error: unsupported ? 'A mandatory method cannot be unsupported' : valid
          ? undefined
          : `Expected ProviderRpcError with numeric code, got: ${String(failure)}`,
        details: valid ? { code } : undefined,
      });
    }
    results.push({
      name: 'Method "prepareExecute" is handled',
      category: 'method',
      passed: await prepareExecuteHandled(call),
    });

    // ── Event chaining tests ──────────────────────────────────────────────

    const noopHandler = () => {};
    const onResult = provider.on('statusChanged', noopHandler);
    results.push({
      name: 'on() returns Provider for chaining',
      category: 'event',
      passed: onResult === provider,
      error: onResult === provider ? undefined : 'on() did not return the Provider instance',
    });
    const removeResult = provider.removeListener('statusChanged', noopHandler);
    results.push({
      name: 'removeListener() returns Provider for chaining',
      category: 'event',
      passed: removeResult === provider,
      error: removeResult === provider ? undefined : 'removeListener() did not return the Provider instance',
    });

    // ── Error code validation ─────────────────────────────────────────────

    const unknown = await call('__cip0103_conformance_nonexistent__');
    if (unknown.ok) {
      results.push({
        name: 'Unsupported method returns ProviderRpcError',
        category: 'error',
        passed: false,
        error: 'Expected error for unsupported method, got success',
      });
    } else {
      const failure: unknown = unknown.error;
      const hasNumericCode = isNumericCodeError(failure);
      results.push({
        name: 'Unsupported method returns error with numeric code and a message',
        category: 'error',
        passed: hasNumericCode && typeof failure.message === 'string',
        error: hasNumericCode ? undefined : `Expected numeric code, got: ${String(failure)}`,
        details: hasNumericCode ? { code: failure.code } : undefined,
      });
      if (hasNumericCode) {
        const code = failure.code;
        results.push({
          name: 'Unsupported method uses code 4200 or -32601',
          category: 'error',
          passed: code === 4200 || code === -32601,
          error: code === 4200 || code === -32601 ? undefined : `Expected code 4200 or -32601, got ${code}`,
          details: { code },
        });
      }
    }

    // ── emit() returns boolean ────────────────────────────────────────────

    const emitResult = provider.emit('__cip0103_conformance_test__');
    results.push({
      name: 'emit() returns boolean',
      category: 'interface',
      passed: typeof emitResult === 'boolean',
      error: typeof emitResult === 'boolean' ? undefined : `emit() returned ${typeof emitResult}`,
    });

    // ── Transaction lifecycle ─────────────────────────────────────────────

    await lifecycle(provider, options, results, call, connected);

    // ── disconnect ────────────────────────────────────────────────────────

    const disconnect = await call('disconnect');
    results.push({
      name: 'disconnect returns null',
      category: 'method',
      passed: disconnect.ok && disconnect.value === null,
      ...(disconnect.ok ? (disconnect.value === null ? {} : { error: `disconnect returned ${JSON.stringify(disconnect.value)}` }) : { error: String((disconnect.error as Error)?.message ?? disconnect.error) }),
    });
    // Events a wallet emits for the disconnect arrive asynchronously.
    await new Promise((resolve) => setTimeout(resolve, 0));
  } finally {
    recorders.forEach((stop) => stop());
  }

  // ── Event payload shapes ──────────────────────────────────────────────

  for (const { event, payload } of seen) {
    const errors = validateOpenRpc(EVENT_SCHEMAS[event], payload);
    results.push({
      name: `${event} event payload matches the OpenRPC schema`,
      category: 'schema',
      passed: errors.length === 0,
      ...(errors.length ? { error: errors.join('; '), details: { payload } } : {}),
    });
  }

  const ran = results.filter((r) => !r.skipped);
  const passed = ran.filter((r) => r.passed).length;
  return {
    total: ran.length,
    passed,
    failed: ran.length - passed,
    skipped: results.length - ran.length,
    openRpcVersion: OPENRPC_DAPP_API_VERSION,
    results,
  };
}

/**
 * `prepareExecute` without a command must be refused with a numeric code that
 * is not "unsupported" (typically -32602, invalid params), and must never be
 * executed: the suite does not submit anything unless it was given a command.
 */
async function prepareExecuteHandled(
  call: (method: string, params?: unknown) => Promise<{ ok: true; value: unknown } | { ok: false; error: unknown }>,
): Promise<boolean> {
  const outcome = await call('prepareExecute', {});
  if (outcome.ok) return false;
  return isNumericCodeError(outcome.error) && outcome.error.code !== 4200 && outcome.error.code !== -32601;
}

async function lifecycle(
  provider: CIP0103Provider,
  options: CIP0103ConformanceOptions,
  results: CIP0103TestResult[],
  call: (method: string, params?: unknown) => Promise<{ ok: true; value: unknown } | { ok: false; error: unknown }>,
  connected: boolean,
): Promise<void> {
  if (!options.prepareExecuteParams) {
    results.push({
      name: 'prepareExecute transaction lifecycle',
      category: 'lifecycle',
      passed: false,
      skipped: true,
      error: 'Skipped: pass options.prepareExecuteParams (a command the wallet can execute) to run it',
    });
    return;
  }
  if (!connected) {
    results.push({ name: 'prepareExecute transaction lifecycle', category: 'lifecycle', passed: false, error: 'Wallet connection is required for lifecycle checks' });
    return;
  }
  const events: Array<Record<string, unknown>> = [];
  let settle!: () => void;
  const terminal = new Promise<void>((resolve) => { settle = resolve; });
  const handler = (...args: unknown[]) => {
    const event = args[0] as Record<string, unknown>;
    events.push(event);
    if (event?.status === 'executed' || event?.status === 'failed') settle();
  };
  provider.on(CIP0103_EVENTS.TX_CHANGED, handler);
  try {
    const outcome = await call('prepareExecute', options.prepareExecuteParams);
    results.push({
      name: 'prepareExecute returns null',
      category: 'lifecycle',
      passed: outcome.ok && outcome.value === null,
      ...(outcome.ok ? (outcome.value === null ? {} : { error: `prepareExecute returned ${JSON.stringify(outcome.value)}` }) : { error: String((outcome.error as Error)?.message ?? outcome.error) }),
    });
    let timer: ReturnType<typeof setTimeout> | undefined;
    await Promise.race([terminal, new Promise<void>((resolve) => { timer = setTimeout(resolve, options.lifecycleTimeoutMs ?? 10_000); })]);
    clearTimeout(timer);
    results.push({
      name: 'prepareExecute emits txChanged',
      category: 'lifecycle',
      passed: events.length > 0,
      error: events.length === 0 ? 'No txChanged events emitted' : undefined,
    });
    const terminalEvent = events.find((e) => e?.status === 'executed' || e?.status === 'failed');
    results.push({
      name: 'prepareExecute reaches a terminal txChanged (executed or failed)',
      category: 'lifecycle',
      passed: !!terminalEvent,
    });
    const ids = new Set(events.map((e) => e?.commandId));
    results.push({
      name: 'every txChanged of the submission names one commandId',
      category: 'lifecycle',
      passed: events.length > 0 && ids.size === 1 && typeof [...ids][0] === 'string',
      details: { commandIds: [...ids] },
    });
    const requested = options.prepareExecuteParams.commandId;
    if (typeof requested === 'string') {
      results.push({
        name: 'txChanged uses the requested commandId',
        category: 'lifecycle',
        passed: events.length > 0 && events.every((e) => e?.commandId === requested),
      });
    }
    const order = events.map((e) => e?.status);
    const rank: Record<string, number> = { pending: 0, signed: 1, executed: 2, failed: 2 };
    results.push({
      name: 'txChanged statuses follow pending → signed → executed | failed',
      category: 'lifecycle',
      passed: order.every((status, i) => i === 0 || (rank[String(status)] ?? -1) >= (rank[String(order[i - 1])] ?? 99)),
      details: { order },
    });
  } finally {
    provider.removeListener(CIP0103_EVENTS.TX_CHANGED, handler);
  }
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function isNumericCodeError(err: unknown): err is { code: number; message?: unknown } {
  if (typeof err !== 'object' || err === null) return false;
  return typeof (err as Record<string, unknown>).code === 'number';
}

// ─── Formatting ─────────────────────────────────────────────────────────────

export function formatCIP0103Report(report: CIP0103ConformanceReport): string {
  const lines: string[] = [];
  lines.push(`CIP-0103 Conformance Report (openrpc-dapp-api.json ${report.openRpcVersion})`);
  lines.push(`${'='.repeat(40)}`);
  lines.push(`Total: ${report.total} | Passed: ${report.passed} | Failed: ${report.failed} | Skipped: ${report.skipped}`);
  lines.push('');
  const categories = ['interface', 'method', 'schema', 'event', 'error', 'lifecycle'] as const;
  for (const cat of categories) {
    const catResults = report.results.filter((r) => r.category === cat);
    if (catResults.length === 0) continue;
    lines.push(`[${cat.toUpperCase()}]`);
    for (const r of catResults) {
      const icon = r.skipped ? '-' : r.passed ? '✓' : '✗';
      lines.push(`  ${icon} ${r.name}`);
      if (r.error) lines.push(`    Error: ${r.error}`);
    }
    lines.push('');
  }
  return lines.join('\n');
}
