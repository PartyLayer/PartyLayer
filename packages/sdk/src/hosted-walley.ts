import { WalleyAdapter } from '@k2flabs/walley-dapp-sdk';
import { ledgerApiBodyToString, type LedgerApiParams, type OfficialAdapterFactory } from '@partylayer/core';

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

class PartyLayerWalleyAdapter extends WalleyAdapter {
  override provider() {
    return useCanonicalLedgerRequests(super.provider());
  }

  override async restore() {
    const provider = await super.restore();
    return provider ? useCanonicalLedgerRequests(provider) : null;
  }
}

export const walleyHostedAdapterFactory: OfficialAdapterFactory = {
  providerId: 'walley',
  create: host => new PartyLayerWalleyAdapter({ host }),
};
