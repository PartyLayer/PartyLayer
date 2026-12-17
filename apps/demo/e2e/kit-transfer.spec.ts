import { expect, test } from '@playwright/test';

const sender = `devnet-test-sender::1220${'1'.repeat(64)}`;
const receiver = `devnet-test-receiver::1220${'2'.repeat(64)}`;
const admin = `DSO::1220${'3'.repeat(64)}`;
const updateId = `1220${'4'.repeat(64)}`;
const factoryId = 'devnet-factory-fixture';

const testNetworks = {
  devnet: { label: 'Devnet', scan: 'https://scan.sv-1.dev.global.canton.network.sync.global', path: '/kit-demo/transfer/devnet' },
  testnet: { label: 'Testnet', scan: 'https://scan.sv-1.test.global.canton.network.sync.global', path: '/kit-demo/transfer/testnet' },
  mainnet: { label: 'Mainnet', scan: 'https://scan.sv-1.global.canton.network.sync.global', path: '/kit-demo/transfer/mainnet' },
} as const;
const send = { id: 'ldmohiccoioolenadmogclhoklmanpgi', name: 'Send Connect', rdns: 'it.send.connect', label: /^Send CIP-0103/i };

const wallets = [
  { ...send, network: 'devnet' },
  { ...send, network: 'devnet', rejectReads: true },
  { id: 'bbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb', name: 'Unlisted Canton Wallet', rdns: 'test.partylayer.unlisted',
    label: /^Unlisted Canton Wallet/i, network: 'devnet' },
  { ...send, network: 'testnet' },
  { ...send, network: 'mainnet' },
  { ...send, network: 'mainnet', changeBeforeApproval: 'network' },
  { ...send, network: 'mainnet', changeBeforeApproval: 'account' },
  { id: 'lpnfhpbpmlobjlgkdmnjieeihjmihhjd', name: 'Console Wallet', rdns: 'io.consolewallet', label: /^Console Wallet CIP-0103/i, network: 'devnet' },
] as const;

for (const wallet of wallets) {
  const { id, name, rdns, label, network } = wallet;
  const change = 'changeBeforeApproval' in wallet ? wallet.changeBeforeApproval : undefined;
  const rejectReads = 'rejectReads' in wallet;
  const { scan, label: networkLabel, path } = testNetworks[network];
  const scenario = rejectReads ? 'keeps the form closed when the wallet denies ledger reads'
    : change ? `blocks approval after an unannounced ${change} switch` : 'reviews one submission and verifies the ledger result';
  test(`${name} on ${networkLabel} ${scenario}`, async ({ page }) => {
    await page.route(`${scan}/registry/**`, async route => {
      const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' };
      if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
      if (route.request().url().endsWith('/metadata/v1/info')) return route.fulfill({ headers, json: { adminId: admin } });
      const { choiceArguments } = route.request().postDataJSON();
      expect(choiceArguments.transfer.receiver).toBe(receiver);
      expect(choiceArguments.transfer.amount).toBe('0.01');
      expect(choiceArguments.transfer.inputHoldingCids).toEqual(['funded-holding']);
      await route.fulfill({ headers, json: { factoryId, choiceContext: { choiceContextData: { values: {} }, disclosedContracts: [] } } });
    });
    await page.addInitScript(({ id, name, rdns, sender, admin, updateId, environment, rejectReads }) => {
      const network = { networkId: `canton:${environment}` };
      let connected = false;
      let partyId = sender;
      let commandId: string;
      let choiceArgument: unknown;
      const writes: unknown[] = [];
      Object.defineProperty(window, 'testWalletWrites', { value: writes });
      Object.defineProperty(window, 'testWalletChange', { value: (scope: string) => {
        if (scope === 'network') network.networkId = 'canton:devnet';
        if (scope === 'account') partyId = 'another-party';
      } });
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
          getPrimaryAccount: { partyId, primary: true, ...network },
        } as Record<string, unknown>)[request.method] ?? null;
        if (request.method === 'prepareExecuteAndWait') {
          writes.push(request.params);
          commandId = request.params.commandId;
          choiceArgument = request.params.commands[0].ExerciseCommand.choiceArgument;
          result = { tx: { commandId, status: 'executed', payload: { updateId } } };
        }
        if (request.method === 'ledgerApi') {
          const params = request.params;
          if (rejectReads) {
            window.postMessage({ type: 'SPLICE_WALLET_RESPONSE', response: {
              jsonrpc: '2.0', id: request.id, error: { code: 4200, message: 'Unsupported wallet method' },
            } }, location.origin);
            return;
          }
          if (params.resource === '/v2/state/ledger-end') result = { offset: 42 };
          if (params.resource === '/v2/state/active-contracts') result = [{ contractEntry: { JsActiveContract: { createdEvent: {
            contractId: 'funded-holding', interfaceViews: [{
              interfaceId: 'fixture:Splice.Api.Token.HoldingV1:Holding', viewStatus: { code: 0 },
              viewValue: { owner: sender, instrumentId: { admin, id: 'Amulet' }, amount: '2', lock: null },
            }],
          } } } }];
          if (params.resource === '/v2/updates/update-by-id') result = { update: { Transaction: { value: {
            updateId, ...(name === 'Console Wallet' ? {} :
              { commandId: environment === 'testnet' ? 'different-ledger-command' : commandId }), events: [{ ExercisedEvent: {
              contractId: 'devnet-factory-fixture', choice: 'TransferFactory_Transfer', choiceArgument,
              exerciseResult: { output: { tag: 'TransferInstructionResult_Completed', value: { receiverHoldingCids: ['recipient-holding'] } } },
            } }],
          } } } };
        }
        window.postMessage({
          type: 'SPLICE_WALLET_RESPONSE', response: { jsonrpc: '2.0', id: request.id, result },
        }, location.origin);
      });
    }, { id, name, rdns, sender, admin, updateId, environment: network, rejectReads });

    await page.goto(path);
    await expect(page.getByRole('heading', { name: `${networkLabel} transfer test` })).toBeVisible();
    if (network === 'mainnet') await expect(page.getByText(/Approved transfers move real Canton Coin/)).toBeVisible();
    expect(await page.evaluate(() => document.body.scrollWidth)).toBeLessThanOrEqual(await page.evaluate(() => window.innerWidth));
    await page.getByRole('button', { name: 'Connect Wallet', exact: true }).click();
    await page.getByRole('dialog').getByRole('button', { name: label }).click();
    const writeCount = () => page.evaluate(() => (window as unknown as { testWalletWrites: unknown[] }).testWalletWrites.length);
    if (rejectReads) {
      await expect(page.getByRole('alert').filter({ hasText: /Could not check transaction access/ })).toBeVisible();
      await expect(page.getByRole('button', { name: /Review transfer/i })).toHaveCount(0);
      expect(await writeCount()).toBe(0);
      return;
    }
    const recipientField = page.getByRole('textbox', { name: 'Recipient' });
    await expect(recipientField).toBeEnabled({ timeout: 12000 });
    await recipientField.fill(receiver);
    await page.getByRole('textbox', { name: 'Amount' }).fill('0.01');
    await page.getByRole('button', { name: 'Review transfer' }).click();
    await expect(page.getByText(receiver, { exact: true })).toBeVisible();
    expect(await writeCount()).toBe(0);
    if (change) {
      await page.evaluate(scope => (window as unknown as { testWalletChange: (scope: string) => void }).testWalletChange(scope), change);
    }
    await page.getByRole('button', { name: /Approve in wallet/i }).click();
    if (change) {
      await expect(page.getByRole('alert').filter({ hasText: change === 'network' ? /must report Mainnet/ : /account changed/ })).toBeVisible();
      expect(await writeCount()).toBe(0);
      return;
    }
    await expect(page.getByText('Transaction confirmed on the ledger')).toBeVisible();
    await expect(page.getByText(updateId, { exact: true })).toBeVisible();
    expect(await writeCount()).toBe(1);
  });
}

