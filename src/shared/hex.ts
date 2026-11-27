/** Lowercase hexadecimal over bytes, including leading zeroes. */
export function encodeHex(bytes: Uint8Array): string {
  let encoded = '';
  for (const byte of bytes) encoded += byte.toString(16).padStart(2, '0');
  return encoded;
}
