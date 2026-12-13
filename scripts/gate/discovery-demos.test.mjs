/** Every approved discovery wallet ships in the public SDK, used by all demos. */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const root = new URL('../../', import.meta.url);
const read = p => readFileSync(new URL(p, root), 'utf8');
const registry = JSON.parse(read('registry/v1/beta/registry.json'));
const sdk = JSON.parse(read('packages/sdk/package.json'));
const loaders = read('packages/sdk/src/default-wallets.ts');
const sdkBuild = read('packages/sdk/tsup.config.ts');

function assertPrivateLoader(specifier, entry) {
  assert.ok(loaders.includes(`import('${specifier}')`), `${entry} needs its reviewed private lazy loader`);
  assert.ok(sdkBuild.includes(`'internal/${entry}': 'src/${entry}.ts'`), 'the SDK must compile the private entry');
  assert.ok(sdkBuild.includes(`'${specifier}'`), 'the build must preserve the private lazy import');
  assert.deepEqual(sdk.imports[specifier], {
    types: `./dist/internal/${entry}.d.ts`,
    import: `./dist/internal/${entry}.mjs`,
    require: `./dist/internal/${entry}.js`,
  });
}

for (const wallet of registry.wallets.filter(w => w.adapter.transport === 'discovery-adapter')) {
  test(`public SDK includes the reviewed default loader for ${wallet.id}`, () => {
    const pkg = wallet.adapter.type;
    if (wallet.id === 'oneswap') {
      // The upstream runtime requires an incompatible old core. Our independently
      // implemented protocol profile ships inside the existing SDK; upstream is
      // pinned only as the blackbox interoperability oracle used by its tests.
      assert.equal(pkg, '@oneswap/wallet-cip0103-adapter');
      assert.equal(sdk.dependencies[pkg], undefined, 'the incompatible vendor runtime must stay out of production');
      assert.match(sdk.devDependencies[pkg] ?? '', /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/, 'keep the interoperability oracle pinned');
      assertPrivateLoader('#partylayer-hosted-wallet-profiles', 'hosted-wallet-profiles');
      assert.ok(loaders.includes('createOneSwapHostedAdapter({'), 'the loader must construct the hosted transport');
      assert.ok(!loaders.includes(`import('${pkg}')`), 'the production loader cannot execute the incompatible vendor SDK');
    } else {
      const pin = wallet.id === 'supanova' ? sdk.devDependencies[pkg] : sdk.dependencies[pkg];
      assert.match(pin ?? '', /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/,
        `${pkg} must be reviewed and pinned in packages/sdk/package.json`);
      if (wallet.id === 'supanova') {
        assert.equal(sdk.dependencies[pkg], undefined, 'vendor React 19 peer must stay out of consumer installs');
        assert.ok(sdkBuild.includes('noExternal: [/^@edel-finance\\/supanova-/]'), 'bundle the private runtime');
      }
      if (['cauri', 'loop', 'supanova', 'vala', 'walley'].includes(wallet.id)) {
        const entry = `hosted-${wallet.id}`;
        assertPrivateLoader(`#partylayer-${entry}`, entry);
        const source = read(`packages/sdk/src/${entry}.ts`);
        assert.ok(source.includes(`from '${pkg}'`) || source.includes(`import('${pkg}')`),
          `the private integration must use ${pkg}`);
        assert.ok(!loaders.includes(pkg), `${pkg} must remain behind the private entry`);
      } else {
        assert.ok(loaders.includes(`import('${pkg}')`), `${pkg} needs an approved lazy loader`);
      }
    }
    assert.match(loaders, new RegExp(`\\b${wallet.id}:\\s*async`));
  });
}

// Loop's hosted profile ships before its registry entry moves to the discovery
// path (the entry still names the bundled adapter), so check its wiring now.
test('public SDK ships the hosted Loop profile behind its private lazy entry', () => {
  const pkg = '@fivenorth/loop-sdk';
  assert.match(sdk.dependencies[pkg] ?? '', /^\d+\.\d+\.\d+(?:-[\w.-]+)?$/, `${pkg} must be pinned exactly`);
  assert.equal(sdk.dependencies[pkg], JSON.parse(read('packages/adapters/loop/package.json')).dependencies[pkg].replace(/^\^/, ''),
    'the profile and the bundled adapter must use the same Loop SDK');
  assertPrivateLoader('#partylayer-hosted-loop', 'hosted-loop');
  assert.ok(read('packages/sdk/src/hosted-loop.ts').includes(`from '${pkg}'`), `the profile must use ${pkg}`);
  assert.ok(!loaders.includes(pkg), `${pkg} must remain behind the private entry`);
  assert.match(loaders, /\bloop:\s*async/);
});

for (const [app, source] of [
  ['demo', 'src/app/content.tsx'],
  ['demo', 'src/app/kit-demo/page.tsx'],
  ['tokenization', 'src/App.tsx'],
  ['dvp', 'src/App.tsx'],
]) {
  test(`${app}/${source} uses the same public default catalog as npm consumers`, () => {
    const content = read(`apps/${app}/${source}`);
    assert.ok(content.includes('PartyLayerKit'));
    assert.doesNotMatch(content, /\badapters\s*=/, 'adapters replaces defaults; use additionalAdapters to extend');
    const deps = JSON.parse(read(`apps/${app}/package.json`)).dependencies;
    assert.ok(deps['@partylayer/react']);
    assert.ok(!deps['@partylayer/demo-adapters']);
  });
}
