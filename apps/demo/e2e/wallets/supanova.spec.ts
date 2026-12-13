import { generateKeyPairSync, sign as signBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';

const gateway = 'https://connect-devnet.supanova.app';
const approvalOrigin = 'https://staging.supanova.app';
const token = 'fixture-supanova-session';
const network = { networkId: 'canton:devnet' };
const { publicKey, privateKey } = generateKeyPairSync('ed25519');
const account = {
  partyId: `supanova-fixture::1220${'1'.repeat(64)}`, primary: true, ...network,
  publicKey: publicKey.export({ format: 'der', type: 'spki' }).subarray(-32).toString('base64'),
};
const connectedStatus = {
  provider: { id: 'supanova', providerType: 'remote', url: `${gateway}/v1/rpc` },
  connection: { isConnected: true, isNetworkConnected: true },
  network,
};
const message = 'Hello Canton from PartyLayerKit!';
const signature = signBytes(null, Buffer.from(message, 'utf8'), privateKey).toString('base64');
const admin = `DSO::1220${'2'.repeat(64)}`;
const recipient = `supa-recipient::1220${'3'.repeat(64)}`;
const updateId = `1220${'4'.repeat(64)}`;
const factoryId = 'supanova-test-factory';
const factoryInterface = '#splice-api-token-transfer-instruction-v1:Splice.Api.Token.TransferInstructionV1:TransferFactory';
const headers = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization,content-type',
  'access-control-allow-methods': 'POST,OPTIONS',
};

