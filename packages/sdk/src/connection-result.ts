import { TransportError } from '@partylayer/core';

interface ConnectionState {
  isConnected?: boolean;
  isNetworkConnected?: boolean;
}

type ProviderStatus = ConnectionState & { connection?: ConnectionState };

export function explicitlyDisconnected(result: unknown): boolean {
  const status = result as ProviderStatus | null;
  return result === false || status?.isConnected === false || status?.connection?.isConnected === false;
}

/** A stale popup acknowledgement can be recovered only with positive live status. */
export function liveConnection(status: unknown): ConnectionState | undefined {
  if (explicitlyDisconnected(status)) return undefined;
  const result = status as ProviderStatus | null;
  const connection = result?.connection ?? result;
  return connection?.isConnected === true && connection.isNetworkConnected !== false ? connection : undefined;
}

/** A cached account must never turn an explicitly declined handshake into a connection. */
export function assertConnectionAccepted(result: unknown): void {
  if (explicitlyDisconnected(result)) {
    throw new TransportError('The wallet did not establish a connection');
  }
}

/** Wallets may expose partially initialized accounts; do not publish an empty identity. */
export function assertPrimaryParty(account: { partyId?: unknown } | null | undefined): asserts account is { partyId: string } {
  if (typeof account?.partyId !== 'string' || !account.partyId.trim()) throw new TransportError('The wallet did not return a primary party');
}

/**
 * The wallet's payout-preapproval report from its primary account, copied only
 * when present and well formed. Never inferred: absent stays absent.
 */
export function preapprovalOf(wallet: object):
  { hasPreapproval?: boolean; utilityPreapprovalAdmins?: string[] } {
  // PartyLayer extension fields, outside the CIP-0103 Wallet type.
  const account = wallet as { hasPreapproval?: unknown; utilityPreapprovalAdmins?: unknown };
  const admins = account.utilityPreapprovalAdmins;
  return {
    ...(typeof account.hasPreapproval === 'boolean' ? { hasPreapproval: account.hasPreapproval } : {}),
    ...(Array.isArray(admins) && admins.every((admin) => typeof admin === 'string')
      ? { utilityPreapprovalAdmins: [...admins] as string[] } : {}),
  };
}
