/**
 * Every error class docs/errors.md lists can be imported from @partylayer/sdk,
 * the only package the quick start installs.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import * as sdk from './index';

const table = readFileSync(resolve(__dirname, '../../../docs/errors.md'), 'utf8');
const documented = [...new Set([...table.matchAll(/^\| `[A-Z_]+` \| `([A-Za-z]+Error)` \|/gm)].map((match) => match[1]))];

describe('error classes documented in docs/errors.md', () => {
  it('lists the classes the table documents', () => {
    expect(documented).toEqual(expect.arrayContaining([
      'NetworkMismatchError', 'InsufficientTrafficError', 'SynchronizerError', 'TransactionRejectedError', 'InvalidRequestError',
    ]));
  });
  it.each(documented)('%s is exported from @partylayer/sdk', (name) => {
    expect(typeof (sdk as Record<string, unknown>)[name]).toBe('function');
  });
});
