import { expect, it } from 'vitest';
import {
  decodeBase64,
  decodeBase64Url,
  encodeBase64,
  encodeBase64Url,
} from './base64.mjs';

it('uses the standard alphabet and handles a large byte array without spreading', () => {
  const bytes = Uint8Array.from({ length: 131_073 }, (_, index) => index % 256);
  expect(encodeBase64(bytes)).toBe(Buffer.from(bytes).toString('base64'));
  expect(decodeBase64(encodeBase64(bytes))).toEqual(bytes);
  expect(encodeBase64(Uint8Array.of(251, 255))).toBe('+/8=');
});

it('retains the native decoder’s padding and whitespace rules', () => {
  expect(decodeBase64(' YQ\r\n')).toEqual(Uint8Array.of(97));
  expect(() => decodeBase64('\u00a0YQ==\u00a0')).toThrow();
  expect(() => decodeBase64('-w')).toThrow();
});

it('keeps URL-safe output unpadded and accepts the prior Worker token inputs', () => {
  expect(encodeBase64Url(Uint8Array.of(251, 255))).toBe('-_8');
  expect(decodeBase64Url('-_8')).toEqual(Uint8Array.of(251, 255));
  expect(decodeBase64Url('-_8=')).toEqual(Uint8Array.of(251, 255));
  expect(decodeBase64Url('\u00a0YQ\u00a0')).toEqual(Uint8Array.of(97));
  expect(() => decodeBase64Url('YQ\u00a0')).toThrow();
});
