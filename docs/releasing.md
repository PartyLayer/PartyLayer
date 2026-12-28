# Release Process

This document describes how to cut releases and publish packages for PartyLayer.

The [owner-approved release workflow](./trusted-publishing.md) is the
publication contract. It has completed a real tokenless CLI release. Other packages
require their trust settings to be audited and activated before their first staged
release; do not bypass the owner gate or create publishing tokens for them.

## Versioning Strategy

We follow [Semantic Versioning](https://semver.org/):

- **Patch** (x.x.1): Bug fixes, internal refactoring, non-breaking changes
- **Minor** (x.1.0): New features, backward-compatible API additions
- **Major** (1.0.0): Breaking changes to public API

### What Constitutes a Breaking Change?

- Removing or renaming public API methods/types
- Changing method signatures (parameters, return types)
- Removing exported types/constants
- Changing error codes or error behavior
- Removing adapter capabilities

### What Does NOT Constitute a Breaking Change?

- Adding new methods/types to public API
- Adding optional parameters
- Internal refactoring
- Bug fixes that restore intended behavior
- Registry schema updates (registry is versioned separately)

## Release Workflow

### 1. Create Changeset

When making changes that affect packages:

```bash
pnpm changeset
```

This will:
- Prompt you to select affected packages
- Ask for change type (patch/minor/major)
- Create a changeset file in `.changeset/`

> **Enforced by the gate.** `pnpm gate:release-changeset` fails when a publishable
> package's shipping content (its `src/`, a shipped `files` directory such as
> `create-partylayer-app/templates`, or a consumer-facing `package.json` field) changed
> since its last release tag but no changeset covers it. This is what stops a fix from
> merging and then never shipping. If a change genuinely needs no release (a revert, a
> moved comment), record that with an empty changeset, `pnpm changeset --empty`, rather
> than inventing a version bump. See [scripts/gate/README.md](../scripts/gate/README.md).

### 2. Update Changeset Files

Edit the generated changeset file to add a clear description:

```markdown
---
"@partylayer/sdk": patch
---

Fixed session restoration bug when wallet adapter doesn't support restore
```

### 3. Version Packages

When ready to release:

```bash
pnpm version-packages
```

This:
- Writes the missing changesets for compatible third-party dependency updates
- Updates package.json versions based on changesets
- Generates CHANGELOG.md entries
- Removes used changeset files
- Refreshes package versions in the generated public AI reference

### 4. Commit and Push

```bash
git add .
git commit -m "chore: version packages"
git push
```

### 5. Create Release PR

Create a PR with the version bump. After review and merge:

### 6. Prepare, approve and publish packages

Wait for CI, the regression gate, browser compatibility and CodeQL to pass on the
exact merged `main` commit. As the owner, dispatch **Owner-approved npm publishing**
with the explicit package list. Its `publish=false` default prepares files without
any npm write. When selected packages have verified direct-publishing connections,
`publish=true` prepares the files and waits for the owner's single GitHub approval
in `npm-release`.

