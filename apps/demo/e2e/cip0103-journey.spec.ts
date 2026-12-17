/**
 * The CIP-0103 user journey on the real kit UI (gate: part of `test:e2e:pr`).
 *
 * A user comes in, connects, reads their account and network, signs a
 * message, submits a transaction and follows it to the ledger, reloads, and
 * disconnects, on both connection paths:
 *   - Path A: a browser extension that announces itself;
 *   - Path B: an official provider SDK handed to the kit, reached through the
 *     discovery client.
 * The wallet is the spec-exact fixture in ./cip0103-journey (openrpc-dapp-api.json
 * 0.5.0). The failure branches: a user rejection (4001), a ledger rejection
 * (-32003, TRANSACTION_REJECTED, never a user rejection), an unknown outcome
 * (no resubmit until the user acknowledges it) and a wallet on another network.
 */
import { expect, test, type Page } from '@playwright/test';
import { spawn, type ChildProcess } from 'node:child_process';
import { createServer } from 'node:net';
import { join } from 'node:path';

// Playwright runs from apps/demo (as the other specs assume).
const HARNESS = join(process.cwd(), 'e2e', 'cip0103-journey', 'serve.mjs');
const PARTY = `journey-user::1220${'ab'.repeat(32)}`;
const UPDATE_1 = `1220${'01'.repeat(32)}`;

let server: ChildProcess | undefined;
let base = '';

function freePort(): Promise<number> {
  return new Promise((resolvePort, reject) => {
    const probe = createServer();
    probe.once('error', reject);
    probe.listen(0, '127.0.0.1', () => {
      const address = probe.address();
      probe.close(() => resolvePort(typeof address === 'object' && address ? address.port : 0));
    });
  });
}

