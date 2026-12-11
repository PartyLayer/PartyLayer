import { WalleyAdapter } from '@k2flabs/walley-dapp-sdk';
import { ledgerApiBodyToString, type LedgerApiParams, type OfficialAdapterFactory, type OfficialProvider } from '@partylayer/core';
import { guardHostedProvider } from './hosted-window';

const resourceBase = 'https://wallet-ledger.invalid';

function ledgerParameter(value: unknown): string {
  if (typeof value === 'string' || typeof value === 'boolean' ||
      (typeof value === 'number' && Number.isFinite(value))) return String(value);
  throw new TypeError('Expected a string, boolean or finite number in a ledger API parameter');
}

/** Walley 1.2 forwards a relative resource and a serialized Fetch body. */
function walleyLedgerParams({ resource, requestMethod, body, query, path }: LedgerApiParams) {
  if (typeof resource !== 'string' || !resource || /^(?:[a-z][a-z0-9+.-]*:|\/\/)|[\\#\p{Cc}]/iu.test(resource)) {
    throw new TypeError('Expected a relative ledger API resource');
  }
  const resolved = resource.replace(/\{([^{}]+)\}/g, (_, name: string) => {
    const parameter = path && Object.hasOwn(path, name) ? ledgerParameter(path[name]) : '';
    if (!parameter || parameter === '.' || parameter === '..') throw new TypeError(`Invalid ledger API path parameter: ${name}`);
    return encodeURIComponent(parameter);
  });
  if (/[{}]/.test(resolved)) throw new TypeError('Unresolved ledger API path parameter');
  const url = new URL(resolved.startsWith('/') ? resolved : `/${resolved}`, resourceBase);
  if (url.origin !== resourceBase) throw new TypeError('Expected a relative ledger API resource');
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value === undefined) continue;
    url.searchParams.delete(key);
    for (const entry of Array.isArray(value) ? value : [value]) url.searchParams.append(key, ledgerParameter(entry));
  }
  return {
    requestMethod,
    resource: url.pathname + url.search,
    ...(body === undefined ? {} : { body: ledgerApiBodyToString(body) }),
  };
}

type WalleyProvider = ReturnType<WalleyAdapter['provider']>;

function useCanonicalLedgerRequests(provider: WalleyProvider): WalleyProvider {
  const request = provider.request.bind(provider);
  provider.request = ((args: Parameters<WalleyProvider['request']>[0]) => {
    if (args.method !== 'ledgerApi') return request(args);
    return request({ ...args, params: walleyLedgerParams(args.params as unknown as LedgerApiParams) } as typeof args);
  }) as WalleyProvider['request'];
  return provider;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object';
}

/**
 * Walley 1.2 opens one window per request. It posts `{ ready: true }` once it can
 * take the request, after which the request is delivered; it answers with a
 * JSON-RPC response. It reports a window closed before that answer as 4001 and a
 * deadline as -32603, both without knowing whether the user approved.
 */
function guardWalley(provider: WalleyProvider, origin: string): OfficialProvider {
  return guardHostedProvider(provider as unknown as OfficialProvider, {
    walletId: 'walley',
    origin,
    approved: (data) => isRecord(data) && data.jsonrpc === '2.0' && 'result' in data,
    maySubmit: (_error, messages) =>
      messages.some((data) => isRecord(data) && data.ready === true) &&
      !messages.some((data) => isRecord(data) && data.jsonrpc === '2.0' && data.error != null),
  });
}

class PartyLayerWalleyAdapter extends WalleyAdapter {
  private readonly origin: string;

  constructor(options: { host: string }) {
    super(options);
    this.origin = new URL(options.host).origin;
  }

  // The guarded provider has the vendor's request/event surface.
  override provider(): WalleyProvider {
    return guardWalley(useCanonicalLedgerRequests(super.provider()), this.origin) as unknown as WalleyProvider;
  }

  override async restore(): Promise<WalleyProvider | null> {
    const provider = await super.restore();
    return provider ? guardWalley(useCanonicalLedgerRequests(provider), this.origin) as unknown as WalleyProvider : null;
  }
}

export const walleyHostedAdapterFactory: OfficialAdapterFactory = {
  providerId: 'walley',
  create: host => new PartyLayerWalleyAdapter({ host }),
};
