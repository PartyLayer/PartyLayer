import { expect, test } from '@playwright/test';

const sender = `devnet-test-sender::1220${'1'.repeat(64)}`;
const receiver = `devnet-test-receiver::1220${'2'.repeat(64)}`;
const admin = `DSO::1220${'3'.repeat(64)}`;
const updateId = `1220${'4'.repeat(64)}`;
const factoryId = 'devnet-factory-fixture';

const wallets = [
  { id: 'ldmohiccoioolenadmogclhoklmanpgi', name: 'Send Connect', rdns: 'it.send.connect', label: /^Send CIP-0103/i },
  { id: 'lpnfhpbpmlobjlgkdmnjieeihjmihhjd', name: 'Console Wallet', rdns: 'io.consolewallet', label: /^Console Wallet CIP-0103/i },
];

for (const { id, name, rdns, label } of wallets) {
  test(`${name} reviews a single submission and verifies the exact transfer from the ledger`, async ({ page }) => {
    await page.route('https://scan.sv-1.dev.global.canton.network.sync.global/registry/**', async route => {
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (route.request().url().endsWith('/metadata/v1/info')) return route.fulfill({ headers, json: { adminId: admin } });
      const { choiceArguments } = route.request().postDataJSON();
      expect(choiceArguments.transfer.receiver).toBe(receiver);
      expect(choiceArguments.transfer.amount).toBe('0.01');
      expect(choiceArguments.transfer.inputHoldingCids).toEqual(['funded-holding']);
      await route.fulfill({ headers, json: { factoryId, choiceContext: { choiceContextData: { values: {} }, disclosedContracts: [] } } });
    });
    await page.addInitScript(({ id, name, rdns, sender, admin, updateId }) => {
      const network = { networkId: 'canton:da-devnet' };
      let connected = false;
      let commandId: string;
      let choiceArgument: unknown;
      const writes: unknown[] = [];
      Object.defineProperty(window, 'testWalletWrites', { value: writes });
      window.addEventListener('canton:requestProvider', () => window.dispatchEvent(new CustomEvent('canton:announceProvider', {
        detail: { id, target: id, name, rdns },
      })));
      window.addEventListener('message', event => {
        if (event.source !== window || event.origin !== location.origin || event.data?.target !== id) return;
        if (event.data.type === 'SPLICE_WALLET_EXT_PING') {
          window.postMessage({ type: 'SPLICE_WALLET_EXT_ACK', target: id }, location.origin);
          return;
        }
        const request = event.data.type === 'SPLICE_WALLET_REQUEST' ? event.data.request : null;
        if (!request?.id) return;
        if (request.method === 'connect') connected = true;
        let result: unknown = ({
          connect: { isConnected: true, isNetworkConnected: true },
          status: { connection: { isConnected: connected }, provider: { id }, network },
          getActiveNetwork: network,
          getPrimaryAccount: { partyId: sender, primary: true, ...network },
        } as Record<string, unknown>)[request.method] ?? null;
        if (request.method === 'prepareExecuteAndWait') {
          writes.push(request.params);
          commandId = request.params.commandId;
          choiceArgument = request.params.commands[0].ExerciseCommand.choiceArgument;
          result = { tx: { commandId, status: 'executed', payload: { updateId } } };
        }
        if (request.method === 'ledgerApi') {
          const params = request.params;
          if (params.resource === '/v2/state/ledger-end') result = { offset: 42 };
          if (params.resource === '/v2/state/active-contracts') result = [{ contractEntry: { JsActiveContract: { createdEvent: {
            contractId: 'funded-holding', interfaceViews: [{
              interfaceId: 'fixture:Splice.Api.Token.HoldingV1:Holding', viewStatus: { code: 0 },
              viewValue: { owner: sender, instrumentId: { admin, id: 'Amulet' }, amount: '2', lock: null },
            }],
          } } } }];
          if (params.resource === '/v2/updates/update-by-id') result = { update: { Transaction: { value: {
            updateId, ...(name === 'Console Wallet' ? {} : { commandId }), events: [{ ExercisedEvent: {
              contractId: 'devnet-factory-fixture', choice: 'TransferFactory_Transfer', choiceArgument,
              exerciseResult: { output: { tag: 'TransferInstructionResult_Completed', value: { receiverHoldingCids: ['recipient-holding'] } } },
            } }],
          } } } };
        }
        window.postMessage({
          type: 'SPLICE_WALLET_RESPONSE', response: { jsonrpc: '2.0', id: request.id, result },
        }, location.origin);
      });
    }, { id, name, rdns, sender, admin, updateId });

    await page.goto('/devnet-transfer');
    await expect(page.getByRole('heading', { name: 'Devnet transfer test' })).toBeVisible();
    expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth));
    await page.getByRole('button', { name: 'Connect Wallet', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: label }).click();
    await page.getByRole('textbox', { name: 'Recipient' }).fill(receiver);
    await page.getByRole('textbox', { name: 'Amount' }).fill('0.01');
    await page.getByRole('button', { name: 'Review transfer' }).click();
    await expect(page.getByText(receiver, { exact: true })).toBeVisible();
    const writeCount = () => page.evaluate(() => (window as unknown as { testWalletWrites: unknown[] }).testWalletWrites.length);
    expect(await writeCount()).toBe(0);
    await page.getByRole('button', { name: /Approve in wallet/i }).click();
    await expect(page.getByText('Transaction confirmed on the ledger')).toBeVisible();
    await expect(page.getByText(updateId, { exact: true })).toBeVisible();
    expect(await writeCount()).toBe(1);
  });
}
