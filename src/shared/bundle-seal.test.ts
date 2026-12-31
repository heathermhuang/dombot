import { describe, expect, it, vi } from 'vitest';
import {
  SealError,
  isSealedBundle,
  openBundle,
  sealBundle,
} from './bundle-seal.mjs';

const PLAIN = JSON.stringify({
  format: 'dombot-data',
  version: 1,
  exportedAt: '2026-09-06T00:00:00.000Z',
  namespaces: { credentials: { godaddy: { apiKey: 'k', apiSecret: 's' } } },
});

describe('bundle sealing', () => {
  it('opens a prior sealed export without changing its envelope', async () => {
    const format = 'dombot-data';
    const version = 1;
    const fixture = JSON.stringify({
      format,
      version,
      encrypted: {
        kdf: 'PBKDF2-SHA256',
        iterations: 600_000,
        alg: 'AES-256-GCM',
        salt: 'THPuNVL9BK9XqtUQyaN8Lw==',
        iv: '6Mj7yrvpsMb0loU7',
        ct: '6vDVa4U3+Bj0hNeYJZPWcFhCasThPLaVGIWANxvC3A0CAXzSVvvtMfe1OAVGoQqmwyR7m+a6yLva3yzBzDztmDRzYA8=',
      },
    });
    expect(await openBundle(fixture, 'fixture-only')).toBe(
      JSON.stringify({ format, version, namespaces: {} }),
    );
  });

  it('rejects excessive work and malformed envelopes before starting PBKDF2', async () => {
    const derive = vi.spyOn(crypto.subtle, 'deriveKey');
    try {
      const encrypted = {
        kdf: 'PBKDF2-SHA256',
        alg: 'AES-256-GCM',
        iterations: 2147483647,
        salt: 'AAAAAAAAAAAAAAAAAAAAAA==',
        iv: '',
        ct: '',
      };
      await expect(
        openBundle(JSON.stringify({ encrypted }), 'pass'),
      ).rejects.toThrow(/cost/);
      await expect(
        openBundle(
          JSON.stringify({ encrypted: { ...encrypted, iterations: 600000 } }),
          'pass',
        ),
      ).rejects.toThrow(/Malformed/);
      expect(derive).not.toHaveBeenCalled();
    } finally {
      derive.mockRestore();
    }
  });
  it('seals, keeps the header, and opens with the right passphrase', async () => {
    const sealed = await sealBundle(PLAIN, 'hunter2');
    expect(sealed).not.toContain('apiKey');
    expect(JSON.parse(sealed)).toMatchObject({
      format: 'dombot-data',
      version: 1,
      exportedAt: '2026-09-06T00:00:00.000Z',
      encrypted: { kdf: 'PBKDF2-SHA256', alg: 'AES-256-GCM' },
    });
    expect(isSealedBundle(sealed)).toBe(true);
    expect(isSealedBundle(PLAIN)).toBe(false);
    expect(isSealedBundle('nope')).toBe(false);
    expect(await openBundle(sealed, 'hunter2')).toBe(PLAIN);
  });

  it('refuses the wrong passphrase, none, and non-sealed input', async () => {
    const sealed = await sealBundle(PLAIN, 'hunter2');
    await expect(openBundle(sealed, 'nope')).rejects.toThrow(
      /Wrong passphrase/,
    );
    await expect(openBundle(sealed, '')).rejects.toThrow(
      /needs its passphrase/,
    );
    await expect(openBundle(PLAIN, 'x')).rejects.toBeInstanceOf(SealError);
    await expect(openBundle('not json', 'x')).rejects.toThrow(/invalid JSON/);
    const tampered = JSON.parse(sealed) as { encrypted: { alg: string } };
    tampered.encrypted.alg = 'ROT13';
    await expect(
      openBundle(JSON.stringify(tampered), 'hunter2'),
    ).rejects.toThrow(/Unsupported/);
  });
});

it('seals at the host boundary without sending the passphrase to the host', async () => {
  const { prepareExport, sealForExport } = await import('./bundle-seal.mjs');
  const phrase = crypto.randomUUID();
  const protection = await prepareExport(phrase);
  expect(JSON.stringify(protection).includes(phrase)).toBe(false);
  const result = await sealForExport(PLAIN, protection);
  expect(isSealedBundle(result)).toBe(true);
  expect((await openBundle(result, phrase)) === PLAIN).toBe(true);
  await expect(sealForExport(PLAIN, undefined)).rejects.toThrow();
  await expect(prepareExport('')).rejects.toThrow();
});