test('Supanova runs the hosted CIP-0103 session from the picker', async ({ page, context }) => {
  let connects = 0;
  let signs = 0;
  let submissions = 0;
  let commandId: string | undefined;
  let choiceArgument: unknown;
  await context.route('https://scan.sv-1.dev.global.canton.network.sync.global/registry/**', route => {
    if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    if (route.request().url().endsWith('/metadata/v1/info')) return route.fulfill({ headers, json: { adminId: admin } });
    const { choiceArguments } = route.request().postDataJSON();
    expect(choiceArguments.transfer).toMatchObject({
      sender: account.partyId, receiver: recipient, amount: '0.01', inputHoldingCids: ['fixture-holding'],
    });
    return route.fulfill({ headers, json: {
      factoryId, choiceContext: { choiceContextData: { values: {} }, disclosedContracts: [] },
    } });
  });
  await page.addInitScript(({ gateway, token, connectedStatus }) => {
    // Keep the shipped provider and popup code. Stand in only for the SSE
    // connection that would otherwise require a live authenticated wallet.
    class FixtureEventSource extends EventTarget {
      readonly readyState = 1;
      private readonly deliver = (event: Event) => this.dispatchEvent(new MessageEvent(
        (event as CustomEvent).detail.name,
        { data: JSON.stringify([(event as CustomEvent).detail.payload]) },
      ));
      constructor(url: URL) {
        super();
        if (url.origin !== gateway || url.pathname !== '/v1/rpc/events' || url.searchParams.get('token') !== token) {
          throw new Error('Unexpected Supanova event stream');
        }
        window.addEventListener('test:supanova-sse', this.deliver);
        queueMicrotask(() => this.dispatchEvent(new MessageEvent('statusChanged', {
          data: JSON.stringify([connectedStatus]),
        })));
      }
      close() { window.removeEventListener('test:supanova-sse', this.deliver); }
    }
    const NativeEventSource = window.EventSource;
    Object.defineProperty(window, 'EventSource', { value: function (url: string | URL, options?: EventSourceInit) {
      const endpoint = new URL(url, location.href);
      return endpoint.origin === gateway ? new FixtureEventSource(endpoint) : new NativeEventSource(url, options);
    } });
  }, { gateway, token, connectedStatus });
  await context.route(`${approvalOrigin}/connect/**`, route => route.fulfill({
    contentType: 'text/html',
    body: `<h1>Supanova fixture approval</h1>
      <button disabled>Approve</button><button disabled>Reject</button>
      <script>
        const requestId = new URL(location.href).searchParams.get('requestId');
        addEventListener('message', event => {
          if (event.source !== opener || event.data.type !== 'SUPANOVA_CONNECT_OPENER' ||
              event.data.requestId !== requestId) return;
          for (const button of document.querySelectorAll('button')) button.disabled = false;
          document.querySelector('button').onclick = () => {
            if (requestId === 'fixture-connect') opener.postMessage({
              type: 'SPLICE_WALLET_IDP_AUTH_SUCCESS', requestId, token: ${JSON.stringify(token)}
            }, event.origin);
          };
        });
      </script>`,
  }));
  await context.route(`${gateway}/**`, async route => {
    const request = route.request();
    if (request.method() === 'OPTIONS') return route.fulfill({ status: 204, headers });
    expect(new URL(request.url()).pathname).toBe('/v1/rpc');
    const { id, method, params } = request.postDataJSON();
    const authenticated = await request.headerValue('authorization') === `Bearer ${token}`;
    let result: unknown;
    switch (method) {
      case 'connect':
        expect(authenticated).toBe(false);
        connects++;
        result = {
          ...connectedStatus.connection, isConnected: false, isNetworkConnected: false,
          userUrl: `${approvalOrigin}/connect/connect?requestId=fixture-connect`,
        };
        break;
      case 'status':
        result = authenticated ? connectedStatus : {
          provider: connectedStatus.provider, connection: { isConnected: false, isNetworkConnected: false },
        };
        break;
      case 'getActiveNetwork':
        result = network;
        break;
      case 'getPrimaryAccount':
        expect(authenticated).toBe(true);
        result = account;
        break;
      case 'listAccounts':
        expect(authenticated).toBe(true);
        result = [account];
        break;
      case 'disconnect':
        expect(authenticated).toBe(true);
        result = null;
        break;
      case 'signMessage':
        expect(authenticated).toBe(true);
        expect(params).toEqual({ message });
        signs++;
        result = { messageId: `fixture-sign-${signs}`, userUrl: `${approvalOrigin}/connect/sign?requestId=fixture-sign-${signs}` };
        break;
      case 'prepareExecute':
        expect(authenticated).toBe(true);
        expect(params.actAs).toEqual([account.partyId]);
        expect(params.commands).toHaveLength(1);
        expect(params.commands[0].ExerciseCommand).toMatchObject({
          templateId: factoryInterface, contractId: factoryId, choice: 'TransferFactory_Transfer',
        });
        submissions++;
        commandId = params.commandId;
        choiceArgument = params.commands[0].ExerciseCommand.choiceArgument;
        result = { userUrl: `${approvalOrigin}/connect/execute?requestId=fixture-transfer` };
        break;
      case 'ledgerApi':
        expect(authenticated).toBe(true);
        if (params.resource === '/v2/state/ledger-end') {
          result = { offset: 42 };
        } else if (params.resource === '/v2/state/active-contracts') {
          result = [{ contractEntry: { JsActiveContract: { createdEvent: {
            contractId: 'fixture-holding',
            interfaceViews: [{
              interfaceId: 'fixture:Splice.Api.Token.HoldingV1:Holding', viewStatus: { code: 0 },
              viewValue: { owner: account.partyId, instrumentId: { admin, id: 'Amulet' }, amount: '2', lock: null },
            }],
          } } } }];
        } else {
          expect(params.resource).toBe('/v2/updates/update-by-id');
          expect(params.body).toEqual({
            updateId,
            updateFormat: { includeTransactions: {
              transactionShape: 'TRANSACTION_SHAPE_LEDGER_EFFECTS',
              eventFormat: { filtersByParty: { [account.partyId]: { cumulative: [
                { identifierFilter: { InterfaceFilter: { value: { interfaceId: factoryInterface, includeInterfaceView: false } } } },
              ] } }, verbose: false },
            } },
          });
          result = { update: { Transaction: { value: {
            updateId, commandId, events: [{ ExercisedEvent: { value: {
              contractId: factoryId, choice: 'TransferFactory_Transfer', choiceArgument,
              exerciseResult: { output: { tag: 'TransferInstructionResult_Completed', value: { receiverHoldingCids: ['fixture-result'] } } },
            } } }],
          } } } };
        }
        break;
      default:
        throw new Error(`Unexpected Supanova method: ${method}`);
    }
    return route.fulfill({ headers, json: { jsonrpc: '2.0', id, result } });
  });
  const connect = () => page.getByRole('button', { name: 'Connect Wallet', exact: true }).first();
  const sign = () => page.getByRole('button', { name: 'Sign "Hello Canton"', exact: true });
  await page.goto('/kit-demo');
  await connect().click();
  const wallet = page.getByRole('dialog').getByRole('button', { name: /Supanova Wallet/i });
  await expect(wallet).toBeVisible();
  const connectionPopup = page.waitForEvent('popup');
  await wallet.click();
  const popup = await connectionPopup;
  await expect(popup).toHaveURL(`${approvalOrigin}/connect/connect?requestId=fixture-connect`);
  await popup.getByRole('button', { name: 'Approve', exact: true }).click();
  await expect(sign()).toBeVisible();
  expect(connects).toBe(1);

  for (const [index, approve] of [true, false].entries()) {
    const messageId = `fixture-sign-${index + 1}`;
    const signingPopup = page.waitForEvent('popup');
    await sign().click();
    const approval = await signingPopup;
    await expect(approval).toHaveURL(`${approvalOrigin}/connect/sign?requestId=${messageId}`);
    await approval.getByRole('button', { name: approve ? 'Approve' : 'Reject', exact: true }).click();
    const payload = approve ? { messageId, status: 'signed', signature }
      : { messageId, status: 'failed', error: { code: 4001, message: 'User rejected the request' } };
    await page.evaluate(payload => window.dispatchEvent(new CustomEvent('test:supanova-sse', {
      detail: { name: 'messageSignature', payload },
    })), payload);
    await expect(page.getByText(approve ? signature : /User rejected/i)).toBeVisible();
  }
  expect(signs).toBe(2);
  await page.reload();
  await expect(sign()).toBeVisible();
  expect(connects).toBe(1);
  expect(context.pages()).toHaveLength(1);

  await page.goto('/kit-demo/transfer/devnet');
  await page.getByRole('textbox', { name: 'Recipient' }).fill(recipient);
  await page.getByRole('textbox', { name: 'Amount' }).fill('0.01');
  await page.getByRole('button', { name: 'Review transfer' }).click();
  await expect(page.getByText(recipient, { exact: true })).toBeVisible();
  expect(submissions).toBe(0);
  const transferPopup = page.waitForEvent('popup');
  await page.getByRole('button', { name: /Approve in wallet/i }).click();
  const transferApproval = await transferPopup;
  await expect(transferApproval).toHaveURL(`${approvalOrigin}/connect/execute?requestId=fixture-transfer`);
  await transferApproval.getByRole('button', { name: 'Approve', exact: true }).click();
  await page.evaluate(({ commandId, updateId }) => window.dispatchEvent(new CustomEvent('test:supanova-sse', {
    detail: { name: 'txChanged', payload: { commandId, status: 'executed', payload: { updateId, completionOffset: 43 } } },
  })), { commandId, updateId });
  await expect(page.getByText('Transaction confirmed on the ledger')).toBeVisible();
  await expect(page.getByText(updateId, { exact: true })).toBeVisible();
  expect(submissions).toBe(1);
  expect(connects).toBe(1);
  await transferApproval.close();
  await page.getByRole('navigation', { name: 'Test navigation' }).locator('button[aria-haspopup="menu"]').click();
  const disconnected = page.waitForResponse(response => response.url() === `${gateway}/v1/rpc` &&
    response.request().method() === 'POST' && response.request().postDataJSON().method === 'disconnect');
  await page.getByRole('menuitem', { name: 'Disconnect' }).click();
  await disconnected;
  await page.evaluate(status => window.dispatchEvent(new CustomEvent('test:supanova-sse', {
    detail: { name: 'statusChanged', payload: {
      ...status, connection: { isConnected: false, isNetworkConnected: false },
    } },
  })), connectedStatus);
  await expect(connect()).toBeVisible();
  await page.reload();
  await expect(connect()).toBeVisible();
  expect(connects).toBe(1);
});
