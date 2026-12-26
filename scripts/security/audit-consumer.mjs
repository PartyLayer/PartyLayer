import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

/**
 * Findings accepted for a limited time, each approved by a maintainer and
 * recorded in docs/security-production.md. An exception covers one advisory in
 * one package, only while the listed packages are the only ones that depend on
 * the affected copy, and only until it expires. Everything else still fails.
 * They apply only to an app that installs @partylayer/adapter-walletconnect: the
 * kit alone must pass without any exception.
 */
export const ACCEPTED_ADVISORIES = [{
  advisory: 'https://github.com/advisories/GHSA-mc5p-3gj7-h877',
  package: 'es-toolkit',
  severity: 'high',
  // @walletconnect/core pins es-toolkit 1.45.1 and imports only isEqual from
  // es-toolkit/compat; the advisory is in template.
  dependents: ['@walletconnect/core'],
  expires: '2027-01-25T00:00:00Z',
}];

const isSerious = severity => severity === 'high' || severity === 'critical';

/** The high/critical advisories behind an entry, following its `via` chain. */
function seriousCauses(name, vulnerabilities, seen = new Set()) {
  if (seen.has(name)) return [];
  seen.add(name);
  const entry = vulnerabilities[name];
  return (Array.isArray(entry?.via) ? entry.via : []).flatMap(via => typeof via === 'string'
    ? seriousCauses(via, vulnerabilities, seen)
    : isSerious(via?.severity) ? [{ ...via, dependents: entry.effects }] : []);
}

function isAccepted(cause, now, exceptions) {
  return exceptions.some(exception => cause.url === exception.advisory && cause.name === exception.package &&
    cause.severity === exception.severity && now < new Date(exception.expires) &&
    Array.isArray(cause.dependents) && cause.dependents.length > 0 &&
    cause.dependents.every(name => exception.dependents.includes(name)));
}

/** Inspect the actual clean consumer graph, not workspace dev peers. */
export function inspectConsumerAudit(report, now = new Date(), exceptions = []) {
  const counts = report?.metadata?.vulnerabilities;
  if (report?.error || report?.auditReportVersion !== 2 || !counts || !report.vulnerabilities ||
    typeof report.vulnerabilities !== 'object' || Array.isArray(report.vulnerabilities) ||
    !['info', 'low', 'moderate', 'high', 'critical'].every(key => Number.isSafeInteger(counts[key]) && counts[key] >= 0)) {
    throw new Error('npm audit returned an invalid report; dependency security was not verified');
  }
  const entries = Object.values(report.vulnerabilities);
  if (entries.some(entry => !['info', 'low', 'moderate', 'high', 'critical'].includes(entry?.severity))) throw new Error('Unknown audit severity');
  const serious = Object.keys(report.vulnerabilities).filter(name => isSerious(report.vulnerabilities[name].severity));
  const causes = serious.map(name => seriousCauses(name, report.vulnerabilities));
  // A finding passes only when its cause is known and every cause is accepted.
  if (counts.high + counts.critical !== serious.length || causes.some(list => !list.length || !list.every(cause => isAccepted(cause, now, exceptions)))) {
    throw new Error('The clean consumer has high/critical dependency findings; inspect its saved audit report');
  }
  return { ...counts, accepted: [...new Set(causes.flat().map(cause => cause.url))] };
}

export async function auditConsumer(directory, reportPath, exceptions = []) {
  let result; let failure;
  try {
    result = await promisify(execFile)('npm', ['audit', '--omit=dev', '--audit-level=high', '--json', '--registry=https://registry.npmjs.org'],
      { cwd: directory, timeout: 120_000, maxBuffer: 16 * 1024 * 1024 });
  } catch (error) { result = error; failure = error; }
  await mkdir(dirname(reportPath), { recursive: true });
  await writeFile(reportPath, result.stdout ?? JSON.stringify({ error: 'npm audit did not produce a report' }));
  const counts = inspectConsumerAudit(JSON.parse(result.stdout ?? '{}'), new Date(), exceptions);
  // npm audit exits 1 when it reports findings; that is expected only for accepted ones.
  if (failure && !(failure.code === 1 && counts.accepted.length)) throw new Error('npm audit command failed; dependency security was not verified');
  for (const { advisory, expires } of exceptions.filter(({ advisory }) => counts.accepted.includes(advisory))) {
    console.warn(`Accepted until ${expires.slice(0, 10)}: ${advisory} (see docs/security-production.md)`);
  }
  console.log(`Clean consumer audit: ${counts.critical} critical, ${counts.high} high, ${counts.moderate} moderate. Full report: ${reportPath}`);
  return counts;
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  if (!process.argv[2] || !process.argv[3]) throw new Error('Usage: node audit-consumer.mjs <consumer-directory> <report-path>');
  await auditConsumer(resolve(process.argv[2]), resolve(process.argv[3]));
}
