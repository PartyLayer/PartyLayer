import { describe, expect, it } from 'vitest';
import { formatPartyId } from './party-id';

const fp = '1220' + 'abcd' + '0'.repeat(56) + 'wxyz';

describe('formatPartyId', () => {
  it('keeps the hint and skips the shared 1220 multihash prefix', () => {
    const f = formatPartyId(`alice::${fp}`);
    expect(f.short).toBe('alice::abcd…wxyz');
    expect(f.hint).toBe('alice');
    expect(f.fingerprintShort).toBe('abcd…wxyz');
    expect(f.full).toBe(`alice::${fp}`);
    expect(f.a11y).toBe('alice, ID ending w x y z');
  });

  it('never shows the hint without fingerprint characters, even for a long hint', () => {
    const hint = 'a-very-long-party-hint-30-chars';
    const f = formatPartyId(`${hint}::${fp}`);
    expect(f.hintShort).toBe(`${hint.slice(0, 14)}…`);
    expect(f.short).toBe(`${hint.slice(0, 14)}…::abcd…wxyz`);
  });

  it('keeps a short fingerprint whole and does not strip a 1220 that is the whole body', () => {
    expect(formatPartyId('party::keyboard').short).toBe('party::keyboard');
    expect(formatPartyId('party::1220ab').short).toBe('party::1220ab');
  });

  it('falls back to the established middle truncation for an id without ::', () => {
    expect(formatPartyId('party-abc123def456ghi').short).toBe('party-...456ghi');
    expect(formatPartyId('short-id').short).toBe('short-id');
  });

  it('honours custom head, tail and hint lengths', () => {
    expect(formatPartyId(`bob::${fp}`, { head: 6, tail: 2, hintMax: 2 }).short).toBe('bo…::abcd00…yz');
  });
});
