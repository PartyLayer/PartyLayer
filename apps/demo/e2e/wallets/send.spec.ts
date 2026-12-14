import { test, expect, type Page } from '@playwright/test';

// Browser fixtures for the registry and CIP-0103 protocol. Actual account
// login, passkey approval and ledger confirmation are tracked separately.
const SEND_KERNEL_ID = 'ldmohiccoioolenadmogclhoklmanpgi';
const SEND_INSTALL_URL = 'https://chromewebstore.google.com/detail/send-connect/' + SEND_KERNEL_ID;
const NETWORKS = ['mainnet', 'testnet', 'devnet'] as const;

const BUILD_SPECIFIC_KERNEL_ID = 'lpnfhpbpmlobjlgkdmnjieeihjmihhjd';

interface InjectArgs {
  kernelId: string;
  kernelUrl: string;
  kernelUserUrl: string;
}

function buildCantonStub(args: InjectArgs): string {
  // Returned as a string so we can pass it to addInitScript; the body
  // runs in the page context and assigns window.canton before any app
  // code executes.
  return `(() => {
    const args = ${JSON.stringify(args)};
    const status = {
      kernel: {
        id: args.kernelId,
        clientType: 'browser',
        url: args.kernelUrl,
        userUrl: args.kernelUserUrl,
      },
      isConnected: false,
      isNetworkConnected: true,
      network: { networkId: 'canton:mainnet', ledgerApi: { baseUrl: args.kernelUrl } },
    };
    const provider = {
      request: async (req) => {
        if (!req || typeof req !== 'object') throw new Error('bad request');
        const m = req.method;
        if (m === 'status' || m === 'isConnected' || m === 'connect') return status;
        if (m === 'getActiveNetwork') return status.network;
        throw new Error('mock not configured for ' + m);
      },
      on: () => undefined,
      off: () => undefined,
      removeListener: () => undefined,
    };
    Object.defineProperty(window, 'canton', { value: provider, configurable: true, writable: true });
  })();`;
}

const SEND_CANONICAL: InjectArgs = {
  kernelId: SEND_KERNEL_ID,
  kernelUrl: 'https://api-mainnet.cantonwallet.com',
  kernelUserUrl: 'https://cantonwallet.com',
};

const SEND_BUILD_SPECIFIC: InjectArgs = {
  kernelId: BUILD_SPECIFIC_KERNEL_ID,
  kernelUrl: 'https://api-mainnet.cantonwallet.com',
  kernelUserUrl: 'https://cantonwallet.com',
};

async function openWalletModal(page: Page): Promise<void> {
  await page.goto('/');
  await page.getByRole('heading', { name: /One SDK for every/i }).waitFor({ timeout: 15000 });
  await page.getByRole('button', { name: /Connect Wallet/i }).first().click();
  await expect(page.getByRole('dialog').getByRole('heading', { name: /Connect Wallet/i })).toBeVisible({
    timeout: 5000,
  });
}