test.beforeAll(async () => {
  const port = await freePort();
  server = spawn(process.execPath, [HARNESS], {
    env: { ...process.env, JOURNEY_HARNESS_PORT: String(port) },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  await new Promise<void>((ready, fail) => {
    const timer = setTimeout(() => fail(new Error('The journey harness did not start within 60 s')), 60_000);
    server!.stdout!.on('data', (chunk: Buffer) => {
      if (String(chunk).includes('[journey-harness] ready')) { clearTimeout(timer); ready(); }
    });
    server!.once('exit', (code) => { clearTimeout(timer); fail(new Error(`The journey harness exited with ${code}`)); });
  });
  base = `http://127.0.0.1:${port}`;
});

test.afterAll(() => {
  server?.kill();
});

const PATHS = [
  { path: 'A', key: 'a', wallet: 'Journey Extension Wallet' },
  { path: 'B', key: 'b', wallet: 'Journey Official Wallet' },
] as const;

type Key = (typeof PATHS)[number]['key'];

async function setWallet(page: Page, key: Key, change: Record<string, unknown>): Promise<void> {
  await page.evaluate(([k, c]) => Object.assign((window as unknown as { __journey: Journey }).__journey[k as 'a' | 'b'], c), [key, change] as const);
}

async function received(page: Page, key: Key): Promise<string[]> {
  return page.evaluate((k) => (window as unknown as { __journey: Journey }).__journey[k as 'a' | 'b'].received.map((r) => r.method), key);
}

async function connect(page: Page, wallet: string): Promise<void> {
  await page.getByRole('button', { name: /connect/i }).first().click();
  // Step 1: the picker lists the wallet.
  const entry = page.getByRole('dialog').getByText(wallet, { exact: true });
  await expect(entry).toBeVisible();
  await entry.click();
}

/** The wallet controls the harness exposes (cip0103-journey/main.tsx). */
type Journey = Record<'a' | 'b', { sign: string; execute: string; networkId: string; received: Array<{ method: string }> }>;

for (const { path, key, wallet } of PATHS) {
  test.describe(`Path ${path}: ${wallet}`, () => {
    test('connects, signs, submits to the ledger, restores after a reload and disconnects', async ({ page }) => {
      await page.goto(base);
      // Steps 1-2: pick the wallet and connect.
      await connect(page, wallet);
      // Step 3: the account and network the wallet reported.
      await expect(page.getByTestId('status')).toHaveText('connected');
      await expect(page.getByTestId('party')).toHaveText(PARTY);
      await expect(page.getByTestId('network')).toHaveText('canton:da-devnet');
      await expect(page.getByTestId('mismatch')).toHaveText('');

      // Step 4: signMessage returns the wallet's { signature }.
      await page.getByTestId('sign').click();
      await expect(page.getByTestId('signature')).toHaveText('sig:journey');
      expect(await received(page, key)).toContain('signMessage');

      // Step 5: the transaction reaches the ledger, followed pending → signed → executed.
      await page.getByTestId('submit').click();
      await expect(page.getByTestId('receipt')).toHaveText(JSON.stringify({ commandId: 'journey-1', updateId: UPDATE_1 }));
      await expect.poll(async () => JSON.parse(await page.getByTestId('statuses').textContent() ?? '[]')
        .filter((s: { commandId?: string }) => s.commandId === 'journey-1')
        .map((s: { status: string; updateId?: string }) => (s.updateId ? `${s.status}:${s.updateId}` : s.status)))
        .toEqual(['pending', 'submitted', `committed:${UPDATE_1}`]);

      // Step 6: a reload restores the session without a new login.
      const connectsBefore = (await received(page, key)).filter((m) => m === 'connect').length;
      await page.reload();
      await expect(page.getByTestId('status')).toHaveText('connected');
      await expect(page.getByTestId('party')).toHaveText(PARTY);
      // The wallet state was reloaded with the page: count from its new log.
      expect((await received(page, key)).filter((m) => m === 'connect')).toHaveLength(0);
      expect(connectsBefore).toBe(1);
      await page.getByTestId('sign').click();
      await expect(page.getByTestId('signature')).toHaveText('sig:journey');

      // Step 7: disconnect.
      await page.getByTestId('disconnect').click();
      await expect(page.getByTestId('status')).toHaveText('disconnected');
      await expect(page.getByTestId('party')).toHaveText('');
      expect(await received(page, key)).toContain('disconnect');
    });

    test('reports a user rejection as USER_REJECTED and a ledger rejection as TRANSACTION_REJECTED', async ({ page }) => {
      await page.goto(base);
      await connect(page, wallet);
      await expect(page.getByTestId('status')).toHaveText('connected');

      await setWallet(page, key, { sign: 'userRejects' });
      await page.getByTestId('sign').click();
      await expect(page.getByTestId('sign-error')).toContainText('USER_REJECTED');
      await expect(page.getByTestId('signature')).toHaveText('');

      await setWallet(page, key, { execute: 'userRejects' });
      await page.getByTestId('submit').click();
      await expect(page.getByTestId('submit-error')).toContainText('USER_REJECTED');

      await setWallet(page, key, { execute: 'ledgerRejects' });
      await page.getByTestId('submit').click();
      await expect(page.getByTestId('submit-error')).toContainText('TRANSACTION_REJECTED');
      await expect(page.getByTestId('submit-error')).not.toContainText('USER_REJECTED');
      await expect(page.getByTestId('outcome')).toHaveText('failed');
      await expect(page.getByTestId('unresolved')).toHaveText('false');
      await expect(page.getByTestId('status')).toHaveText('connected');
    });

    test('holds every resubmit after an unknown outcome until the user acknowledges it', async ({ page }) => {
      await page.goto(base);
      await connect(page, wallet);
      await expect(page.getByTestId('status')).toHaveText('connected');

      await setWallet(page, key, { execute: 'unknown' });
      await page.getByTestId('submit').click();
      await expect(page.getByTestId('outcome')).toHaveText('unknown');
      await expect(page.getByTestId('unresolved')).toHaveText('true');
      const submits = async () => (await received(page, key)).filter((m) => m.startsWith('prepareExecute')).length;
      const sent = await submits();

      // A second click sends nothing.
      await setWallet(page, key, { execute: 'ok' });
      await page.getByTestId('submit').click();
      await expect(page.getByTestId('submit-error')).toContainText('UNRESOLVED_TRANSACTION');
      expect(await submits()).toBe(sent);

      // After the user checked the ledger and acknowledged it, the next submit goes out.
      await page.getByTestId('acknowledge').click();
      await expect(page.getByTestId('unresolved')).toHaveText('false');
      await page.getByTestId('submit').click();
      await expect(page.getByTestId('receipt')).toContainText('"commandId":"journey-3"');
      expect(await submits()).toBe(sent + 1);
    });

    test('flags a wallet on another network and sends it nothing to sign or submit', async ({ page }) => {
      await page.goto(base);
      await setWallet(page, key, { networkId: 'canton:da-mainnet' });
      await connect(page, wallet);
      // The picker says which network the wallet is on and offers a reconnect.
      const dialog = page.getByRole('dialog');
      await expect(dialog.getByRole('heading', { name: 'Wrong network' })).toBeVisible();
      await expect(dialog.getByText('Your wallet is on Mainnet. This app requires Devnet.', { exact: false })).toBeVisible();
      await expect(dialog.getByRole('button', { name: 'Reconnect' })).toBeVisible();
      // The session stays visible so the user can switch networks or disconnect,
      // and the app is told which network the wallet is on.
      await expect(page.getByTestId('mismatch')).toHaveText('canton:da-devnet canton:da-mainnet');
      await dialog.getByRole('button', { name: 'Close' }).click();
      await page.getByTestId('sign').click();
      await expect(page.getByTestId('sign-error')).toContainText('NETWORK_MISMATCH');
      await page.getByTestId('submit').click();
      await expect(page.getByTestId('submit-error')).toContainText('NETWORK_MISMATCH');
      await expect(page.getByTestId('receipt')).toHaveText('');
      const methods = await received(page, key);
      expect(methods).not.toContain('signMessage');
      expect(methods.filter((m) => m.startsWith('prepareExecute'))).toEqual([]);
    });
  });
}
