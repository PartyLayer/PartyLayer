#!/usr/bin/env node
/**
 * PartyLayer Conformance Runner CLI
 * 
 * Runs adapter conformance tests and generates reports.
 */

import { program } from 'commander';
import { readFileSync, writeFileSync, existsSync } from 'fs';
import { loadAdapter } from './loader';
import { runConformanceTests, createMockContext } from './tests';
import { generateReport, formatReportText, type ConformanceReport } from './report';

// Inject the package metadata at build time so installed bins need no runtime
// package.json path assumptions, regardless of the emitted module format.
declare const __CLI_VERSION__: string;

program
  .name('partylayer-conformance')
  .description('Run conformance tests for PartyLayer wallet adapters')
  .version(__CLI_VERSION__);

program
  .command('run')
  .description('Run conformance tests for an adapter')
  .requiredOption('--adapter <packageOrPath>', 'Adapter package name or path')
  .option('--network <network>', 'Network to use', 'devnet')
  .option('--registryUrl <url>', 'Registry URL (optional)')
  .option('--output <path>', 'Output JSON report path', 'conformance-report.json')
  .action(async (options) => {
    try {
      console.log(`Loading adapter: ${options.adapter}`);
      const adapter = await loadAdapter(options.adapter);

      console.log(`Running conformance tests for: ${adapter.name} (${adapter.walletId})`);
      const context = createMockContext();
      context.network = options.network as 'devnet' | 'testnet' | 'mainnet';

      const startTime = Date.now();
      const testResults = await runConformanceTests(adapter, context);

      const report = generateReport(
        {
          walletId: adapter.walletId,
          name: adapter.name,
        },
        testResults,
        startTime
      );

      // Write JSON report
      writeFileSync(options.output, JSON.stringify(report, null, 2));
      console.log(`\nReport written to: ${options.output}`);

      // Print human-readable summary
      console.log('\n' + formatReportText(report));

      // Exit with error code if tests failed
      if (report.results.failed > 0) {
        process.exit(1);
      }
    } catch (err) {
      console.error('Error running conformance tests:', err);
      process.exit(1);
    }
  });

program
  .command('report')
  .description('Format and display a conformance report')
  .requiredOption('--input <path>', 'Input JSON report path')
  .action((options) => {
    try {
      if (!existsSync(options.input)) {
        console.error(`Report file not found: ${options.input}`);
        process.exit(1);
      }

      const reportJson = readFileSync(options.input, 'utf-8');
      const report = JSON.parse(reportJson) as ConformanceReport;

      console.log(formatReportText(report));

      if (report.results.failed > 0) {
        process.exit(1);
      }
    } catch (err) {
      console.error('Error reading report:', err);
      process.exit(1);
    }
  });

program
  .command('run-cip0103')
  .description('Run CIP-0103 conformance tests against a Provider')
  .option('--output <path>', 'Output JSON report path', 'cip0103-report.json')
  .action(async (options) => {
    try {
      const { runCIP0103ConformanceTests, formatCIP0103Report } = await import('./cip0103-tests');
      const { PartyLayerProvider, createProviderBridge } = await import('@partylayer/provider');

      console.log('Running CIP-0103 conformance tests...');

      // PartyLayer's native provider, routing to an in-memory reference wallet
      // (the same construction `pnpm gate:conformance` checks).
      const provider = new PartyLayerProvider({
        walletProvider: { id: 'reference', provider: createProviderBridge(referenceClient()), source: 'injected' },
      });
      const report = await runCIP0103ConformanceTests(provider, {
        prepareExecuteParams: { commands: [{ CreateCommand: { templateId: '#reference:Main:Asset', createArguments: {} } }], commandId: 'cli-conformance-1' },
      });

      writeFileSync(options.output, JSON.stringify(report, null, 2));
      console.log(`\nReport written to: ${options.output}`);
      console.log('\n' + formatCIP0103Report(report));

      if (report.failed > 0) {
        process.exit(1);
      }
    } catch (err) {
      console.error('Error running CIP-0103 conformance tests:', err);
      process.exit(1);
    }
  });

/** An in-memory wallet client behind the bridge: one session, honest receipts. */
function referenceClient() {
  const session = {
    sessionId: 'sess-reference', walletId: 'reference', partyId: 'reference::1220aa', network: 'devnet',
    expiresAt: Number.MAX_SAFE_INTEGER, capabilitiesSnapshot: ['connect', 'signMessage', 'submitTransaction', 'ledgerApi'],
  };
  let connected = false;
  return {
    connect: async () => { connected = true; return session; },
    disconnect: async () => { connected = false; },
    getActiveSession: async () => (connected ? session : null),
    signMessage: async () => ({ signature: 'reference-signature' }),
    signTransaction: async () => { throw new Error('combined-only reference wallet'); },
    submitTransaction: async (_params: unknown, options?: { requestCommandId?: string }) => ({
      submittedAt: 0, commandId: options?.requestCommandId ?? 'reference-command',
      updateId: `1220${'cd'.repeat(32)}`, completionOffset: 1,
    }),
    ledgerApi: async () => ({ response: JSON.stringify({ offset: 1 }) }),
    getRegistryStatus: () => null,
    on: () => () => {},
  };
}

program.parse();
