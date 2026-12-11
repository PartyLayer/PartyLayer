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
const instrument = { admin: `DSO::1220${'3'.repeat(64)}`, id: 'Amulet' };
const cors = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization,content-type',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
};

test('Walley reviews a transfer after reload with an older cached registry', async ({ page, context, request }) => {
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
  await context.route('https://api.dev.walley.cc/v1/proxy/**', async route => {
    const call = route.request();
    if (call.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    expect(await call.headerValue('authorization')).toBe(`Bearer ${session.accessToken}`);
    if (call.url().endsWith('/v2/state/ledger-end')) return route.fulfill({ headers: cors, json: { offset: 42 } });
    expect(call.url()).toMatch(/\/v2\/state\/active-contracts$/);
    expect(call.postDataJSON()).toMatchObject({ activeAtOffset: 42 });
    return route.fulfill({ headers: cors, json: [{ contractEntry: { JsActiveContract: { createdEvent: {
      contractId: 'funded-holding', interfaceViews: [{
        interfaceId: 'fixture:Splice.Api.Token.HoldingV1:Holding', viewStatus: { code: 0 },
        viewValue: { owner: session.partyId, instrumentId: instrument, amount: '2', lock: null },
      }],
    } } } }] });
  });

  await page.goto('/devnet-transfer');
  await page.getByRole('button', { name: 'Connect Wallet', exact: true }).click();
  await page.getByRole('dialog').getByRole('button', { name: /Walley/i }).click();
  const recipient = page.getByRole('textbox', { name: 'Recipient' });
  await expect(recipient).toBeEnabled();

  refreshed = true;
  try {
    await page.reload();
    await expect(page.getByRole('button', { name: /walley.*111111/i })).toBeVisible();
    await expect(recipient).toBeEnabled();
    await recipient.fill(recipientParty);
    await page.getByRole('textbox', { name: 'Amount' }).fill('0.01');
    await page.getByRole('button', { name: 'Review transfer' }).click();
    await expect(page.getByText(recipientParty, { exact: true })).toBeVisible();
    await expect(page.getByRole('button', { name: /Approve in wallet/i })).toBeEnabled();
  } finally {
    completeRefresh();
  }
});
