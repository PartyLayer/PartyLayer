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

// Nuxt's default useCookie decoder parses the JSON envelope into an object, so
// the server read got no string and the SSR hint never rendered.
test('vue-nuxt-pinia: the server reads the cookie as the raw envelope string', () => {
  const app = template('app.vue');
  assert.match(app, /useCookie<string \| null>\('pl_session', \{ decode: \(value\) => decodeURIComponent\(value\) \}\)/);
  assert.match(app, /Last connected as/);
  const session = template('lib/session.ts');
  assert.match(session, /typeof value === 'object'\) return migrateSessionEnvelope\(value\)/,
    'an already-parsed cookie object is still read');
});

// `next lint` is deprecated in Next 15.5 and opens an interactive ESLint setup,
// so it could not run in CI.
test('next-ssr: no interactive `next lint` script; typecheck runs tsc', () => {
  const manifest = JSON.parse(readFileSync(fileURLToPath(new URL('../templates/next-ssr/_package.json', import.meta.url)), 'utf8'));
  assert.equal(Object.values(manifest.scripts).some((script) => /\bnext lint\b/.test(script)), false);
  assert.equal(manifest.scripts.typecheck, 'tsc --noEmit');
});

// axe on the scaffolded pages: document-title, html-has-lang and color-contrast.
test('templates: page title, language and readable attribution/accent colors', () => {
  const nuxt = template('nuxt.config.ts');
  assert.match(nuxt, /title: '\{\{PROJECT_NAME\}\}'/);
  assert.match(nuxt, /htmlAttrs: \{ lang: 'en' \}/);
  const read = (file) => readFileSync(fileURLToPath(new URL(`../templates/${file}`, import.meta.url)), 'utf8');
  for (const file of ['vue-nuxt-pinia/app.vue', 'vanilla/src/style.css']) {
    assert.match(read(file), /\.app a \{ color: rgba\(255, 255, 255, 0\.85\); \}/, file);
  }
  const luminance = (hex) => {
    const [r, g, b] = [0, 2, 4].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255)
      .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const contrast = (a, b) => {
    const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x);
    return (hi + 0.05) / (lo + 0.05);
  };
  for (const file of ['react-tokenization/src/App.css', 'react-dvp/src/App.css']) {
    const css = read(file);
    const accents = [...css.matchAll(/--accent: #([0-9a-f]{6});[\s\S]*?--accent-contrast: #([0-9a-f]{6});/g)];
    assert.ok(accents.length >= 2, file);
    for (const [, accent, text] of accents) assert.ok(contrast(accent, text) >= 4.5, `${file}: #${text} on #${accent}`);
  }
});
