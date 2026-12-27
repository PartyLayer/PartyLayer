import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ACCEPTED_ADVISORIES, inspectConsumerAudit } from './audit-consumer.mjs';

const report = () => ({ auditReportVersion: 2, vulnerabilities: {}, metadata: { vulnerabilities: { info: 0, low: 0, moderate: 1, high: 0, critical: 0 } } });
test('permits documented moderate findings without pretending they are zero', () => {
  assert.equal(inspectConsumerAudit(report()).moderate, 1);
});
test('blocks high/critical findings even if aggregate counts disagree with advisory entries', () => {
  for (const severity of ['high', 'critical']) {
    const a = report(); a.metadata.vulnerabilities[severity] = 1; assert.throws(() => inspectConsumerAudit(a), /high\/critical/);
    const b = report(); b.vulnerabilities.affected = { severity }; assert.throws(() => inspectConsumerAudit(b), /high\/critical/);
  }
});
test('fails closed on network/authentication errors, missing counts, unknown formats and severities', () => {
  for (const value of [{}, { ...report(), error: { code: 'E401' } }, { ...report(), auditReportVersion: 3 },
    { ...report(), vulnerabilities: { module: { severity: 'unrecognized' } } },
    { ...report(), metadata: { vulnerabilities: { ...report().metadata.vulnerabilities, high: -1 } } }]) {
    assert.throws(() => inspectConsumerAudit(value));
  }
});

/** The real shape: es-toolkit through @walletconnect/core up to our package. */
function walletConnectReport() {
  const [exception] = ACCEPTED_ADVISORIES;
  const value = report();
  value.vulnerabilities = {
    'es-toolkit': { severity: 'high', via: [{ name: 'es-toolkit', severity: 'high', url: exception.advisory }], effects: ['@walletconnect/core'] },
    '@walletconnect/core': { severity: 'high', via: ['es-toolkit'], effects: ['@partylayer/react'] },
    '@partylayer/react': { severity: 'high', via: ['@walletconnect/core'], effects: [] },
  };
  value.metadata.vulnerabilities.high = 3;
  return value;
}
const during = new Date('2026-12-27T00:00:00Z');

test('accepts the recorded es-toolkit advisory through WalletConnect, and reports it', () => {
  assert.deepEqual(inspectConsumerAudit(walletConnectReport(), during, ACCEPTED_ADVISORIES).accepted, [ACCEPTED_ADVISORIES[0].advisory]);
  assert.deepEqual(inspectConsumerAudit(report(), during).accepted, []);
});
test('the kit alone gets no exception', () => {
  assert.throws(() => inspectConsumerAudit(walletConnectReport(), during), /high\/critical/);
});
test('the exception ends on its date and never lasts more than 31 days', () => {
  const expires = new Date(ACCEPTED_ADVISORIES[0].expires);
  assert.throws(() => inspectConsumerAudit(walletConnectReport(), expires, ACCEPTED_ADVISORIES), /high\/critical/);
  assert.ok(expires - new Date('2026-12-26T00:00:00Z') <= 31 * 86_400_000);
});
test('the exception covers nothing but that advisory, package, severity and path', () => {
  const changes = {
    'another advisory in the same package': v => v.vulnerabilities['es-toolkit'].via.push({ name: 'es-toolkit', severity: 'high', url: 'https://github.com/advisories/GHSA-other' }),
    'the same advisory raised to critical': v => { v.vulnerabilities['es-toolkit'].via[0].severity = 'critical'; },
    'another dependent of the affected copy': v => v.vulnerabilities['es-toolkit'].effects.push('some-package'),
    'no recorded dependent': v => { v.vulnerabilities['es-toolkit'].effects = []; },
    'another cause higher in the chain': v => v.vulnerabilities['@partylayer/react'].via.push({ name: 'x', severity: 'high', url: 'https://github.com/advisories/GHSA-x' }),
    'a finding with no known cause': v => { v.vulnerabilities['@partylayer/react'].via = []; },
    'an aggregate count above the listed findings': v => { v.metadata.vulnerabilities.high = 4; },
  };
  for (const [name, change] of Object.entries(changes)) {
    const value = walletConnectReport(); change(value);
    assert.throws(() => inspectConsumerAudit(value, during, ACCEPTED_ADVISORIES), /high\/critical/, name);
  }
});
