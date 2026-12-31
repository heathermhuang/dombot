import {
  mkdtempSync,
  writeFileSync,
  readFileSync,
  existsSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { it, expect, vi } from 'vitest';
import { initStorage } from './index';
import { FsDocStore } from './fs-doc-store';

const fixture = vi.hoisted(() => ({
  dir: '',
  vault: new Map<string, string>(),
}));
vi.mock('electron', () => ({
  app: { getPath: () => fixture.dir },
  safeStorage: {
    isEncryptionAvailable: () => true,
    encryptString: (value: string) => {
      const id = crypto.randomUUID();
      fixture.vault.set(id, value);
      return Buffer.from(id);
    },
    decryptString: (bytes: Buffer) => fixture.vault.get(bytes.toString())!,
  },
}));

it('preserves both recoverable values when legacy namespace and blob overlap', async () => {
  const dir = (fixture.dir = mkdtempSync(join(tmpdir(), 'storage-migration-')));
  try {
    const files = new FsDocStore(dir);
    const legacy = join(dir, 'credentials.dat');
    const old = crypto.randomUUID(),
      newer = crypto.randomUUID();
    await files.put('credentials', 'fixture', { apiKey: newer });
    writeFileSync(legacy, JSON.stringify({ fixture: { apiKey: old } }));
    await initStorage();
    expect(
      (
        (await files.get('registrar-credentials', 'fixture')) as {
          apiKey: string;
        }
      ).apiKey === newer,
    ).toBe(true);
    expect(existsSync(legacy + '.sealed')).toBe(true);
    const sealed = JSON.parse(readFileSync(legacy + '.sealed', 'utf8'));
    const id = Buffer.from(sealed.ct, 'base64').toString();
    expect(
      Buffer.from(fixture.vault.get(id)!, 'base64').toString().includes(old),
    ).toBe(true);
    expect(existsSync(legacy)).toBe(false);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});
