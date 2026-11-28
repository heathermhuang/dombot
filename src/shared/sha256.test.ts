import { expect, it } from 'vitest';
import { sha256, sha256Hex } from './sha256';

it('hashes UTF-8 text and only the bytes within a supplied view', async () => {
  expect(await sha256Hex('fixture – 測試')).toBe(
    'bc03fb22094bcf33b607bc903bf7e3cf92898c6e0d0e97aa6a017e838d236927',
  );
  const bytes = Uint8Array.of(99, 1, 2, 255, 99).subarray(1, 4);
  const expected =
    '0526d0e18ea19dfaad9d79166bec1e18d6221ef6b1830385fe9bf67022ed5f96';
  expect(await sha256(bytes)).toEqual(
    new Uint8Array(Buffer.from(expected, 'hex')),
  );
  expect(await sha256Hex(bytes)).toBe(expected);
});
