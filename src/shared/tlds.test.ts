import { describe, expect, it } from 'vitest';
import { domainSuffix, normalizeTld, tldOf } from './tlds';

describe('tldOf', () => {
  it('takes everything after the first dot, lowercased', () => {
    expect(tldOf('Example.CO.UK')).toBe('co.uk');
    expect(tldOf('example.com')).toBe('com');
  });
  it('is empty when there is no dot', () =>
    expect(tldOf('localhost')).toBe(''));
});

it('preserves stored case when extracting a suffix for display or exact comparison', () => {
  expect(domainSuffix('Example.CO.UK')).toBe('CO.UK');
  expect(domainSuffix('localhost')).toBe('');
});

it('normalizes an explicit suffix without treating it as a domain name', () => {
  expect(normalizeTld(' .CO.UK ')).toBe('co.uk');
  expect(normalizeTld(' COM ')).toBe('com');
});
