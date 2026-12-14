import { expect, test } from '@playwright/test';

const manifest = '/registry/v1/beta/registry.json';
const session = {
  partyId: `walley-fixture::1220${'1'.repeat(64)}`,
  networkId: 'canton:da-devnet',
  publicKeyBase64: 'fixture-public-key',
  apiBaseUrl: 'https://api.dev.walley.cc',
  accessToken: 'fixture-token',
};
const recipientParty = `recipient-fixture::1220${'2'.repeat(64)}`;
const updateId = `1220${'4'.repeat(64)}`;
const instrument = { admin: `DSO::1220${'3'.repeat(64)}`, id: 'Amulet' };
const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization,content-type',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
};

test('Walley confirms a transfer with a different ledger command ID after restoring an older cached registry', async ({ page, context, request }) => {
  const served = await request.get(manifest);
  expect(served.ok()).toBe(true);
  const current = await served.json();
  const older = structuredClone(current);
  older.metadata.sequence--;
  delete older.wallets.find((wallet: { id: string }) => wallet.id === 'walley').adapter.config.ledgerApi;
  let refreshed = false;
  let completeRefresh!: () => void;
  const refresh = new Promise<void>(resolve => { completeRefresh = resolve; });
  await context.route(`**${manifest}`, async route => {
    if (refreshed) await refresh;
    await route.fulfill({ json: refreshed ? current : older });
  });
  await context.route('https://dev.walley.cc/dapp/connect', route => route.fulfill({
    contentType: 'text/html',
    body: `<script>
      addEventListener('message', event => {
        if (event.source !== opener || event.data?.method !== 'connect' || !event.data.id) return;
        opener.postMessage({ jsonrpc:'2.0', id:event.data.id, result:${JSON.stringify(session)} }, event.origin);
        close();
      });
      opener.postMessage({ready:true}, '*');
    </script>`,
  }));
  const submitted: { commandId: string; commands: { ExerciseCommand: { choiceArgument: unknown } }[] }[] = [];
  await context.exposeFunction('recordWalleyTransferForTest', (params: typeof submitted[number]) => { submitted.push(params); });
  await context.route('https://dev.walley.cc/dapp/execute', route => route.fulfill({
    contentType: 'text/html',
    body: `<script>
      addEventListener('message', async event => {
        if (event.source !== opener || event.data?.method !== 'prepareExecuteAndWait' || !event.data.id) return;
        await window.recordWalleyTransferForTest(event.data.params);
        opener.postMessage({ jsonrpc:'2.0', id:event.data.id, result:{tx:{
          commandId: event.data.params.commandId, status: 'executed', payload: { updateId: ${JSON.stringify(updateId)} }
        }} }, event.origin);
        close();
      });
      opener.postMessage({ready:true}, '*');
    </script>`,
  }));
  await context.route('https://scan.sv-1.dev.global.canton.network.sync.global/registry/**', route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    if (route.request().url().endsWith('/metadata/v1/info')) {
      return route.fulfill({ headers: cors, json: { adminId: instrument.admin } });
    }
    const { choiceArguments } = route.request().postDataJSON();
    expect(choiceArguments.transfer).toMatchObject({
      sender: session.partyId, receiver: recipientParty, amount: '0.01', inputHoldingCids: ['funded-holding'],
    });
    return route.fulfill({ headers: cors, json: {
      factoryId: 'transfer-factory', choiceContext: { choiceContextData: { values: {} }, disclosedContracts: [] },
    } });
  });
  const holdingLimits: string[] = [];
  await context.route('https://api.dev.walley.cc/v1/proxy/**', async route => {
    const call = route.request();
    if (call.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    expect(await call.headerValue('authorization')).toBe(`Bearer ${session.accessToken}`);
    if (call.url().endsWith('/v2/state/ledger-end')) return route.fulfill({ headers: cors, json: { offset: 42 } });
    if (call.url().endsWith('/v2/updates/update-by-id')) {
      expect(call.postDataJSON()).toMatchObject({ updateId });
      expect(submitted).toHaveLength(1);
      return route.fulfill({ headers: cors, json: { update: { Transaction: { value: {
        updateId, commandId: 'wallet-generated-ledger-command', events: [{ ExercisedEvent: {
          contractId: 'transfer-factory', choice: 'TransferFactory_Transfer',
          choiceArgument: submitted[0].commands[0].ExerciseCommand.choiceArgument,
          exerciseResult: { output: { tag: 'TransferInstructionResult_Completed', value: { receiverHoldingCids: ['received-holding'] } } },
        } }],
      } } } } });
    }
    const url = new URL(call.url());
    expect(url.pathname).toMatch(/\/v2\/state\/active-contracts$/);
    const limit = url.searchParams.get('limit') ?? '';
    expect(['1', '1000']).toContain(limit);
    holdingLimits.push(limit);
    expect(call.postDataJSON()).toMatchObject({ activeAtOffset: 42 });
    return route.fulfill({ headers: cors, json: [{ contractEntry: { JsActiveContract: { createdEvent: {
      contractId: 'funded-holding', interfaceViews: [{
        interfaceId: 'fixture:Splice.Api.Token.HoldingV1:Holding', viewStatus: { code: 0 },
        viewValue: { owner: session.partyId, instrumentId: instrument, amount: '2', lock: null },
      }],
    } } } }] });
  });

  await page.goto('/kit-demo/transfer/devnet');
  await page.getByRole('button', { name: 'Connect Wallet', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Walley/i }).click();
  const recipient = page.getByRole('textbox', { name: 'Recipient' });
  await expect(recipient).toBeEnabled();

  refreshed = true;
  try {
    await page.reload();
    await expect(page.getByRole('button', { name: /walley-fixture.*ID ending 1 1 1 1/i })).toBeVisible();
    await expect(recipient).toBeEnabled();
    await recipient.fill(recipientParty);
    await page.getByRole('textbox', { name: 'Amount' }).fill('0.01');
    await page.getByRole('button', { name: 'Review transfer' }).click();
    await expect(page.getByText(recipientParty, { exact: true })).toBeVisible();
    const approve = page.getByRole('button', { name: /Approve in wallet/i });
    await expect(approve).toBeEnabled();
    expect(submitted).toHaveLength(0);
    await approve.click();
    await expect(page.getByText('Transaction confirmed on the ledger')).toBeVisible();
    await expect(page.getByText(updateId, { exact: true })).toBeVisible();
    await expect(page.getByText('Transfer completed', { exact: true })).toBeVisible();
    expect(submitted).toHaveLength(1);
    expect(holdingLimits).toEqual(expect.arrayContaining(['1', '1000']));
  } finally {
    completeRefresh();
  }
});
