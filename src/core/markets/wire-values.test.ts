import { describe, expect, it } from 'vitest';
import { isWireRecord, wireString } from './wire-values';

describe('market wire values', () => {
  it('keeps arrays and null out of named-field readers', () => {
    expect(isWireRecord({ listingId: 12 })).toBe(true);
    expect(isWireRecord([])).toBe(false);
    expect(isWireRecord(null)).toBe(false);
    expect(isWireRecord('fields')).toBe(false);
  });

  it('reads text or a finite number without inventing a value for empty fields', () => {
    expect(wireString('  listing-42 ')).toBe('listing-42');
    expect(wireString(0)).toBe('0');
    expect(wireString('   ')).toBeNull();
    expect(wireString(Infinity)).toBeNull();
    expect(wireString(NaN)).toBeNull();
    expect(wireString(false)).toBeNull();
  });
});
