/**
 * Native CIP-0103 Adapter
 *
 * Wraps a discovered CIP-0103 Provider into the PartyLayer WalletAdapter
 * interface. Used when a provider injected at `window.canton.*` does NOT
 * match any registry entry, i.e. an unknown CIP-0103 wallet that the
 * picker should still surface (with generic branding) so the user can
 * connect.
 *
 * For *known* CIP-0103 wallets: entries in the registry whose
 * `providerDetection` matches the active provider, we DO NOT create a
 * synthetic adapter. The registry's own adapter (e.g. `SendAdapter`) is
 * already registered via `getBuiltinAdapters()` and carries wallet-
 * specific behaviour (kernel.id guard, template-id hint, error mapping).
 * The picker promotes the registry's WalletInfo into the "CIP-0103
 * Native" section instead. See `context.tsx` for the merge logic.
 */

import {
  CapabilityNotSupportedError,
  deriveGenericWalletName,
  findMatchingWalletInfo,
  GenericAnnounceAdapter,
  type Cip0103StatusForDetection,
} from '@partylayer/sdk';
import type {
  WalletId,
  PartyId,
  CapabilityKey,
  Session,
  WalletInfo,
  WalletAdapter,
  AdapterContext,
  AdapterDetectResult,
  AdapterConnectResult,
  SignedMessage,
  SignedTransaction,
  TxReceipt,
  SignMessageParams,
  SignTransactionParams,
  SubmitTransactionParams,
} from '@partylayer/sdk';
import type {
  CIP0103Provider,
  CIP0103StatusEvent,
  DiscoveredProvider,
} from '@partylayer/sdk';

// ─── Types ──────────────────────────────────────────────────────────────────

/**
 * A `DiscoveredProvider` augmented with the runtime `status` we fetched
 * during enrichment, plus an optional reference to the registry entry
 * whose `providerDetection` rules matched it.
 *
 * `matchedWallet` undefined → unknown CIP-0103 wallet (render generic).
 * `matchedWallet` set       → known wallet (registry entry handles the
 *                             rendering + connect flow; no synthetic).
 */
export interface EnrichedProvider extends DiscoveredProvider {
  status?: Cip0103StatusForDetection;
  matchedWallet?: WalletInfo;
}

// ─── Adapter ────────────────────────────────────────────────────────────────

/**
 * A WalletAdapter that delegates to a native CIP-0103 Provider.
 * Used only for unknown CIP-0103 wallets. See file header.
 *
 * @deprecated The SDK reaches CIP-0103 wallets itself: announced extensions
 * through the announce path, and others through `GenericAnnounceAdapter` or the
 * discovery path. This class has no restore and no events; it is kept for
 * compatibility and now connects with the same rules as those paths.
 */
export class NativeCIP0103Adapter implements WalletAdapter {
  readonly walletId: WalletId;
  readonly name: string;
  private provider: CIP0103Provider;
  /**
   * Submission goes through the SDK's generic CIP-0103 path, which sends the
   * standard PrepareExecuteParams, negotiates prepareExecuteAndWait against
   * prepareExecute once per provider, normalizes a null acknowledgement into a
   * receipt without invented identifiers, and reports a lost answer after
   * dispatch as SUBMISSION_OUTCOME_UNKNOWN. It never submits twice.
   */
  private readonly submitter: GenericAnnounceAdapter;

  constructor(id: string, name: string, provider: CIP0103Provider) {
    this.walletId = id as WalletId;
    this.name = name;
    this.provider = provider;
    this.submitter = new GenericAnnounceAdapter({
      announceId: id,
      name,
      provider,
      walletId: this.walletId,
    });
  }

  /**
   * CIP-0103 has no sign-only method: `prepareExecute` hands the command to the
   * wallet, which signs and executes it. So this adapter does not advertise
   * `signTransaction`; the submit path performs the one and only write.
   */
  getCapabilities(): CapabilityKey[] {
    return [
      'connect',
      'disconnect',
      'signMessage',
      'submitTransaction',
      'injected',
    ];
  }

  async detectInstalled(): Promise<AdapterDetectResult> {
    // Already discovered: always installed
    return { installed: true };
  }

  /**
   * Connect through the SDK's generic CIP-0103 rules (the same as an announced
   * wallet): an explicit `isConnected: false` is refused, a missing or empty
   * primary party is refused instead of becoming the party "unknown", and the
   * wallet's own network is reported so the client can detect a mismatch.
   */
  async connect(
    ctx: AdapterContext,
    opts?: { timeoutMs?: number; partyId?: PartyId; signal?: AbortSignal },
  ): Promise<AdapterConnectResult> {
    const result = await this.submitter.connect(ctx, { signal: opts?.signal });
    return { ...result, capabilities: this.getCapabilities() };
  }

  async disconnect(_ctx: AdapterContext, _session: Session): Promise<void> {
    await this.provider.request({ method: 'disconnect' });
  }

  async signMessage(
    _ctx: AdapterContext,
    _session: Session,
    params: SignMessageParams,
  ): Promise<SignedMessage> {
    const result = await this.provider.request<{ signature?: unknown } | string>({
      method: 'signMessage',
      params: { message: params.message },
    });
    // SignMessageResult (openrpc-dapp-api.json 0.5.0) is `{ signature }`. A
    // wallet that answers the bare string the CIP's prose table names is read too.
    const signature = typeof result === 'string' ? result : result?.signature;
    if (typeof signature !== 'string' || signature.length === 0) {
      throw new Error('The wallet returned no message signature');
    }

    return {
      signature: signature as unknown as SignedMessage['signature'],
      partyId: _session.partyId,
      message: params.message,
      nonce: params.nonce,
      domain: params.domain,
    };
  }