test('the actions lab links the Devnet transfer test and keeps Mainnet off', async ({ page }) => {
  await page.goto('/kit-demo');
  const section = page.getByRole('region', { name: 'Transfer test' });
  await expect(section.getByRole('link', { name: 'Open Devnet transfer test' })).toHaveAttribute('href', '/kit-demo/transfer/devnet');
  const picker = page.getByRole('combobox', { name: 'Canton network' });
  await picker.click();
  await page.getByRole('option', { name: /Mainnet/ }).click();
  await expect(page).toHaveURL(/network=mainnet/);
  // The Actions lab does not start Mainnet transfers: the card is disabled with
  // the reason and offers no start button or link. The dedicated page stays.
  await expect(section).toContainText('Mainnet transfers move real Canton Coin.');
  await expect(section.getByRole('link', { name: /transfer test/ })).toHaveCount(0);
  await expect(section.getByRole('button', { name: /^Start the/ })).toHaveCount(0);
  await page.goto('/kit-demo/transfer/mainnet');
  await expect(page.getByRole('heading', { name: 'Mainnet transfer test' })).toBeVisible();
  await expect(page.locator('link[rel="canonical"]')).toHaveAttribute('href', 'https://partylayer.xyz/kit-demo/transfer/mainnet');
  await expect(page.locator('meta[name="robots"]')).toHaveAttribute('content', /noindex/);
  await page.getByRole('group', { name: 'Transfer network' }).getByRole('link', { name: 'Testnet' }).click();
  await expect(page).toHaveURL(/\/kit-demo\/transfer\/testnet$/);
  await expect(page.getByRole('heading', { name: 'Testnet transfer test' })).toBeVisible();
});

test('only Canton networks have a transfer test', async ({ page }) => {
  const response = await page.goto('/kit-demo/transfer/localnet');
  expect(response?.status()).toBe(404);
});

