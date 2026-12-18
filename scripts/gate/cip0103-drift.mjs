#!/usr/bin/env node
/**
 * CIP-0103 upstream drift check (nightly: `cip0103-drift`).
 *
 * `pnpm gate` proves PartyLayer matches the CIP-0103 OpenRPC definition and
 * the reference dApp SDK AS VENDORED AND PINNED in this repository. It cannot
 * see the standard or the reference SDK move. This check can: it fails, with
 * a message that says what moved and what to do, when
 *   - api-specs/openrpc-dapp-api.json or openrpc-dapp-remote-api.json on
 *     splice-wallet-kernel main differs from the vendored copy in
 *     packages/conformance-runner/src/openrpc, or
 *   - @canton-network/dapp-sdk on npm has a newer version than the one the
 *     parity test pins (tests/cip0103-parity/package.json).
 * A failure is not a regression in PartyLayer. It is the signal to re-verify:
 * vendor the new files or bump the pin, run `pnpm gate:cip0103-parity`, and
 * fix or list every new difference.
 *
 * Needs the network, so it runs nightly, never in `pnpm gate`.
 */
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const VENDORED = join(ROOT, 'packages/conformance-runner/src/openrpc');
const UPSTREAM = 'https://raw.githubusercontent.com/hyperledger-labs/splice-wallet-kernel/main/api-specs';
const PIN_FILE = join(ROOT, 'tests/cip0103-parity/package.json');

const sha256 = (text) => createHash('sha256').update(text).digest('hex');
const problems = [];

for (const file of ['openrpc-dapp-api.json', 'openrpc-dapp-remote-api.json']) {
  const local = readFileSync(join(VENDORED, file), 'utf8');
  const response = await fetch(`${UPSTREAM}/${file}`);
  if (!response.ok) {
    problems.push(`Could not read upstream ${file}: HTTP ${response.status}. Check ${UPSTREAM}/${file} by hand.`);
    continue;
  }
  const remote = await response.text();
  if (sha256(remote) !== sha256(local)) {
    let version = 'unknown';
    try { version = JSON.parse(remote).info.version; } catch { /* reported below as a difference anyway */ }
    let ours = 'unknown';
    try { ours = JSON.parse(local).info.version; } catch { /* idem */ }
    problems.push(
      `The CIP-0103 OpenRPC definition moved: upstream ${file} (version ${version}) differs from the vendored copy (version ${ours}).\n` +
      `  Vendor it into packages/conformance-runner/src/openrpc/${file}, update the commit in packages/conformance-runner/src/openrpc/README.md,\n` +
      '  then run `pnpm gate:cip0103-parity` and fix or list every new difference.',
    );
  }
}

const pinned = JSON.parse(readFileSync(PIN_FILE, 'utf8')).devDependencies['@canton-network/dapp-sdk'];
let latest;
try {
  latest = execFileSync('npm', ['view', '@canton-network/dapp-sdk', 'version'], { encoding: 'utf8' }).trim();
} catch (error) {
  problems.push(`Could not read the latest @canton-network/dapp-sdk from npm: ${error.message}`);
}
if (latest && latest !== pinned) {
  problems.push(
    `The reference dApp SDK moved: @canton-network/dapp-sdk ${latest} is on npm, the parity test pins ${pinned}.\n` +
    '  Bump it in tests/cip0103-parity/package.json, run `pnpm gate:cip0103-parity`, and fix or list every new difference.',
  );
}

if (problems.length) {
  console.error(`CIP-0103 upstream drift (${problems.length}):\n\n${problems.join('\n\n')}`);
  process.exit(1);
}
console.log(`CIP-0103 upstream unchanged: OpenRPC files match the vendored copies, @canton-network/dapp-sdk ${pinned} is the latest.`);