  /**
   * Refused without contacting the wallet. A CIP-0103 wallet has no sign-only
   * call, and sending `prepareExecute` here would submit the command, so a
   * later submit would send it a second time. Use `submitTransaction`.
   */
  async signTransaction(
    _ctx: AdapterContext,
    _session: Session,
    _params: SignTransactionParams,
  ): Promise<SignedTransaction> {
    throw new CapabilityNotSupportedError(String(this.walletId), 'signTransaction');
  }

  /**
   * Submit once through CIP-0103 `prepareExecuteAndWait` (or `prepareExecute`
   * when the wallet lacks it), with the command payload as the request params.
   */
  async submitTransaction(
    ctx: AdapterContext,
    session: Session,
    params: SubmitTransactionParams,
  ): Promise<TxReceipt> {
    return this.submitter.submitTransaction(ctx, session, params);
  }
}

// ─── Factory ────────────────────────────────────────────────────────────────

/**
 * Create a WalletAdapter from a discovered CIP-0103 provider.
 */
export function createNativeAdapter(
  discovered: DiscoveredProvider,
): NativeCIP0103Adapter {
  const name = discovered.name || formatProviderId(discovered.id);
  return new NativeCIP0103Adapter(
    `cip0103:${discovered.id}`,
    name,
    discovered.provider,
  );
}

const GENERIC_CIP0103_ICON = '/wallets/canton-generic.svg';

/**
 * Create a synthetic WalletInfo for an unknown CIP-0103 provider, i.e.
 * one whose runtime status did NOT match any registry entry. The picker
 * still surfaces it (decision: "show all wallets"), with a name derived
 * from `kernel.userUrl` and a generic Canton-themed icon.
 *
 * For known wallets (registry-matched), don't call this: promote the
 * registry's WalletInfo to native instead. See `promoteRegistryToNative`.
 */
export function createSyntheticWalletInfo(
  discovered: EnrichedProvider,
  network: string,
): WalletInfo {
  const walletId = `cip0103:${discovered.id}` as WalletId;
  const status = discovered.status;
  const name =
    discovered.name && !looksLikeKernelId(discovered.name)
      ? discovered.name
      : deriveGenericWalletName(status);

  const userUrl = status?.kernel?.userUrl;
  const description = userUrl
    ? `Unrecognised CIP-0103 wallet at ${userUrl}`
    : 'Unrecognised CIP-0103 wallet';

  return {
    walletId,
    name,
    website: userUrl ?? '',
    icons: { sm: GENERIC_CIP0103_ICON, md: GENERIC_CIP0103_ICON, lg: GENERIC_CIP0103_ICON },
    capabilities: [
      'connect',
      'disconnect',
      'signMessage',
      'submitTransaction',
      'injected',
    ],
    adapter: { packageName: 'native-cip0103', versionRange: '*' },
    docs: [],
    networks: [network],
    channel: 'beta',
    metadata: {
      source: 'native-cip0103',
      generic: 'true',
      description,
      ...(status?.kernel?.id ? { kernelId: status.kernel.id } : {}),
      ...(userUrl ? { userUrl } : {}),
    },
  };
}

/**
 * Promote a registry-matched WalletInfo into the "CIP-0103 Native"
 * section of the picker. We do this by stamping `metadata.source =
 * 'native-cip0103'` so the existing modal predicate (`isNativeWallet`)
 * renders it under the native header, without losing the wallet's
 * registry branding (name, icon, description) or its real adapter.
 */
export function promoteRegistryToNative(
  wallet: WalletInfo,
  status?: Cip0103StatusForDetection,
): WalletInfo {
  return {
    ...wallet,
    metadata: {
      ...(wallet.metadata ?? {}),
      source: 'native-cip0103',
      ...(status?.kernel?.id ? { kernelId: status.kernel.id } : {}),
    },
  };
}

// ─── Discovery enrichment ───────────────────────────────────────────────────

/**
 * Try to enrich a discovered provider with status information AND
 * resolve a matching registry entry.
 *
 * Best-effort: if `status` fails the provider is returned untouched.
 * Registry matching only runs when status was successfully fetched; an
 * unmatched provider remains a candidate for synthetic generic
 * rendering.
 */
export async function enrichProviderInfo(
  discovered: DiscoveredProvider,
  registry?: readonly WalletInfo[],
): Promise<EnrichedProvider> {
  const next: EnrichedProvider = { ...discovered };
  try {
    const status = await discovered.provider.request<CIP0103StatusEvent>({
      method: 'status',
    });
    next.status = status as Cip0103StatusForDetection;
    if (!next.name && status.provider?.id) {
      next.name = status.provider.id;
    }
    if (registry && registry.length > 0) {
      const matched = findMatchingWalletInfo(next.status, registry);
      if (matched) {
        next.matchedWallet = matched;
      }
    }
  } catch {
    // Status request can fail in many normal cases (popup not yet open,
    // wallet locked, etc.). Leave the discovered provider as-is.
  }
  return next;
}

// ─── Helpers ────────────────────────────────────────────────────────────────

/**
 * Format a provider id for display: "canton.console" → "Canton Console"
 */
function formatProviderId(id: string): string {
  return id
    .split('.')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join(' ');
}

/**
 * Heuristic: a 32-character lowercase-alpha string is almost certainly a
 * Chrome extension id, not a human-facing display name. Catches the
 * pre-Prompt-6 bug where the modal showed `ldmohiccoioolen…` as the
 * wallet's name.
 */
function looksLikeKernelId(value: string): boolean {
  return /^[a-z]{30,}$/.test(value);
}