test.describe('Send Connect registry and discovery', () => {
  test.describe('canonical Send install', () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(buildCantonStub(SEND_CANONICAL));
    });

    test('the canonical Send provider has one registry card on the Devnet landing page', async ({ page }) => {
      await openWalletModal(page);
      const modal = page.getByRole('dialog');
      await expect(modal.getByRole('button', { name: /^Send CIP-0103/i })).toHaveCount(1);
      await expect(modal.getByText(SEND_KERNEL_ID)).toHaveCount(0);
    });

    // Match the actual showcase channel and network. Config-dependent Bron
    // remains an explicit exception; a registry entry alone is not usable setup.
    const REGISTRY_PATH = '/registry/v1/beta/registry.json';

    /**
     * The one wallet the demo cannot register an adapter for. Not a defect and
     * not a data problem: `buildDemoAdapters()` omits it on purpose, and the SDK
     * then hides it because clicking it could only throw.
     */
    const UNCONNECTABLE = {
      id: 'bron',
      label: /^Bron/i,
      why: 'needs real OAuth credentials a public demo cannot ship, so the demo registers no adapter for it',
    };

    /**
     * Read the registry the demo actually serves, rather than the repo file or a
     * hand-copied list. This is the same bytes the SDK fetches, so the test and
     * the product cannot disagree about what a wallet is called.
     */
    async function registryWallets(page: Page): Promise<{ id: string; name: string; supportedNetworks: string[] }[]> {
      const res = await page.request.get(REGISTRY_PATH);
      expect(res.ok(), `${REGISTRY_PATH} must be served by the demo`).toBe(true);
      const body = (await res.json()) as { wallets: { id: string; name: string; supportedNetworks: string[] }[] };
      expect(body.wallets.length, 'registry must not be empty').toBeGreaterThan(1);
      return body.wallets;
    }

    /** Escape a display name so a wallet called "OneSwap V2" cannot act as a regex. */
    function literal(name: string): RegExp {
      return new RegExp(name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), 'i');
    }

    test('every configured Devnet wallet is offered despite the detected Mainnet provider', async ({ page }) => {
      const wallets = await registryWallets(page);
      const connectable = wallets.filter((w) => w.supportedNetworks.includes('devnet') && w.id !== UNCONNECTABLE.id);
      expect(connectable.length, 'the exception must not be the whole registry').toBeGreaterThan(3);

      await openWalletModal(page);
      const modal = page.getByRole('dialog');

      // Matched on the name the REGISTRY declares, which is what the picker
      // renders. A rename therefore moves both sides at once instead of reading
      // as a wallet that vanished.
      for (const w of connectable) {
        await expect(
          modal.locator('button').filter({ hasText: literal(w.name) }).first(),
          `"${w.name}" (${w.id}) supports Devnet and has the required runtime/configuration`,
        ).toBeVisible({ timeout: 5000 });
      }
    });

    test('Bron is hidden because the demo cannot register it — gated, not lost', async ({ page }) => {
      // The distinction this test exists to draw. Both halves are required:
      // present in the registry (so the data is intact) AND absent from the
      // picker (so the SDK gated it). Assert only the second and a wallet
      // silently dropped from the registry would read as correct behaviour.
      const ids = (await registryWallets(page)).map((w) => w.id);
      expect(ids, `${UNCONNECTABLE.id} must still be IN the registry`).toContain(UNCONNECTABLE.id);

      await openWalletModal(page);
      const modal = page.getByRole('dialog');
      await expect(
        modal.getByText(UNCONNECTABLE.label),
        `${UNCONNECTABLE.id} must NOT be offered: it ${UNCONNECTABLE.why}`,
      ).toHaveCount(0);
    });

    test('the rule is registration, not transport class', async ({ page }) => {
      // The control that makes the test above a rule rather than a coincidence.
      // Cantor8 sits in the SAME class as Bron — no announce transport, so it
      // too can only connect through an adapter the app registers. The demo
      // registers it, so it is visible. The only variable separating it from
      // Bron is registration; without this, "Bron is hidden" would be equally
      // consistent with the SDK hiding every adapter-backed wallet, which would
      // be a real defect. Nightly used to be the second control, but it now
      // connects over the generic announce path on Mainnet only (registry
      // transport "announce", supportedNetworks ["mainnet"]), so it is neither
      // in this class nor offered on this Devnet page.
      await openWalletModal(page);
      const modal = page.getByRole('dialog');
      for (const label of [/^Cantor8/i]) {
        await expect(
          modal.getByText(label).first(),
          'a same-class wallet WITH a registered adapter must stay visible',
        ).toBeVisible({ timeout: 5000 });
      }
    });
  });

  test.describe('developer-mode Send install (build-specific kernel.id)', () => {
    test.beforeEach(async ({ page }) => {
      await page.addInitScript(buildCantonStub(SEND_BUILD_SPECIFIC));
    });

    test('the picker keeps one Send card for a legacy build-specific provider', async ({ page }) => {
      await openWalletModal(page);
      const modal = page.getByRole('dialog');
      await expect(modal.getByRole('button', { name: /^Send CIP-0103/i })).toHaveCount(1);
      await expect(modal.getByText(BUILD_SPECIFIC_KERNEL_ID)).toHaveCount(0);
    });
  });

  test('both public catalogs declare the same three networks and announce transport', async ({ request }) => {
    for (const channel of ['stable', 'beta']) {
      const response = await request.get(`/registry/v1/${channel}/registry.json`);
      expect(response.ok()).toBe(true);
      const registry = await response.json();
      const send = registry.wallets.find((wallet: { id: string }) => wallet.id === 'send');
      expect(send).toBeDefined();
      expect(send.name).toBe('Send');
      expect(send.supportedNetworks).toEqual([...NETWORKS]);
      expect(send.adapter.transport).toBe('announce');
    }
  });

  for (const network of NETWORKS) {
    test(`offers the official Send installation on ${network}`, async ({ page }) => {
      await page.goto(`/kit-demo?network=${network}`);
      await expect(page.getByRole('combobox', { name: 'Canton network' }))
        .toHaveAccessibleDescription(new RegExp(`^${network}$`, 'i'));
      await page.getByRole('button', { name: 'Connect Wallet', exact: true }).first().click();
      const modal = page.getByRole('dialog', { name: 'Connect Wallet', exact: true });
      await modal.getByRole('button', { name: /^Send CIP-0103/i }).click();
      await expect(page.locator(`a[href="${SEND_INSTALL_URL}"]`)).toBeVisible({ timeout: 15000 });
    });
  }

  test('CIP-0103 reports the actual Send network when it differs from the dApp', async ({ page }) => {
    await page.addInitScript((id) => {
      const network = { networkId: 'canton:mainnet' };
      let connected = false;

      window.addEventListener('canton:requestProvider', () => {
        window.dispatchEvent(new CustomEvent('canton:announceProvider', {
          detail: { id, target: id, name: 'Send Connect', rdns: 'it.send.connect' },
        }));
      });

      window.addEventListener('message', (event) => {
        if (event.source !== window || event.origin !== location.origin || event.data?.target !== id) return;
        if (event.data.type === 'SPLICE_WALLET_EXT_PING') {
          window.postMessage({ type: 'SPLICE_WALLET_EXT_ACK', target: id }, location.origin);
          return;
        }
        const request = event.data.type === 'SPLICE_WALLET_REQUEST' ? event.data.request : null;
        if (!request?.id) return;
        if (request.method === 'connect') connected = true;
        const results: Record<string, unknown> = {
          connect: { isConnected: true, isNetworkConnected: true },
          status: { connection: { isConnected: connected }, provider: { id }, network },
          getActiveNetwork: network,
          getPrimaryAccount: { partyId: 'send-fixture::party', primary: true, ...network },
        };
        window.postMessage({
          type: 'SPLICE_WALLET_RESPONSE',
          response: { jsonrpc: '2.0', id: request.id, result: results[request.method] ?? null },
        }, location.origin);
      });
    }, SEND_KERNEL_ID);

    await page.goto('/kit-demo?network=devnet');
    await page.getByRole('button', { name: 'Connect Wallet', exact: true }).first().click();
    await page.getByRole('dialog').getByRole('button', { name: /^Send CIP-0103/i }).click();
    await expect(page.getByText('canton:mainnet', { exact: true })).toBeVisible();
    // The picker stays open on its network-mismatch view instead of closing
    // on the new session, so the user sees what to switch.
    const dialog = page.getByRole('dialog', { name: 'Connect Wallet', exact: true });
    await expect(dialog.getByText('Wrong network', { exact: true })).toBeVisible();
    // The mismatch copy names both networks in readable form (the typed error copy
    // per code maps canton:da-mainnet to "Mainnet"), so it still says which network
    // the wallet is actually on and which one the app requires.
    await expect(dialog).toContainText(/Your wallet is on Mainnet\. This app requires Devnet\./);
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    const wrongNetwork = page.getByRole('button', { name: 'Wrong network', exact: true });
    await expect(wrongNetwork).toBeVisible();
    await wrongNetwork.click();
    await expect(page.getByText(/switch to (canton:da-)?devnet in your wallet, then reconnect/i)).toBeVisible();
  });

  test('the Send page links to the demo on every supported network', async ({ page }) => {
    await page.goto('/wallets/send');
    for (const network of NETWORKS) {
      const label = network[0].toUpperCase() + network.slice(1);
      await expect(page.getByRole('link', { name: `Try on ${label}` }))
        .toHaveAttribute('href', `/kit-demo?network=${network}`);
    }
  });

});
