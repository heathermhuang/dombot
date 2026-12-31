import { it, expect } from 'vitest';
import { compareCosts } from '../../hosted/compare-renewals';
it('uses exact minor units, adds one-time costs and rejects invalid precision', () => {
  expect(compareCosts('10.50', '10.39', '0.10', 2)).toEqual({
    direction: 'less',
    amount: '0.01',
  });
  expect(compareCosts('100', '90', '11', 0)).toEqual({
    direction: 'more',
    amount: '1',
  });
  expect(compareCosts('10.001', '10', '0.001', 3)?.direction).toBe('equal');
  for (const x of ['', '0', '1e3', '-1', '1.004'])
    expect(compareCosts(x, '1', '0', 2)).toBeNull();
  expect(compareCosts('10', '9', '-1', 0)).toBeNull();
});
