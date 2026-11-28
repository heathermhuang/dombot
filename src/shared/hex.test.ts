import { expect, it } from 'vitest';
import { encodeHex } from './hex';

it('preserves all byte values and the boundaries of a view', () => {
  const bytes = Uint8Array.from({ length: 256 }, (_, index) => index);
  expect(encodeHex(bytes)).toBe(Buffer.from(bytes).toString('hex'));
  expect(encodeHex(bytes.subarray(14, 18))).toBe('0e0f1011');
  expect(encodeHex(new Uint8Array())).toBe('');
});
