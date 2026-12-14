// @vitest-environment jsdom
/**
 * The documented offline wallet plugs into createPartyLayer (and so into
 * PartyLayerKit) through CIP-0103 discovery, with no adapter code:
 * `announceMockWallet()` from @partylayer/testing announces over
 * `canton:announceProvider` and answers over the extension channel, and the
 * page-script form `mockWalletInjectionScript()` does the same in a real
 * browser. The mock's scenarios reach the app as definite, typed outcomes.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { createPartyLayer, WalletNotFoundError } from '@partylayer/sdk';
import { announceMockWallet, mockWalletInjectionScript, mockUpdateId, type AnnouncedMockWallet } from '@partylayer/testing';

const disposers: Array<() => void> = [];
afterEach(() => { disposers.splice(0).forEach((dispose) => dispose()); localStorage.clear(); });

function client() {
  const instance = createPartyLayer({ network: 'devnet', app: { name: 'Mock announce', origin: window.location.origin } });
  disposers.push(() => instance.destroy());
  vi.spyOn(instance.registryClient, 'getWallets').mockResolvedValue([]);
  vi.spyOn(instance.registryClient, 'getRegistry').mockResolvedValue({ wallets: [] } as never);
  vi.spyOn(instance.registryClient, 'getWalletEntry').mockRejectedValue(new WalletNotFoundError('none'));
  return instance;
}

function mock(options: Parameters<typeof announceMockWallet>[0] = {}): AnnouncedMockWallet {
  const wallet = announceMockWallet(options);
  disposers.push(() => wallet.dispose());
  return wallet;
}

const submit = (commandId: string) => ({ signedTx: { commandId, commands: [] } });

describe('announceMockWallet', () => {
  it('is discovered, connects without a walletId, and offers ledgerApi', async () => {
    const wallet = mock();
    const app = client();
    const wallets = await app.listWallets();
    expect(wallets.map((row) => String(row.walletId))).toContain('browser:ext:mock');
    const session = await app.connect();
    expect(String(session.walletId)).toBe(wallet.walletId);
    expect(session.capabilitiesSnapshot).toContain('ledgerApi');
    const read = await app.ledgerApi({ requestMethod: 'GET', resource: '/v2/version' });
    expect(read).toBeDefined();
  });

  it('commits a submission with a well-formed Canton update id', async () => {
    mock();
    const app = client();
    await app.connect({ walletId: 'browser:ext:mock' });
    const receipt = await app.submitTransaction(submit('cmd-ok'));
    expect(receipt.updateId).toMatch(/^1220[0-9a-f]{64}$/);
    expect(receipt.updateId).toBe(mockUpdateId('cmd-ok'));
  });

  it('userRejected on submit is a definite USER_REJECTED, not an unknown outcome', async () => {
    mock({ scenarios: { submitTransaction: 'userRejected' } });
    const app = client();
    await app.connect({ walletId: 'browser:ext:mock' });
    await expect(app.submitTransaction(submit('cmd-no'))).rejects.toMatchObject({ code: 'USER_REJECTED' });
  });

  it('ledgerRejected is a definite TRANSACTION_REJECTED', async () => {
    mock({ scenarios: { submitTransaction: 'ledgerRejected' } });
    const app = client();
    await app.connect({ walletId: 'browser:ext:mock' });
    await expect(app.submitTransaction(submit('cmd-rej'))).rejects.toMatchObject({
      code: 'TRANSACTION_REJECTED', details: { transactionStatus: 'failed' },
    });
  });

  it('outcomeUnknown stays SUBMISSION_OUTCOME_UNKNOWN', async () => {
    mock({ scenarios: { submitTransaction: 'outcomeUnknown' } });
    const app = client();
    await app.connect({ walletId: 'browser:ext:mock' });
    await expect(app.submitTransaction(submit('cmd-maybe'))).rejects.toMatchObject({ code: 'SUBMISSION_OUTCOME_UNKNOWN' });
  });
});

describe('mockWalletInjectionScript', () => {
  it('installs a wallet the SDK discovers and connects, with a committed submit', async () => {
    // eslint-disable-next-line no-new-func
    new Function(mockWalletInjectionScript({ walletId: 'e2e' }))();
    const app = client();
    const wallets = await app.listWallets();
    expect(wallets.map((row) => String(row.walletId))).toContain('browser:ext:e2e');
    const session = await app.connect({ walletId: 'browser:ext:e2e' });
    expect(String(session.partyId)).toBe('party::e2e-1');
    const receipt = await app.submitTransaction(submit('cmd-e2e'));
    expect(receipt.updateId).toMatch(/^1220[0-9a-f]{64}$/);
  });
});