Review that run's versions, dependency order and SHA-512 manifest before approving.
The isolated job publishes the exact files through OIDC, disables lifecycle hooks,
requires provenance and checks public registry integrity/tag after each write.
The npm account keeps 2FA; initial connection/security setup can require package-
specific MFA, while releases through this model need no second npm approval.
Follow the [full owner-approved procedure](./trusted-publishing.md#prepare-and-publish-a-release).
The existing `npm-stage.yml` workflow remains a two-approval alternative for
unmigrated packages; its connections stay stage-only.

Never use the legacy local `pnpm release` / `changeset publish` command to bypass
this workflow. Versioning and packing happen with pnpm, which expands workspace
ranges in the tarballs. The publishing job submits those exact files rather than
repacking them with npm or publishing the source directory.

Verify registry integrity, provenance, `latest` and a clean public installation
before recording a release as complete. Package-version tags and the GitHub Release
are created automatically from the publish receipt once the publishing run succeeds.
Publication of one package does not complete a coordinated release: approve
internal dependencies in the recorded order and verify the entire selected set.

## How PartyLayer is described

`scripts/identity.json` holds the one description of PartyLayer. `pnpm gen:readme` writes
it into the root README and every published package's README, and the site's metadata and
`/llms.txt` read it when they build. `pnpm gate:readme` fails when a README differs. After
changing it, also update the GitHub repository description and topics, which need a
maintainer's access: `gh repo edit PartyLayer/PartyLayer --description "..."`.

## Process notes

Pull requests always target `main`. If a change depends on work that is not merged yet,
merge that first and then branch from `main`, rather than stacking one feature branch on
another. A stacked pull request can be closed or silently absorbed when its base branch
lands, so the change never reaches `main` even though the pull request badge shows as
merged. Keeping the base as `main` also ensures CI runs on the pull request.

Before merging when `main` has moved, review the current merge result and resolve
conflicts against the latest `main`. A stale branch does not inherently revert
unrelated changes, but an incorrect conflict resolution or copied generated file
can reintroduce old behavior. Confirm that the final diff contains only the
intended changes, then run the required checks on that exact head.

## Registry Updates

Registry updates are separate from package releases. See [Registry Operations](./registry-ops.md).

## Scaffold Templates

The `create-partylayer-app` templates (in `packages/create-partylayer-app/templates/*`)
pin the `@partylayer/*` versions a scaffolded app installs. A major bump (or, for a 0.x
package, a breaking minor) of `@partylayer/react`, `@partylayer/vue`, `@partylayer/sdk`,
`@partylayer/session`, or `@partylayer/core` MUST update the matching pins in each
template's `_package.json`, or new users scaffold a version behind. When a package gains a
new required peer (for example react v2 adding `@tanstack/react-query`), add it to the
relevant templates too.

This is enforced by `pnpm gate:templates` (part of the main gate): it fails when a
template's range cannot resolve to the current workspace version. If the gate fails after
a version bump, update the template pins in the same change.

## React Native web smoke (required before publishing @partylayer/react-native)

`@partylayer/react-native` loads its optional peers (react-native-svg, react-native
Linking, AsyncStorage) through static imports so a bundler can see them. The unit tests
inject those modules through test seams, so they CANNOT catch a reversion to
bundler-invisible loading, which fails only in a real bundle. Before publishing this
package, run the Expo demo web smoke, which bundles the ui and asserts it renders:

```bash
cd demos/expo-connect
pnpm run prepare-local && pnpm install --ignore-workspace
pnpm run web-smoke
```

It must exit 0 (wallet list opens, react-native-svg and Image renderers both work, no
uncaught page error). If it fails, the module loading regressed; do not publish.

## Local production UI acceptance

A hosting account or Vercel preview login is not required for code, package or UI
validation. From the repository root:

```bash
pnpm build
pnpm --filter partylayer-demo start --port 43173 --hostname 127.0.0.1
```

Open `http://127.0.0.1:43173/kit-demo`. Check the actual supported wallet list,
Vala's beta label, default PartyLayer attribution, search, language/RTL,
keyboard focus containment and Escape restoration, and mobile overflow. Rebuild
and restart the local server after changing production code; reload the browser
before collecting evidence. Record the commit and checks separately from the
live wallet matrix. Production UI acceptance uses the real catalog, without a
mock connected account.

Use `pnpm gate` for the automated workspace, packed-consumer and controlled
browser checks. Wallet approval and ledger tests may require an origin allowed
by the vendor; localhost UI checks do not establish that a production-origin
wallet authorization, transfer or swap works.

## Default wallet release validation

The broader product milestones and completion criteria are tracked in the
[Canton wallet platform roadmap](./platform-roadmap.md). The default catalog release
does not close those milestones. Live wallet tests, including Loop, are deferred
to the final acceptance stage at the maintainer's request.

The public catalog is tested across stable/beta and devnet/testnet/mainnet. Its
network filters and capability filters must agree with the active integration.
`pnpm gate` also packs all public packages, installs the packed React entry in a
clean npm consumer, checks ESM/CommonJS/SSR, and builds packed CLI-generated
Next.js and Vite apps. These are automated integration checks, not proof of a
successful live wallet approval or ledger commit.

The 2026-10-24 code review also adds four axe accessibility scenarios to the PR
browser suite, plus ten docs axe/reflow cases across desktop and 320 px mobile.
It rejects contradictory execution command IDs in both normalized
receipts and the native provider facade. The installed Vala runtime is covered
with controlled HTTP/popup tests. See [acceptance evidence](./wallet-acceptance.md)
for the exact scope, the outstanding VoiceOver run and actual Devnet test areas.
These checks do not complete the live matrix below.

Live observations in this review (2026-10-23, production `33898ef`; the candidate
in PR #343 has separate automated coverage and has not inherited these live results):

| Wallet | Live result in this review | Live ledger submission |
| --- | --- | --- |
| Vala | Devnet connect, message signature returned, reload/restore and disconnect passed | Pending valid vendor-provided Devnet transaction/test dApp |
| Console | Devnet connection timed out after Chrome restart; unlock/readiness check pending | Not tested |
| Cauri | Devnet connect, message signature returned, saved session redisplayed after reload, and disconnect passed | Not tested |
| Send | Test account available; Mainnet test pending | Not tested |
| 5N Loop | Devnet sign request reached wallet UI; wallet reported `Could not unlock private key`, also reproduced with the official Loop SDK alone | Not tested |
| Walley | Test account available; live test pending | Not tested |
| OneSwap | Maintainer reports prior successful use; repeat login test omitted at their request | Not retested |
| Cantor8 | Live test access not established in this review | Not tested |
| Nightly | Live test access not established in this review | Not tested |
| Bron | Enterprise test access not established in this review | Not tested |
| WalletConnect | Paired wallet/relay live test not established in this review | Not tested |

Vala's post-sign requests page reported `DAPP_API_ENABLED` disabled even though the
message signature returned to PartyLayer. This warning does not establish that
message signing failed, or that transaction submission works. Returned signature
bytes alone are not an independent cryptographic verification against the wallet's
public key. Keep Vala marked beta and update these results after the remaining
tests; do not describe the full wallet matrix as live-verified.

The verification runner deliberately skips four browser-required adapter
conformance suites in CI. The native provider conformance gate and mocked browser
tests do not replace those live/extension checks. The separate extension-isolation
record remains in `apps/demo/e2e/manual-runs.json`; do not mark it passed without
running the named specs against recorded extension versions.

## Wallet SDK maintenance

`.github/dependabot.yml` checks supported wallet SDK dependencies every day at
09:00 Europe/Istanbul, including weekends. It opens update PRs and advances the
manifest minimum and pnpm lockfile together. Patch and minor updates are grouped
separately; major releases remain individual PRs. The configuration covers the
public SDK, legacy integrations and workspace lockfile, including Canton dApp SDK,
Loop, Console, Cantor8, Walley, Cauri, OneSwap, Vala and WalletConnect.

These PRs use the same build, unit, conformance, packed-consumer and browser gates
as product changes. Review changed public APIs, approved loader pins and
registry metadata before merging. A patch or minor update needs no changeset:
`pnpm version-packages` writes it. A major update needs one written by hand. A newly
published vendor version is an update candidate; a compatible, tested version is what
PartyLayer ships.

The candidate uses official discovery **1.15.0** for browser-native connections
and reviewed Canton dApp SDK **1.14.0** for the existing WalletConnect compatibility path.
Native cached sessions need one explicit reconnect when the official provider hint
is absent. Native `asProvider` Ledger API reads now return raw JSON; review
[the migration guide](./protocol-ownership.md#storage-and-api-migration) before release. Walley's
1.2.0 runtime still requires its **^0.24.0** peer, explicitly supplied as 0.24.0
by the default SDK. Keep that compatibility path isolated until the vendor changes
its contract; a blanket upgrade would introduce a peer mismatch. See
[Protocol ownership](./protocol-ownership.md) for the reviewed public APIs and
remaining migration gates. Neither version pin establishes live relay acceptance.
See the [Dependabot configuration reference](https://docs.github.com/en/code-security/reference/supply-chain-security/dependabot-options-reference).

## Pre-Release Checklist

- [ ] All tests pass (`pnpm test`)
- [ ] Build succeeds (`pnpm build`)
- [ ] Lint passes (`pnpm lint`)
- [ ] Type check passes (`pnpm typecheck`)
- [ ] Registry signatures verified (`pnpm registry:verify`)
- [ ] Scaffold templates up to date (`pnpm gate:templates`)
- [ ] React Native web smoke passes if `@partylayer/react-native` changed (`cd demos/expo-connect && pnpm run web-smoke`)
- [ ] Changesets created for all changes
- [ ] CHANGELOG.md reviewed
- [ ] Documentation updated if needed

## Documentation release alignment

READMEs name no release version, so they cannot go stale: the npm badge shows it.
Recheck the install commands against npm after publication; an `@latest` tag alone
is not evidence.

Keep the homepage, site installation/quick-start pages, root/SDK/React/CLI READMEs
and generated template guides aligned. Run `pnpm gate:docs-drift`,
`pnpm gate:readme` and `pnpm gate:templates`. The wallet table is generated from
the registry plus actual SDK capabilities; use `pnpm gen:readme` instead of editing
its marked sections. Document runtime inclusion separately from wallet login,
network support, capability limits and completed live acceptance.

After changing wallet metadata, run `pnpm gen:readme`. `/llms.txt` and
`/llms-full.txt` are not committed files: the site generates them at build time from
the docs pages (`apps/demo/content/docs`), the entry-point package manifests and both
registry channels, so a release build always serves the versions it was built from.
`pnpm gate:ai-docs` (part of the required docs gate and the demo prebuild) checks those
inputs. `llms-full.txt` includes the actual React guide examples, which are compiled by
the same snippet gate as the public site. Do not introduce a separate AI-only API example.

## Post-Release

- [ ] Verify packages published to npm
- [ ] Update demo app if needed
- [ ] Announce release (if major/minor)

### Known post-publish delay: `npm create partylayer-app` E404

For a few minutes after a publish, `npm create partylayer-app@latest` can fail with
`npm error 404 … create-partylayer-app-<version>.tgz` even though `latest` already
points at the new version. The registry's CDN edge cached a 404 for the tarball URL
(a request made before the tarball existed); the same URL with any query string
returns 200. It clears on its own, in about five minutes in the 2026-12-14 release.
Nothing in the package is wrong, so do not republish. Before announcing a release,
wait until `curl -sI https://registry.npmjs.org/create-partylayer-app/-/create-partylayer-app-<version>.tgz`
returns 200, and avoid requesting that tarball URL before the publish completes.

## Public entry-guide and discovery checks

`pnpm gate:docs-drift` includes `pnpm gate:docs-snippets`, which compiles actual installation, quick-start, landing, SSR and Canton migration snippets against the public declarations. Run it after changing a public example; building the docs page alone only checks its string rendering. The browser discovery suite also checks that the playground serves useful initial HTML and still hydrates into the connection UI.

The daily public growth workflow includes bounded HTTP/canonical/robots checks for the sitemap URLs and compares both deployed AI references against the repository output. Its technical health results are separate from Search Console processing, Googlebot access, AI citations and search ranking. See the [growth roadmap](./growth/roadmap.md).
