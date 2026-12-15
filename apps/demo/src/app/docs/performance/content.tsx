'use client';

import { useDocs } from '../layout';

export default function PerformancePage() {
  const { H1, H2, H3, P, Code, PrevNext, UL, LI } = useDocs();

  return (
    <>
      <H1>Performance</H1>
      <P>
        This document is anchored to measurements, not advice. Every number here is reproducible with{' '}
        <Code>{'pnpm gate:size'}</Code> (the bundle scenarios) or the commands noted in each section.
      </P>

      <H2 id="measured-baseline-raw-dist-per-package">Measured baseline: raw dist per package</H2>
      <P>
        Total JavaScript shipped in each package{"'"}s <Code>{'dist'}</Code> (CommonJS <Code>{'.js'}</Code> plus
        ESM <Code>{'.mjs'}</Code>), measured at the versions released on 2026-07-26. This is the whole package,
        not what a consumer bundles.
      </P>

      <div style={{ overflowX: 'auto', marginBottom: 24 }}>
        <table style={{
          width: '100%', borderCollapse: 'collapse', fontSize: 13.5,
          fontFamily: 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif',
          border: '1px solid rgba(15,23,42,0.10)', borderRadius: 10, overflow: 'hidden',
        }}>
          <thead>
            <tr style={{ background: '#F5F6F8' }}>
              {['Package', 'dist JS (js + mjs)', 'index.js alone'].map(h => (
                <th key={h} style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 600, color: '#0B0F1A', borderBottom: '1px solid rgba(15,23,42,0.10)', fontSize: 13 }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[
              { pkg: '@partylayer/react', dist: '335 KB', index: '142 KB' },
              { pkg: '@partylayer/sdk', dist: '137 KB', index: '71 KB' },
              { pkg: '@partylayer/provider', dist: '74 KB', index: '37 KB' },
              { pkg: '@partylayer/core', dist: '71 KB', index: '36 KB' },
              { pkg: '@partylayer/react-native', dist: '60 KB', index: '12 KB' },
              { pkg: '@partylayer/session', dist: '52 KB', index: '26 KB' },
              { pkg: '@partylayer/registry-client', dist: '36 KB', index: '18 KB' },
            ].map(r => (
              <tr key={r.pkg} style={{ borderBottom: '1px solid rgba(15,23,42,0.10)' }}>
                <td style={{ padding: '10px 14px', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12.5, color: '#E6B800', fontWeight: 500 }}>{r.pkg}</td>
                <td style={{ padding: '10px 14px', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12.5, color: '#475569' }}>{r.dist}</td>
                <td style={{ padding: '10px 14px', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12.5, color: '#475569' }}>{r.index}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <P>
        Package size is not what a dApp ships. What a dApp ships is the tree shaken, minified, and gzipped cost
        of the exports it actually imports. That is measured below.
      </P>

      <H3>Published installation corrections</H3>
      <P>
        Core 0.16.1, SDK 0.22.1 and React Native 2.0.0 were published on 2026-11-15:
        React connection 36.09 kB, holdings query 467 B, token comparison 336 B, native headless
        23.00 kB, native UI 5.04 kB and browser SDK 53.29 kB gzip. All six existing limits pass
        unchanged. The reviewed compiled files match the public archives;
        see the{' '}
        <a href="https://github.com/PartyLayer/PartyLayer/blob/main/docs/releases/consumer-installation-corrections-2026-11-15.md" style={{ color: 'inherit', textDecoration: 'underline' }}>publication evidence</a>.
        {' '}Actual packed Vite and Next.js builds place the
        private OneSwap hosted profile outside the initial static chunk graph. Discovery can
        prewarm it before a wallet is selected.
      </P>

      <H2 id="the-connect-surface-initial-bundle-picker-chunk-ceiling">The connect surface: initial bundle, picker chunk, ceiling</H2>
      <P>
        Since the connect UI redesign (2026-12-14) the wallet picker is its own chunk. <Code>{'ConnectButton'}</Code>{' '}
        loads it on the first click and prefetches it on hover, focus and when the browser is idle, so the page
        pays for the button only. The size gate measures three numbers for{' '}
        <Code>{'{ PartyLayerProvider, ConnectButton }'}</Code>:
      </P>
      <UL>
        <LI>Initial, dynamic imports excluded (picker, account-panel styles, QR encoder, the 12 lazy catalogs): 25.91 kB, limit 26.05 kB.</LI>
        <LI>After the first open, initial plus the picker chunk (<Code>{'WalletModal'}</Code>): 44.19 kB, limit 44.35 kB.</LI>
        <LI>Ceiling, every lazy chunk inlined so total bytes cannot drift unseen: 55.51 kB, limit 55.65 kB.</LI>
      </UL>
      <P>
        The compact and wide layouts (2026-12-14) added 1.59 kB to the initial entry (the party identicon, the
        button and network-pill styles, the account panel&apos;s markup and nine strings in the two eager catalogs)
        and about 5.3 kB to the picker chunk (both layouts&apos; stylesheet, the two-pane structure, the explainer
        illustration and the dotted QR code). The account panel&apos;s stylesheet is its own small chunk, fetched
        when the account button is hovered or focused.
      </P>
      <P>
        No page loads the ceiling: a visitor downloads at most one of the 12 lazy catalogs. The same initial graph
        measured 29.9 kB before the split. The React Native ui entry is 8.19 kB (limit 8.4 kB) with the account
        sheet and the translatable message table.
      </P>

      <H2 id="what-each-import-scenario-costs">What each import scenario costs</H2>
      <P>The earlier published checkpoint measured approximately 50.10 kB gzip for the SDK (53.5 kB budget),
        50.35 kB for React Native headless (53.75 kB budget), and 36.02 kB for the React connection
        surface (37.5 kB budget). Approved wallet runtimes and official discovery remain lazy chunks. The kit lists wallets on mount, so eligible chunks may load before the picker opens; these budgets exclude async chunks and do not measure total first-load bytes. Native ownership, abort/identity guards and the stable provider facade add about 3.5 kB. Complete transaction
        evidence, combined-only routing and signature echo checks add about 0.34 kB to the shared
        client. Server authentication helpers live in the separate core/authentication subpath.
        Run pnpm gate:size for current results; the comparisons below are dated historical measurements.</P>
      <P>
        Measured with <Code>{'size-limit'}</Code> (esbuild bundler, gzip). Peer dependencies (React, React
        Query, React Native, react-native-svg, AsyncStorage) are treated as external because the consuming app
        already ships them, so each number is PartyLayer{"'"}s marginal contribution. Binary assets imported
        transitively by wallet SDKs (icons, fonts) are mapped to esbuild{"'"}s empty loader, because a web
        bundler emits those as separate files rather than inlining them into the JavaScript bundle.
      </P>
      <P>
        The {'"before"'} column is the same measurement with no <Code>{'sideEffects'}</Code> field declared.
        The{' '}{'"after"'} column is with <Code>{'"sideEffects": false'}</Code> declared on the library
        packages.
      </P>

      <div style={{ overflowX: 'auto', marginBottom: 24 }}>
        <table style={{
          width: '100%', borderCollapse: 'collapse', fontSize: 13.5,
          fontFamily: 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif',
          border: '1px solid rgba(15,23,42,0.10)', borderRadius: 10, overflow: 'hidden',
        }}>
          <thead>
            <tr style={{ background: '#F5F6F8' }}>
              {['Scenario', 'Import', 'Before', 'After', 'Change'].map(h => (
                <th key={h} style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 600, color: '#0B0F1A', borderBottom: '1px solid rgba(15,23,42,0.10)', fontSize: 13 }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[
              { scenario: 'Connect surface', imp: '{ PartyLayerProvider, ConnectButton }', from: '@partylayer/react', before: '47,152 B', after: '29,220 B', change: '-38.0%' },
              { scenario: 'One token hook', imp: '{ useTokenHoldings }', from: '@partylayer/react/query', before: '1,004 B', after: '455 B', change: '-54.7%' },
              { scenario: 'Matching helper', imp: '{ tokenDecimalEquals }', from: '@partylayer/react/query', before: '849 B', after: '283 B', change: '-66.7%' },
              { scenario: 'RN headless', imp: '{ createReactNativeClient }', from: '@partylayer/react-native', before: '42,324 B', after: '42,217 B', change: '-0.25%' },
              { scenario: 'RN ui', imp: '{ ConnectButton }', from: '@partylayer/react-native/ui', before: '2,970 B', after: '2,970 B', change: '0%' },
              { scenario: 'SDK client', imp: '{ createPartyLayer }', from: '@partylayer/sdk', before: '42,130 B', after: '42,022 B', change: '-0.26%' },
            ].map(r => (
              <tr key={r.scenario} style={{ borderBottom: '1px solid rgba(15,23,42,0.10)' }}>
                <td style={{ padding: '10px 14px', color: '#0B0F1A', fontSize: 13, fontWeight: 500 }}>{r.scenario}</td>
                <td style={{ padding: '10px 14px', color: '#475569', fontSize: 13 }}>
                  <Code>{r.imp}</Code> from <Code>{r.from}</Code>
                </td>
                <td style={{ padding: '10px 14px', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12.5, color: '#475569' }}>{r.before}</td>
                <td style={{ padding: '10px 14px', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12.5, color: '#475569' }}>{r.after}</td>
                <td style={{ padding: '10px 14px', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12.5, color: '#E6B800', fontWeight: 500 }}>{r.change}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <P>Reading of the numbers:</P>
      <UL>
        <LI>
          The <Code>{'@partylayer/react'}</Code> package holds many independent hooks and components, so
          declaring it free of load time side effects is what lets a bundler drop the exports a scenario does
          not touch. The connect surface drops 38 percent, and a single token hook or the matching helper drop
          by half or more.
        </LI>
        <LI>
          <Code>{'tokenDecimalEquals'}</Code> reaches 283 B because its module imports nothing. It is now close
          to free, which is the expected result for a pure string comparison helper.
        </LI>
        <LI>
          The React Native and SDK entrypoints barely move. <Code>{'createReactNativeClient'}</Code> and the ui
          {' '}<Code>{'ConnectButton'}</Code> are already single purpose, and <Code>{'createPartyLayer'}</Code>{' '}
          statically wires the built in wallet adapters, which is a deliberate design choice rather than unused
          code a bundler could remove. Their <Code>{'sideEffects'}</Code> declaration is still correct and
          guards against future regressions, but there was little unused code to drop today.
        </LI>
      </UL>

      <H3>The react-native ui scenario and its measurement caveat</H3>
      <P>
        The ui entrypoint imports <Code>{'react-native'}</Code> and <Code>{'react-native-svg'}</Code>, which
        only resolve inside a React Native bundler (Metro), not a web bundler. The size-limit config marks those
        and the other React Native peers as external, so the current 5.04 kB figure is the cost of PartyLayer{"'"}s own
        ui code, not a runnable React Native bundle. The Expo web smoke exercises Metro&apos;s web export;
        native iOS/Android device acceptance is separate. The smoke is described in <Code>{'demos/expo-connect/README.md'}</Code> and in{' '}
        <Code>{'docs/releasing.md'}</Code>.
      </P>

      <H2 id="budgets-and-where-they-are-enforced">Budgets and where they are enforced</H2>
      <P>
        Budgets are set slightly above the current measurement so they act as regression guards rather than
        aspirations that fail on day one. They live in <Code>{'.size-limit.js'}</Code> at the repo root and run
        as the <Code>{'gate:size'}</Code> stage of <Code>{'pnpm gate'}</Code>, right after{' '}
        <Code>{'gate:build'}</Code> (the stage needs the built <Code>{'dist'}</Code>). A change that inflates a
        bundle past its budget fails locally and in CI rather than reaching a consumer.
      </P>

      <div style={{ overflowX: 'auto', marginBottom: 24 }}>
        <table style={{
          width: '100%', borderCollapse: 'collapse', fontSize: 13.5,
          fontFamily: 'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", Inter, Roboto, sans-serif',
          border: '1px solid rgba(15,23,42,0.10)', borderRadius: 10, overflow: 'hidden',
        }}>
          <thead>
            <tr style={{ background: '#F5F6F8' }}>
              {['Scenario', 'Measured', 'Budget', 'Headroom'].map(h => (
                <th key={h} style={{ textAlign: 'left', padding: '10px 14px', fontWeight: 600, color: '#0B0F1A', borderBottom: '1px solid rgba(15,23,42,0.10)', fontSize: 13 }}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {[
              { scenario: 'Connect surface', measured: '36.09 kB', budget: '37.5 kB', headroom: '~3.8%' },
              { scenario: 'One token hook', measured: '467 B', budget: '700 B', headroom: '~33.3%' },
              { scenario: 'Matching helper', measured: '336 B', budget: '500 B', headroom: '~32.8%' },
              { scenario: 'RN headless', measured: '23.00 kB', budget: '53.75 kB', headroom: '~57.2%' },
              { scenario: 'RN ui', measured: '5.04 kB', budget: '5.5 kB', headroom: '~8.4%' },
              { scenario: 'SDK client', measured: '53.29 kB', budget: '53.5 kB', headroom: '~0.4%' },
            ].map(r => (
              <tr key={r.scenario} style={{ borderBottom: '1px solid rgba(15,23,42,0.10)' }}>
                <td style={{ padding: '10px 14px', color: '#0B0F1A', fontSize: 13, fontWeight: 500 }}>{r.scenario}</td>
                <td style={{ padding: '10px 14px', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12.5, color: '#475569' }}>{r.measured}</td>
                <td style={{ padding: '10px 14px', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12.5, color: '#475569' }}>{r.budget}</td>
                <td style={{ padding: '10px 14px', fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 12.5, color: '#475569' }}>{r.headroom}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      <P>
        The large entrypoints currently carry less than 1 percent headroom. Budget changes require explicit
        review of the behavior and measured cost. The
        tiny helper entrypoints carry more relative headroom because a few hundred bytes of normal churn swing
        their percentage sharply.
      </P>
      <P>
        Run the check on its own with <Code>{'pnpm gate:size'}</Code>, or <Code>{'pnpm size'}</Code> during
        development.
      </P>

      <H2 id="tree-shaking-requirements-for-consumers">Tree shaking requirements for consumers</H2>
      <P>
        The budgets above are only achievable if the consuming app lets the bundler shake the tree.
      </P>
      <UL>
        <LI>
          Import named exports from the package or its subpath, for example{' '}
          <Code>{"import { useTokenHoldings } from '@partylayer/react/query'"}</Code>. Every publishable library
          package declares <Code>{'"sideEffects": false'}</Code>, so a bundler may drop any module whose exports
          you do not use.
        </LI>
        <LI>
          Do not use namespace imports such as <Code>{"import * as PartyLayer from '@partylayer/react'"}</Code>.
          A namespace import references the whole module object and prevents the bundler from dropping unused
          exports.
        </LI>
        <LI>
          Use the ESM build. The packages ship both CommonJS and ESM through the <Code>{'exports'}</Code> map,
          and bundlers pick ESM automatically. A CommonJS <Code>{'require'}</Code> cannot be tree shaken.
        </LI>
        <LI>
          Prefer the narrowest subpath. <Code>{'@partylayer/react/query'}</Code> carries the data hooks without
          the connect UI, and <Code>{'@partylayer/react-native'}</Code> (headless) carries no SVG renderer,
          which lives behind <Code>{'@partylayer/react-native/ui'}</Code>.
        </LI>
        <LI>
          The three command line packages (<Code>{'create-partylayer-app'}</Code>,{' '}
          <Code>{'@partylayer/registry-cli'}</Code>, <Code>{'@partylayer/conformance-runner'}</Code>) do not
          declare <Code>{'sideEffects'}</Code> because their entry runs on load by design. They are run as
          commands, not imported, so tree shaking does not apply.
        </LI>
      </UL>

      <H2 id="caching-already-provided-by-the-registry-client">Caching already provided by the registry client</H2>
      <P>
        <Code>{'@partylayer/registry-client'}</Code> implements stale while revalidate caching, so an app does
        not refetch the wallet registry on every call. It is configurable through{' '}
        <Code>{'RegistryClientOptions'}</Code>:
      </P>
      <UL>
        <LI>
          <Code>{'cacheTtl'}</Code> (default 1 hour): while the cached registry is younger than this, it is
          served directly with no network request.
        </LI>
        <LI>
          <Code>{'staleTtl'}</Code> (default 24 hours): once older than <Code>{'cacheTtl'}</Code> but younger
          than <Code>{'staleTtl'}</Code>, the cached copy is served and marked stale while a refresh happens.
        </LI>
        <LI>
          <Code>{'storage'}</Code>: a pluggable adapter, so the cache can persist across sessions rather than
          living only in memory.
        </LI>
      </UL>
      <P>
        These are knobs on the existing client, not something an app has to build.
      </P>

      <H2 id="lazy-loading-already-in-place">Lazy loading already in place</H2>
      <P>
        Heavy or rarely needed modules are loaded on demand with dynamic <Code>{'import'}</Code>, so they never
        enter the initial bundle:
      </P>
      <UL>
        <LI>
          <Code>{'packages/react/src/modal.tsx'}</Code> imports <Code>{'qrcode'}</Code> only when a QR code is
          about to render.
        </LI>
        <LI>
          <Code>{'packages/sdk/src/client.ts'}</Code> imports the <Code>{'OriginNotAllowedError'}</Code> class
          from <Code>{'@partylayer/core'}</Code> only on the error path.
        </LI>
        <LI>
          <Code>{'packages/conformance-runner'}</Code> loads <Code>{'@partylayer/provider'}</Code> and the
          modules under test dynamically at run time.
        </LI>
      </UL>
      <P>
        Popup and hosted wallet runtimes (for example Loop, Walley and Cauri) are separate chunks, but
        they load when the wallet list is first read (<Code>{'listWallets()'}</Code> /{' '}
        <Code>{'prewarm()'}</Code>; the React kit reads the list at mount), not when the picker opens. That is
        deliberate: the connect plan must be ready so the wallet window opens with no await inside the
        user&apos;s click, or the browser blocks the popup. The largest wallet UI chunk stays deferred.
      </P>

      <PrevNext />
    </>
  );
}