test('blocks a new send while a transfer is unknown, and settles it after a reload from the journal', async ({ page }) => {
  const { scan, path } = testNetworks.devnet;
  await page.route(`${scan}/registry/**`, async route => {
    const headers = { 'access-control-allow-origin': '*', 'access-control-allow-headers': 'content-type' };
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (route.request().url().endsWith('/metadata/v1/info')) return route.fulfill({ headers, json: { adminId: admin } });
    await route.fulfill({ headers, json: { factoryId, choiceContext: { choiceContextData: { values: {} }, disclosedContracts: [] } } });
  });
  await page.addInitScript(({ id, name, rdns, sender, admin, updateId }) => {
    const network = { networkId: 'canton:devnet' };
    // The wallet's ledger survives the reload, as a real participant would.
    const saved = JSON.parse(sessionStorage.getItem('test-ledger') ?? '{}') as { commandId?: string; choiceArgument?: unknown };
    let connected = false;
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
        saved.commandId = request.params.commandId;
        saved.choiceArgument = request.params.commands[0].ExerciseCommand.choiceArgument;
        sessionStorage.setItem('test-ledger', JSON.stringify(saved));
        // Accepted without a ledger update id: the outcome stays unknown.
        result = { tx: { commandId: saved.commandId, status: 'executed', payload: {} } };
      }
      if (request.method === 'ledgerApi') {
        const params = request.params;
        const committed = sessionStorage.getItem('test-committed') === 'yes';
        if (params.resource === '/v2/state/ledger-end') result = { offset: 42 };
        if (params.resource === '/v2/state/active-contracts') result = [{ contractEntry: { JsActiveContract: { createdEvent: {
          contractId: 'funded-holding', interfaceViews: [{
            interfaceId: 'fixture:Splice.Api.Token.HoldingV1:Holding', viewStatus: { code: 0 },
            viewValue: { owner: sender, instrumentId: { admin, id: 'Amulet' }, amount: '2', lock: null },
          }],
        } } } }];
        if (params.resource === '/v2/commands/completions') {
          // The search must start after the ledger end read before the submission.
          if (params.body?.beginExclusive !== 42) throw new Error(`completions searched from ${params.body?.beginExclusive}`);
          result = committed ? [{ completionResponse: { Completion: { value: {
            commandId: saved.commandId, updateId, offset: 43, status: { code: 0 },
          } } } }] : [];
        }
        if (params.resource === '/v2/updates/update-by-id' && committed) result = { update: { Transaction: { value: {
          updateId, commandId: saved.commandId, events: [{ ExercisedEvent: {
            contractId: 'devnet-factory-fixture', choice: 'TransferFactory_Transfer', choiceArgument: saved.choiceArgument,
            exerciseResult: { output: { tag: 'TransferInstructionResult_Completed', value: { receiverHoldingCids: ['recipient-holding'] } } },
          } }],
        } } } };
      }
      window.postMessage({
        type: 'SPLICE_WALLET_RESPONSE', response: { jsonrpc: '2.0', id: request.id, result },
      }, location.origin);
    });
  }, { id: send.id, name: send.name, rdns: send.rdns, sender, admin, updateId });

  const writeCount = () => page.evaluate(() => (window as unknown as { testWalletWrites: unknown[] }).testWalletWrites.length);
  const recipientField = page.getByRole('textbox', { name: 'Recipient' });
  const connect = async () => {
    const button = page.getByRole('button', { name: 'Connect Wallet', exact: true });
    if (await button.isVisible()) {
      await button.click();
      await page.getByRole('dialog').getByRole('button', { name: send.label }).click();
    }
  };
  const connectAndReview = async () => {
    await connect();
    await expect(recipientField).toBeEnabled({ timeout: 12000 });
    await recipientField.fill(receiver);
    await page.getByRole('textbox', { name: 'Amount' }).fill('0.01');
    await page.getByRole('button', { name: 'Review transfer' }).click();
    await expect(page.getByText(receiver, { exact: true })).toBeVisible();
  };
  const unknownNotice = page.getByRole('complementary', { name: 'Transfers with an unknown outcome' });

  await page.goto(path);
  await connectAndReview();
  await page.getByRole('button', { name: /Approve in wallet/i }).click();
  await expect(unknownNotice).toBeVisible();
  expect(await writeCount()).toBe(1);

  // After a reload the journal restores the transfer as unknown, and a new send is refused.
  // TransferForm blocks while any outcome is open, so the refusal now comes before a
  // review can even start: the form stays disabled and offers no review button.
  await page.reload();
  await connect();
  await expect(unknownNotice).toBeVisible({ timeout: 12000 });
  await expect(recipientField).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Review transfer' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: /Approve in wallet/i })).toHaveCount(0);
  expect(await writeCount()).toBe(0);

  // The ledger now shows the command; the restored review and ledger end settle it without sending again.
  await page.evaluate(() => sessionStorage.setItem('test-committed', 'yes'));
  await unknownNotice.getByRole('button', { name: 'Check status' }).click();
  await expect(unknownNotice).toHaveCount(0);
  expect(await writeCount()).toBe(0);
  // Settled, the form accepts a new transfer again.
  await expect(recipientField).toBeEnabled();
});
