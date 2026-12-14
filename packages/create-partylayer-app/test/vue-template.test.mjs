import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const template = (file) => readFileSync(fileURLToPath(new URL(`../templates/vue-nuxt-pinia/${file}`, import.meta.url)), 'utf8');

// "Connect Wallet" used to call connect() with no wallet: without the first catalog
// wallet installed it did nothing visible, because the session store records a
// failed connect in lastError instead of throwing.
test('vue-nuxt-pinia: Connect Wallet opens a picker and connects the chosen wallet', () => {
  const app = template('app.vue');
  assert.match(app, /\$partylayer\.listWallets\(\)/, 'the page lists the wallets');
  assert.match(app, /v-for="wallet in wallets"/, 'one button per wallet');
  assert.match(app, /sessionStore\.connect\(\{ walletId \}\)/, 'connects the wallet the user picked');
  assert.doesNotMatch(app, /sessionStore\.connect\(\)/, 'never a connect without a wallet');
  assert.match(template('plugins/partylayer.client.ts'), /provide: \{ partylayer: client \}/);
});

test('vue-nuxt-pinia: a failed connect is shown, not swallowed', () => {
  assert.match(template('stores/session.ts'), /lastError/);
  assert.match(template('app.vue'), /role="alert"[^>]*>[\s\S]*sessionStore\.lastError\?\.message/);
});
