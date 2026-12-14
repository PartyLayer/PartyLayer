'use client';

import { useState, useEffect, useCallback } from 'react';
import { PartyLayerProvider, usePartyLayer, useRegistryStatus } from '@partylayer/react';
import { createPartyLayer } from '@partylayer/sdk';
import { describeAdapter } from '../../lib/adapter-path';
import type { PartyLayerClient, PartyLayerEvent } from '@partylayer/sdk';
import { ConsoleAdapter } from '@partylayer/adapter-console';
import { LoopAdapter } from '@partylayer/adapter-loop';
import {
  discoverInjectedProviders,
  isCIP0103Provider,
  type DiscoveredProvider,
} from '@partylayer/provider';

// ─── CIP-0103 Discovery Panel ─────────────────────────────────────────────

interface ProviderProbeResult {
  id: string;
  source: string;
  hasRequest: boolean;
  hasOn: boolean;
  hasEmit: boolean;
  hasRemoveListener: boolean;
  statusResult?: unknown;
  statusError?: string;
}

function DiscoveryPanel() {
  const [discovered, setDiscovered] = useState<DiscoveredProvider[]>([]);
  const [probeResults, setProbeResults] = useState<ProviderProbeResult[]>([]);
  const [windowScan, setWindowScan] = useState<Record<string, string>>({});
  const [isProbing, setIsProbing] = useState(false);
  const [lastScanTime, setLastScanTime] = useState<string | null>(null);

  const scanWindow = useCallback(() => {
    if (typeof window === 'undefined') return;

    const win = window as unknown as Record<string, unknown>;
    const paths = ['canton', 'cantonWallet', 'consoleWallet', 'splice', 'spliceWallet', 'ethereum'];
    const scan: Record<string, string> = {};

    for (const path of paths) {
      const val = win[path];
      if (val === undefined) {
        scan[`window.${path}`] = 'undefined';
      } else if (val === null) {
        scan[`window.${path}`] = 'null';
      } else if (typeof val === 'object') {
        const keys = Object.keys(val as Record<string, unknown>);
        const isCIP = isCIP0103Provider(val);
        if (isCIP) {
          scan[`window.${path}`] = `CIP-0103 Provider (direct)`;
        } else if (keys.length > 0) {
          scan[`window.${path}`] = `Namespace { ${keys.join(', ')} }`;
          // Scan sub-keys
          for (const key of keys) {
            const sub = (val as Record<string, unknown>)[key];
            if (sub && typeof sub === 'object') {
              const subIsCIP = isCIP0103Provider(sub);
              scan[`window.${path}.${key}`] = subIsCIP
                ? 'CIP-0103 Provider'
                : `Object (not CIP-0103)`;
            } else {
              scan[`window.${path}.${key}`] = `${typeof sub}`;
            }
          }
        } else {
          scan[`window.${path}`] = 'Empty object {}';
        }
      } else {
        scan[`window.${path}`] = `${typeof val} (not a provider)`;
      }
    }

    setWindowScan(scan);
    setLastScanTime(new Date().toLocaleTimeString());
  }, []);

  const runDiscovery = useCallback(() => {
    const providers = discoverInjectedProviders();
    setDiscovered(providers);
    scanWindow();
    return providers;
  }, [scanWindow]);

  const probeProviders = useCallback(async (providers: DiscoveredProvider[]) => {
    setIsProbing(true);
    const results: ProviderProbeResult[] = [];

    for (const p of providers) {
      const result: ProviderProbeResult = {
        id: p.id,
        source: p.source,
        hasRequest: typeof p.provider.request === 'function',
        hasOn: typeof p.provider.on === 'function',
        hasEmit: typeof p.provider.emit === 'function',
        hasRemoveListener: typeof p.provider.removeListener === 'function',
      };

      // Try calling status() to see if the provider is functional
      try {
        const statusResult = await p.provider.request({ method: 'status' });
        result.statusResult = statusResult;
      } catch (err: unknown) {
        result.statusError = err instanceof Error ? err.message : String(err);
        if (typeof err === 'object' && err !== null && 'code' in err) {
          result.statusError += ` (code: ${(err as { code: number }).code})`;
        }
      }

      results.push(result);
    }

    setProbeResults(results);
    setIsProbing(false);
  }, []);

  // Auto-scan on mount + periodic rescan
  useEffect(() => {
    // Initial scan after a small delay (extensions may inject late)
    const initialTimer = setTimeout(() => {
      runDiscovery();
    }, 500);

    // Rescan every 3 seconds for late-injecting extensions
    const interval = setInterval(() => {
      runDiscovery();
    }, 3000);

    return () => {
      clearTimeout(initialTimer);
      clearInterval(interval);
    };
  }, [runDiscovery]);

  const handleProbe = () => {
    const providers = runDiscovery();
    void probeProviders(providers);
  };

  return (
    <div style={{ marginTop: '24px' }}>
      <h2>CIP-0103 Wallet Discovery</h2>
      <p style={{ fontSize: '12px', color: '#666', marginBottom: '12px' }}>
        Scans <code>window.canton.*</code>, <code>window.consoleWallet</code>,{' '}
        <code>window.cantonWallet</code>, <code>window.splice</code> for CIP-0103 Providers.
        {lastScanTime && <> Last scan: {lastScanTime}</>}
      </p>

      <div style={{ display: 'flex', gap: '8px', marginBottom: '16px' }}>
        <button
          onClick={() => runDiscovery()}
          style={{
            padding: '8px 16px',
            backgroundColor: '#2196f3',
            color: 'white',
            border: 'none',
            borderRadius: '4px',
            cursor: 'pointer',
          }}
        >
          Scan Now
        </button>
        <button
          onClick={handleProbe}
          disabled={isProbing}
          style={{
            padding: '8px 16px',
            backgroundColor: '#ff9800',
            color: 'white',
            border: 'none',
            borderRadius: '4px',
            cursor: 'pointer',
            opacity: isProbing ? 0.6 : 1,
          }}
        >
          {isProbing ? 'Probing...' : 'Scan + Probe (call status())'}
        </button>
      </div>

      {/* Window Property Scan */}
      <div style={{ marginBottom: '16px' }}>
        <h3 style={{ fontSize: '14px', marginBottom: '8px' }}>Window Properties</h3>
        <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
          <thead>
            <tr style={{ borderBottom: '2px solid #333', textAlign: 'left' }}>
              <th style={{ padding: '6px 8px' }}>Path</th>
              <th style={{ padding: '6px 8px' }}>Value</th>
            </tr>
          </thead>
          <tbody>
            {Object.entries(windowScan).map(([path, value]) => (
              <tr
                key={path}
                style={{
                  borderBottom: '1px solid #eee',
                  backgroundColor: value.includes('CIP-0103') ? '#e8f5e9' : 'transparent',
                }}
              >
                <td style={{ padding: '6px 8px', fontFamily: 'monospace' }}>{path}</td>
                <td
                  style={{
                    padding: '6px 8px',
                    color: value === 'undefined' ? '#999' : value.includes('CIP-0103') ? '#2e7d32' : '#333',
                    fontWeight: value.includes('CIP-0103') ? 'bold' : 'normal',
                  }}
                >
                  {value}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Discovered Providers */}
      <div style={{ marginBottom: '16px' }}>
        <h3 style={{ fontSize: '14px', marginBottom: '8px' }}>
          Discovered Providers ({discovered.length})
        </h3>
        {discovered.length === 0 ? (
          <div
            style={{
              padding: '16px',
              backgroundColor: '#fff3e0',
              borderRadius: '4px',
              border: '1px solid #ffcc80',
              fontSize: '13px',
            }}
          >
            <strong>No CIP-0103 providers found.</strong>
            <br />
            Install a Canton wallet extension (e.g. Console Wallet) or check if a wallet injects at{' '}
            <code>window.canton.*</code>.
          </div>
        ) : (
          <table style={{ width: '100%', borderCollapse: 'collapse', fontSize: '13px' }}>
            <thead>
              <tr style={{ borderBottom: '2px solid #333', textAlign: 'left' }}>
                <th style={{ padding: '6px 8px' }}>ID</th>
                <th style={{ padding: '6px 8px' }}>Source</th>
                <th style={{ padding: '6px 8px' }}>Interface</th>
                <th style={{ padding: '6px 8px' }}>Status Probe</th>
              </tr>
            </thead>
            <tbody>
              {discovered.map((p) => {
                const probe = probeResults.find((r) => r.id === p.id);
                return (
                  <tr key={p.id} style={{ borderBottom: '1px solid #eee' }}>
                    <td style={{ padding: '6px 8px', fontFamily: 'monospace', fontWeight: 'bold' }}>
                      {p.id}
                    </td>
                    <td style={{ padding: '6px 8px' }}>{p.source}</td>
                    <td style={{ padding: '6px 8px', fontFamily: 'monospace', fontSize: '11px' }}>
                      {probe ? (
                        <>
                          request: {probe.hasRequest ? 'Y' : 'N'} | on: {probe.hasOn ? 'Y' : 'N'} |
                          emit: {probe.hasEmit ? 'Y' : 'N'} | removeListener:{' '}
                          {probe.hasRemoveListener ? 'Y' : 'N'}
                        </>
                      ) : (
                        'Click Probe'
                      )}
                    </td>
                    <td style={{ padding: '6px 8px', fontSize: '11px' }}>
                      {probe?.statusResult ? (
                        <pre style={{ margin: 0, maxWidth: '300px', overflow: 'auto' }}>
                          {JSON.stringify(probe.statusResult, null, 2)}
                        </pre>
                      ) : probe?.statusError ? (
                        <span style={{ color: '#d32f2f' }}>{probe.statusError}</span>
                      ) : (
                        <span style={{ color: '#999' }}>-</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

// ─── Debug-only experiment: Loop on the generic CIP-0103 path ─────────────
//
// NOT a supported configuration and NOT how apps should build a client. With
// the toggle on, this page's client leaves out the bundled LoopAdapter and
// overrides the registry's `loop` entry to the discovery path, so Loop runs
// through the SDK's hosted profile over Loop's own CIP-0103 provider. It
// exists so that path can be tried live on Devnet before the default changes.
// The client internals it touches are private and may change without notice.

const LOOP_GENERIC_KEY = 'partylayer:debug:loop-generic';

/** Loop's own default wallet origins (pinned against the vendor SDK by an SDK test). */
const LOOP_HOSTS = {
  devnet: 'https://wallet.devnet.looptech.io',
  testnet: 'https://wallet.testnet.looptech.io',
  mainnet: 'https://wallet.looptech.io',
};

function loopGenericEnabled(): boolean {
  try {
    return window.localStorage.getItem(LOOP_GENERIC_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Before `initialize()`: drop the eagerly registered LoopAdapter and serve a
 * registry whose `loop` entry routes through the discovery path, so the
 * client's registry loader builds the hosted Loop profile instead.
 */
function routeLoopThroughDiscovery(client: PartyLayerClient): void {
  const internal = client as unknown as { adapters: Map<string, unknown> };
  internal.adapters.delete('loop');
  const registryClient = client.registryClient;
  const getRegistry = registryClient.getRegistry.bind(registryClient);
  registryClient.getRegistry = (async (...args: Parameters<typeof getRegistry>) => {
    const registry = await getRegistry(...args);
    return {
      ...registry,
      wallets: registry.wallets.map((entry) => entry.id !== 'loop' ? entry : {
        ...entry,
        capabilities: { ...entry.capabilities, ledgerApi: true, events: true },
        adapter: {
          type: '@fivenorth/loop-sdk',
          transport: 'discovery-adapter',
          config: { providerId: 'loop', ledgerApi: true },
          networkHosts: LOOP_HOSTS,
        },
      }),
    } as typeof registry;
  }) as typeof registryClient.getRegistry;
}

function LoopGenericPanel({ enabled }: { enabled: boolean }) {
  const client = usePartyLayer();
  const [output, setOutput] = useState<string>('');
  const [transfer, setTransfer] = useState({ receiver: '', amount: '1', id: 'Amulet', admin: '' });

  const run = (label: string, action: () => Promise<unknown>) => {
    setOutput(`${label}: running...`);
    action().then(
      (result) => setOutput(`${label}: ${JSON.stringify(result, null, 2)}`),
      (error: unknown) => {
        const e = error as { code?: unknown; message?: unknown; details?: unknown };
        setOutput(`${label} failed: ${JSON.stringify({ code: e?.code, message: e?.message, details: e?.details }, null, 2)}`);
      },
    );
  };

  const toggle = () => {
    try {
      if (enabled) window.localStorage.removeItem(LOOP_GENERIC_KEY);
      else window.localStorage.setItem(LOOP_GENERIC_KEY, '1');
    } catch { /* Storage unavailable. */ }
    // Loop initializes once per page: switching paths needs a fresh page.
    window.location.reload();
  };

  const button = { padding: '6px 12px', marginRight: '8px', marginBottom: '8px', cursor: 'pointer' };
  return (
    <div style={{ marginTop: '24px', padding: '12px', border: '2px dashed #d32f2f', borderRadius: '4px' }}>
      <h2>Debug experiment: Loop on the generic CIP-0103 path</h2>
      <p style={{ fontSize: '13px' }}>
        Debug only. Not a supported setup. When on, this page drives Loop through the SDK&apos;s hosted
        profile over Loop&apos;s own CIP-0103 provider instead of the bundled LoopAdapter. It affects only this
        page&apos;s client. Loop initializes once per page, so while it is on, other pages opened in this tab without a
        reload refuse Loop with a clear error. Toggling reloads the page.
      </p>
      <label style={{ display: 'block', marginBottom: '12px' }}>
        <input type="checkbox" checked={enabled} onChange={toggle} /> Route Loop through the generic discovery path
      </label>
      {enabled && (
        <div>
          <button style={button} onClick={() => run('connect', () => client.connect({ walletId: 'loop' as never }))}>Connect Loop</button>
          <button style={button} onClick={() => run('session', () => client.getActiveSession())}>Session</button>
          <button style={button} onClick={() => run('signMessage', () => client.signMessage({ message: `PartyLayer debug ${new Date().toISOString()}` }))}>Sign message</button>
          <button style={button} onClick={() => run('ledgerApi', () => client.ledgerApi({ requestMethod: 'GET', resource: '/v2/state/ledger-end' }))}>Ledger end</button>
          <button style={button} onClick={() => run('disconnect', () => client.disconnect())}>Disconnect</button>
          <div style={{ marginTop: '8px' }}>
            {(['receiver', 'amount', 'id', 'admin'] as const).map((field) => (
              <input
                key={field}
                placeholder={field === 'id' ? 'instrument id' : field === 'admin' ? 'instrument admin party' : field}
                value={transfer[field]}
                onChange={(event) => setTransfer({ ...transfer, [field]: event.target.value })}
                style={{ marginRight: '8px', marginBottom: '8px', padding: '4px' }}
              />
            ))}
            <button
              style={button}
              onClick={() => run('requestTransfer', () => client.requestTransfer({
                receiver: transfer.receiver, amount: transfer.amount,
                instrumentId: { id: transfer.id, admin: transfer.admin },
              }))}
            >
              Request transfer
            </button>
          </div>
          <pre style={{ fontSize: '12px', background: '#f8f9fa', padding: '8px', whiteSpace: 'pre-wrap' }}>{output}</pre>
        </div>
      )}
    </div>
  );
}

// ─── Debug-only experiment: Console mobile on the generic CIP-0103 path ────
//
// NOT a supported configuration and NOT how apps should build a client. With
// the toggle on, this page's client gets a `console-mobile` registry entry (the
// discovery entry proposed for the registry, which no published channel lists
// yet), so Console's mobile app connects over its QR / deep-link relay through
// the SDK's hosted Console mobile profile. The bundled ConsoleAdapter is left
// out: its Console SDK copy shares the relay's storage and QR element and
// cannot run on the same page. Console's extension stays reachable through the
// registry's `console` entry. It exists so the relay can be tried live with a
// phone before the entry is published. The client internals it touches are
// private and may change without notice.

const CONSOLE_MOBILE_KEY = 'partylayer:debug:console-mobile';
/** Console's relay origin (pinned against the vendor SDK by an SDK test). */
const CONSOLE_RELAY_HOST = 'https://consolewallet.io';

function consoleMobileEnabled(): boolean {
  try {
    return window.localStorage.getItem(CONSOLE_MOBILE_KEY) === '1';
  } catch {
    return false;
  }
}

/** Before `initialize()`: serve a registry that also lists the `console-mobile` discovery entry. */
function addConsoleMobileEntry(client: PartyLayerClient): void {
  const registryClient = client.registryClient;
  const getRegistry = registryClient.getRegistry.bind(registryClient);
  registryClient.getRegistry = (async (...args: Parameters<typeof getRegistry>) => {
    const registry = await getRegistry(...args);
    if (registry.wallets.some((entry) => entry.id === 'console-mobile')) return registry;
    const entry = {
      id: 'console-mobile',
      name: 'Console Wallet (mobile)',
      description: 'Console Wallet mobile app via QR code or deep link',
      homepage: 'https://consolewallet.io',
      icon: 'https://registry.partylayer.xyz/wallets/console.png',
      supportedNetworks: ['devnet', 'testnet', 'mainnet'],
      capabilities: {
        signMessage: true, signTransaction: false, submitTransaction: true, transactionStatus: true,
        switchNetwork: false, multiParty: false, ledgerApi: true, events: true, mobileConnect: true,
      },
      adapter: {
        type: '@console-wallet/dapp-sdk',
        transport: 'discovery-adapter',
        config: { providerId: 'console-mobile', ledgerApi: true },
        networkHosts: { devnet: CONSOLE_RELAY_HOST, testnet: CONSOLE_RELAY_HOST, mainnet: CONSOLE_RELAY_HOST },
      },
      connect: ['relay'],
      installation: { remote: true },
    };
    return { ...registry, wallets: [...registry.wallets, entry] } as typeof registry;
  }) as typeof registryClient.getRegistry;
}

const COMMAND_TEMPLATE = JSON.stringify({
  commands: [],
  commandId: '',
  actAs: ['<your party id>'],
  readAs: [],
  disclosedContracts: [],
}, null, 2);

function ConsoleMobilePanel({ enabled }: { enabled: boolean }) {
  const client = usePartyLayer();
  const [output, setOutput] = useState<string>('');
  const [command, setCommand] = useState<string>(COMMAND_TEMPLATE);

  const run = (label: string, action: () => Promise<unknown>) => {
    const started = Date.now();
    setOutput(`${label}: running...`);
    action().then(
      (result) => setOutput(`${label} (${Date.now() - started} ms): ${JSON.stringify(result, null, 2)}`),
      (error: unknown) => {
        const e = error as { code?: unknown; message?: unknown; details?: unknown };
        setOutput(`${label} failed (${Date.now() - started} ms): ${JSON.stringify({ code: e?.code, message: e?.message, details: e?.details }, null, 2)}`);
      },
    );
  };

  const toggle = () => {
    try {
      if (enabled) window.localStorage.removeItem(CONSOLE_MOBILE_KEY);
      else window.localStorage.setItem(CONSOLE_MOBILE_KEY, '1');
    } catch { /* Storage unavailable. */ }
    // The Console SDK copy this page loads is fixed for the page's lifetime.
    window.location.reload();
  };

  const ledgerPost = async () => {
    const session = await client.getActiveSession();
    if (!session) throw new Error('Connect first');
    const end = JSON.parse((await client.ledgerApi({ requestMethod: 'GET', resource: '/v2/state/ledger-end' })).response) as { offset?: number };
    return client.ledgerApi({
      requestMethod: 'POST',
      resource: '/v2/state/active-contracts',
      body: { filter: { filtersByParty: { [String(session.partyId)]: {} } }, verbose: false, activeAtOffset: end.offset ?? 0 },
    });
  };

  const submit = () => {
    const signedTx = JSON.parse(command) as Record<string, unknown>;
    // Each press is a new command unless a command id is given on purpose.
    if (typeof signedTx.commandId !== 'string' || !signedTx.commandId) signedTx.commandId = crypto.randomUUID();
    return client.submitTransaction({ signedTx });
  };

  const button = { padding: '6px 12px', marginRight: '8px', marginBottom: '8px', cursor: 'pointer' };
  return (
    <div style={{ marginTop: '24px', padding: '12px', border: '2px dashed #d32f2f', borderRadius: '4px' }}>
      <h2>Debug experiment: Console mobile (QR / deep link) on the generic CIP-0103 path</h2>
      <p style={{ fontSize: '13px' }}>
        Debug only. Not a supported setup. When on, this page&apos;s client lists &quot;Console Wallet (mobile)&quot;
        from a registry entry that no published channel has yet, and connects Console&apos;s mobile app over its
        relay through the SDK&apos;s hosted profile. It affects only this page&apos;s client, which then leaves out the
        bundled ConsoleAdapter (the two cannot share a page). Toggling reloads the page.
      </p>
      <label style={{ display: 'block', marginBottom: '12px' }}>
        <input type="checkbox" checked={enabled} onChange={toggle} /> Add Console mobile through the generic discovery path
      </label>
      {enabled && (
        <div>
          <button style={button} onClick={() => run('connect', () => client.connect({ walletId: 'console-mobile' as never }))}>Connect Console mobile</button>
          <button style={button} onClick={() => run('session', () => client.getActiveSession())}>Session</button>
          <button style={button} onClick={() => run('signMessage', () => client.signMessage({ message: `PartyLayer debug ${new Date().toISOString()}` }))}>Sign message</button>
          <button style={button} onClick={() => run('ledgerApi GET', () => client.ledgerApi({ requestMethod: 'GET', resource: '/v2/state/ledger-end' }))}>Ledger end (GET)</button>
          <button style={button} onClick={() => run('ledgerApi POST', ledgerPost)}>Active contracts (POST)</button>
          <button style={button} onClick={() => run('disconnect', () => client.disconnect())}>Disconnect</button>
          <div style={{ marginTop: '8px' }}>
            <textarea
              value={command}
              onChange={(event) => setCommand(event.target.value)}
              rows={8}
              style={{ width: '100%', fontFamily: 'monospace', fontSize: '12px' }}
            />
            <button style={button} onClick={() => run('submitTransaction', async () => submit())}>
              Submit (prepareExecuteAndWait)
            </button>
          </div>
          <pre style={{ fontSize: '12px', background: '#f8f9fa', padding: '8px', whiteSpace: 'pre-wrap' }}>{output}</pre>
        </div>
      )}
    </div>
  );
}

// ─── Debug-only experiment: Nightly on the generic CIP-0103 announce path ───
//
// NOT a supported configuration and NOT how apps should build a client. With
// the toggle on, this page's client leaves out the bundled NightlyAdapter and
// overrides the registry's `nightly` entry with the announce entry proposed for
// the registry (not published yet), so the Nightly extension is driven through
// the SDK's generic announce adapter over its own `nightly` announce target. It
// exists so that path can be tried live before the default changes. The
// client internals it touches are private and may change without notice.

const NIGHTLY_GENERIC_KEY = 'partylayer:debug:nightly-generic';

/**
 * The proposed `nightly` registry entry. Nightly's Canton provider reports
 * `canton:mainnet` only (or `canton:local`), so it lists Mainnet only.
 */
const PROPOSED_NIGHTLY_ENTRY = {
  id: 'nightly',
  name: 'Nightly',
  description: 'Nightly Multichain Wallet for Canton Network',
  homepage: 'https://nightly.app',
  icon: 'https://registry.partylayer.xyz/wallets/nightly.png',
  supportedNetworks: ['mainnet'],
  capabilities: {
    signMessage: true, signTransaction: false, submitTransaction: true, transactionStatus: true,
    switchNetwork: false, multiParty: false, ledgerApi: true, events: true,
  },
  adapter: {
    type: 'nightly-announce',
    transport: 'announce',
    config: { restore: true, metadata: true, ledgerApi: true, announceChannel: true, pushedFailureNotFinal: true },
  },
  installation: { windowProperty: 'nightly', extensionId: 'fiikommddbeccaoicoejoniammnalkfa' },
  sdkVersion: '>=0.1.0',
  providerDetection: {
    transport: 'window.canton',
    matchers: [{ field: 'provider.id', match: 'exact', values: ['nightly'] }],
  },
  cip0103: {
    native: true,
    evidence: 'https://github.com/nightly-labs/canton-web3-template',
    since: '2026-02-23',
  },
};

function nightlyGenericEnabled(): boolean {
  try {
    return window.localStorage.getItem(NIGHTLY_GENERIC_KEY) === '1';
  } catch {
    return false;
  }
}

/**
 * Before `initialize()`: drop the eagerly registered NightlyAdapter and serve a
 * registry whose `nightly` entry is the proposed announce entry, so the client
 * builds a generic announce adapter when Nightly announces.
 */
function routeNightlyThroughAnnounce(client: PartyLayerClient): void {
  const internal = client as unknown as { adapters: Map<string, unknown> };
  internal.adapters.delete('nightly');
  const registryClient = client.registryClient;
  const getRegistry = registryClient.getRegistry.bind(registryClient);
  registryClient.getRegistry = (async (...args: Parameters<typeof getRegistry>) => {
    const registry = await getRegistry(...args);
    const others = registry.wallets.filter((entry) => entry.id !== 'nightly');
    return { ...registry, wallets: [...others, PROPOSED_NIGHTLY_ENTRY] } as typeof registry;
  }) as typeof registryClient.getRegistry;
}

function NightlyGenericPanel({ enabled }: { enabled: boolean }) {
  const client = usePartyLayer();
  const [output, setOutput] = useState<string>('');
  const [command, setCommand] = useState<string>(COMMAND_TEMPLATE);

  const run = (label: string, action: () => Promise<unknown>) => {
    const started = Date.now();
    setOutput(`${label}: running...`);
    action().then(
      (result) => setOutput(`${label} (${Date.now() - started} ms): ${JSON.stringify(result, null, 2)}`),
      (error: unknown) => {
        const e = error as { code?: unknown; message?: unknown; details?: unknown };
        setOutput(`${label} failed (${Date.now() - started} ms): ${JSON.stringify({ code: e?.code, message: e?.message, details: e?.details }, null, 2)}`);
      },
    );
  };

  const toggle = () => {
    try {
      if (enabled) window.localStorage.removeItem(NIGHTLY_GENERIC_KEY);
      else window.localStorage.setItem(NIGHTLY_GENERIC_KEY, '1');
    } catch { /* Storage unavailable. */ }
    // The client's adapters are fixed when it starts: switching paths needs a fresh page.
    window.location.reload();
  };

  const adapterInfo = async () => {
    const wallets = await client.listWallets({ includeExperimental: true });
    const ids = wallets.map((wallet) => String(wallet.walletId)).filter((id) => id.includes('nightly'));
    return ids.map((id) => ({
      walletId: id,
      adapter: describeAdapter(client.getAdapter(id)),
      capabilities: client.getAdapter(id)?.getCapabilities() ?? null,
    }));
  };

  const submit = () => {
    const signedTx = JSON.parse(command) as Record<string, unknown>;
    // Each press is a new command unless a command id is given on purpose.
    if (typeof signedTx.commandId !== 'string' || !signedTx.commandId) signedTx.commandId = crypto.randomUUID();
    return client.submitTransaction({ signedTx });
  };

  const button = { padding: '6px 12px', marginRight: '8px', marginBottom: '8px', cursor: 'pointer' };
  return (
    <div style={{ marginTop: '24px', padding: '12px', border: '2px dashed #d32f2f', borderRadius: '4px' }}>
      <h2>Debug experiment: Nightly on the generic CIP-0103 announce path</h2>
      <p style={{ fontSize: '13px' }}>
        Debug only. Not a supported setup. When on, this page&apos;s client leaves out the bundled NightlyAdapter and
        uses a proposed `nightly` registry entry that no published channel has yet, so the Nightly extension connects
        through the SDK&apos;s generic announce adapter over its own announce target. It affects only this page&apos;s
        client. Nightly reports Canton Mainnet only: on another network this page lists it as
        &quot;browser:ext:nightly&quot; and the session reports a network mismatch. Toggling reloads the page.
      </p>
      <label style={{ display: 'block', marginBottom: '12px' }}>
        <input type="checkbox" checked={enabled} onChange={toggle} /> Route Nightly through the generic announce path
      </label>
      {enabled && (
        <div>
          <button style={button} onClick={() => run('adapter', adapterInfo)}>Which adapter?</button>
          <button style={button} onClick={() => run('connect', () => client.connect({ walletId: 'nightly' as never }))}>Connect Nightly</button>
          <button style={button} onClick={() => run('connect', () => client.connect({ walletId: 'browser:ext:nightly' as never }))}>Connect Nightly (not on Mainnet)</button>
          <button style={button} onClick={() => run('session', () => client.getActiveSession())}>Session</button>
          <button style={button} onClick={() => run('signMessage', () => client.signMessage({ message: `PartyLayer debug ${new Date().toISOString()}` }))}>Sign message</button>
          <button style={button} onClick={() => run('ledgerApi GET', () => client.ledgerApi({ requestMethod: 'GET', resource: '/v2/state/ledger-end' }))}>Ledger end (GET)</button>
          <button style={button} onClick={() => run('disconnect', () => client.disconnect())}>Disconnect</button>
          <div style={{ marginTop: '8px' }}>
            <textarea
              value={command}
              onChange={(event) => setCommand(event.target.value)}
              rows={8}
              style={{ width: '100%', fontFamily: 'monospace', fontSize: '12px' }}
            />
            <button style={button} onClick={() => run('submitTransaction', async () => submit())}>
              Submit (prepareExecuteAndWait)
            </button>
          </div>
          <pre style={{ fontSize: '12px', background: '#f8f9fa', padding: '8px', whiteSpace: 'pre-wrap' }}>{output}</pre>
        </div>
      )}
    </div>
  );
}

// ─── Debug Page Content ────────────────────────────────────────────────────

function DebugPageContent({ loopGeneric, consoleMobile, nightlyGeneric }: { loopGeneric: boolean; consoleMobile: boolean; nightlyGeneric: boolean }) {
  const client = usePartyLayer();
  const { status: registryStatus, refresh: refreshRegistry } = useRegistryStatus();
  const [events, setEvents] = useState<PartyLayerEvent[]>([]);

  useEffect(() => {
    // Subscribe to all events
    const unsubscribeConnect = client.on('session:connected', (event) => {
      setEvents((prev) => [...prev, event]);
    });

    const unsubscribeDisconnect = client.on('session:disconnected', (event) => {
      setEvents((prev) => [...prev, event]);
    });

    const unsubscribeExpired = client.on('session:expired', (event) => {
      setEvents((prev) => [...prev, event]);
    });

    const unsubscribeTxStatus = client.on('tx:status', (event) => {
      setEvents((prev) => [...prev, event]);
    });

    const unsubscribeError = client.on('error', (event) => {
      setEvents((prev) => [...prev, event]);
    });

    const unsubscribeRegistry = client.on('registry:status', (event) => {
      setEvents((prev) => [...prev, event]);
    });

    return () => {
      unsubscribeConnect();
      unsubscribeDisconnect();
      unsubscribeExpired();
      unsubscribeTxStatus();
      unsubscribeError();
      unsubscribeRegistry();
    };
  }, [client]);

  return (
    <div style={{ padding: '24px', maxWidth: '1200px', margin: '0 auto' }}>
      <h1>Debug Page</h1>

      {/* CIP-0103 Discovery Panel - first section */}
      <DiscoveryPanel />

      <LoopGenericPanel enabled={loopGeneric} />

      <ConsoleMobilePanel enabled={consoleMobile} />

      <NightlyGenericPanel enabled={nightlyGeneric} />

      <div style={{ marginTop: '24px' }}>
        <h2>Registry Status</h2>
        <div style={{ marginBottom: '12px' }}>
        <button
          onClick={() => {
            void refreshRegistry();
          }}
          style={{
            padding: '8px 16px',
            backgroundColor: '#2196f3',
            color: 'white',
            border: 'none',
            borderRadius: '4px',
            cursor: 'pointer',
          }}
        >
          Refresh Registry
        </button>
        </div>
        {registryStatus ? (
          <div
            style={{
              padding: '12px',
              backgroundColor: '#f8f9fa',
              borderRadius: '4px',
              fontFamily: 'monospace',
              fontSize: '12px',
            }}
          >
            <pre>{JSON.stringify(registryStatus, null, 2)}</pre>
            {registryStatus.error && (
              <div style={{ marginTop: '8px', color: '#d32f2f' }}>
                <strong>Error:</strong> {registryStatus.error.code} - {registryStatus.error.message}
              </div>
            )}
          </div>
        ) : (
          <div>No registry status available</div>
        )}
      </div>

      <div style={{ marginTop: '24px' }}>
        <h2>Event Log</h2>
        <div
          style={{
            maxHeight: '400px',
            overflow: 'auto',
            border: '1px solid #ccc',
            padding: '12px',
            backgroundColor: '#f8f9fa',
            fontFamily: 'monospace',
            fontSize: '12px',
          }}
        >
          {events.length === 0 ? (
            <div>No events yet</div>
          ) : (
            events.map((event, index) => (
              <div key={index} style={{ marginBottom: '8px' }}>
                <strong>[{new Date().toLocaleTimeString()}]</strong> {event.type}
                <pre style={{ margin: '4px 0', fontSize: '11px' }}>
                  {JSON.stringify(event, null, 2)}
                </pre>
              </div>
            ))
          )}
        </div>
        <button
          onClick={() => setEvents([])}
          style={{
            marginTop: '12px',
            padding: '8px 16px',
            border: '1px solid #ccc',
            borderRadius: '4px',
            cursor: 'pointer',
          }}
        >
          Clear Events
        </button>
      </div>
    </div>
  );
}

function DebugPageWrapper() {
  const [client, setClient] = useState<PartyLayerClient | null>(null);
  const [loopGeneric, setLoopGeneric] = useState(false);
  const [consoleMobile, setConsoleMobile] = useState(false);
  const [nightlyGeneric, setNightlyGeneric] = useState(false);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const generic = loopGenericEnabled();
    const relay = consoleMobileEnabled();
    const nightly = nightlyGenericEnabled();
    setLoopGeneric(generic);
    setConsoleMobile(relay);
    setNightlyGeneric(nightly);
    const cantonClient = createPartyLayer({
      // The Loop, Console mobile and Nightly experiments adjust the client before it starts.
      deferInitialization: generic || relay || nightly,
      registryUrl: process.env.NEXT_PUBLIC_REGISTRY_URL || 'http://localhost:3001',
      channel: (process.env.NEXT_PUBLIC_REGISTRY_CHANNEL as 'stable' | 'beta') || 'stable',
      network: (process.env.NEXT_PUBLIC_NETWORK as 'devnet' | 'testnet' | 'mainnet') || 'devnet',
      app: {
        name: 'PartyLayer Demo Debug',
        origin: window.location.origin,
      },
    });

    const clientInternal = cantonClient as unknown as {
      registerAdapter: (adapter: unknown) => void;
    };
    // ConsoleAdapter's Console SDK copy cannot share the page with the Console mobile experiment.
    if (!relay) clientInternal.registerAdapter(new ConsoleAdapter());
    if (generic) routeLoopThroughDiscovery(cantonClient);
    else clientInternal.registerAdapter(new LoopAdapter());
    if (relay) addConsoleMobileEntry(cantonClient);
    if (nightly) routeNightlyThroughAnnounce(cantonClient);
    if (generic || relay || nightly) cantonClient.initialize();

    setClient(cantonClient);

    return () => {
      cantonClient.destroy();
    };
  }, []);

  if (!client) {
    return (
      <div style={{ padding: '24px', maxWidth: '1200px', margin: '0 auto' }}>
        <h1>Debug Page</h1>
        <p>Initializing...</p>
      </div>
    );
  }

  return (
    <PartyLayerProvider client={client}>
      <DebugPageContent loopGeneric={loopGeneric} consoleMobile={consoleMobile} nightlyGeneric={nightlyGeneric} />
    </PartyLayerProvider>
  );
}

export default function DebugPage() {
  const [mounted, setMounted] = useState(false);

  useEffect(() => {
    setMounted(true);
  }, []);

  if (!mounted) {
    return (
      <div style={{ padding: '24px', maxWidth: '1200px', margin: '0 auto' }}>
        <h1>Debug Page</h1>
        <p>Loading...</p>
      </div>
    );
  }

  return <DebugPageWrapper />;
}
