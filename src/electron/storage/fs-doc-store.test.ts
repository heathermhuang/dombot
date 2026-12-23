import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FsDocStore } from './fs-doc-store';
import { migrateLegacyCredentials, migrateLegacyMcpTokens } from './migrate';
import { createHash } from 'node:crypto';
import { runMigrations } from '../../core/storage/migrations';
import { MemoryDocStore } from '../../core/storage/doc-store';
import { configureStore, hydrateStores } from '../../core/storage/namespace';
import {
  captureRegistrarConnection,
  setStoredCredentials,
} from '../../core/services/credentials';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dombot-fs-'));
});
afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
});

describe('FsDocStore', () => {
  it('binds plaintext desktop credential versions to the local session', async () => {
    configureStore(new FsDocStore(dir));
    try {
      await hydrateStores();
      const credentials = { apiToken: 'synthetic-test-key' };
      await setStoredCredentials('namecom', credentials);
      const version = async () =>
        (await captureRegistrarConnection('namecom'))?.version();
      const first = await version();
      expect(first).toMatch(/^[0-9a-f-]{36}$/);
      await setStoredCredentials('another', { apiToken: 'another-test-key' });
      expect(await version()).toBe(first);
      await setStoredCredentials('namecom', credentials);
      expect(await version()).not.toBe(first);
    } finally {
      configureStore(new MemoryDocStore());
    }
  });

  it("renames an old install's namespace files in place", async () => {
    const store = new FsDocStore(dir);
    await store.put('cache-portfolio', 'dynadot', { fetchedAt: 1 });
    await store.put('pricing-overrides', 'dynadot:a.com', 12);
    await store.put('folders', 'folders', []);
    await store.put('folders', 'assignments', { 'dynadot:a.com': 'f1' });
    await runMigrations(store, store);
    const files = fs.readdirSync(dir).sort();
    expect(files).toEqual([
      'domain-folders.json',
      'domain-prices.json',
      'folders.json',
      'meta.json',
      'registrar-domains.json',
    ]);
    expect(await store.list('domain-prices')).toEqual({
      'a.com': { amount: '12.00', currency: 'USD' },
    });
    expect(await store.list('folders')).toEqual({ folders: [] });
  });

  it('writes a batch of keys into the namespace file at once', async () => {
    const store = new FsDocStore(dir);
    await store.put('purchases', 'a.com', 1);
    await store.putMany('purchases', [
      ['b.com', 2],
      ['a.com', 3],
    ]);
    expect(await store.list('purchases')).toEqual({ 'a.com': 3, 'b.com': 2 });
  });

  it('keeps one {key: value} JSON file per namespace', async () => {
    const store = new FsDocStore(dir);
    await store.put('settings', 'autoSyncIntervalMinutes', 60);
    await store.put('settings', 'recentNameservers', [['ns1.x', 'ns2.x']]);
    const onDisk = JSON.parse(
      fs.readFileSync(path.join(dir, 'settings.json'), 'utf8'),
    );
    expect(onDisk).toEqual({
      autoSyncIntervalMinutes: 60,
      recentNameservers: [['ns1.x', 'ns2.x']],
    });
    expect(await store.get('settings', 'autoSyncIntervalMinutes')).toBe(60);
    expect(await store.list('settings')).toEqual(onDisk);

    await store.delete('settings', 'recentNameservers');
    expect(await store.list('settings')).toEqual({
      autoSyncIntervalMinutes: 60,
    });
    await store.clear('settings');
    expect(fs.existsSync(path.join(dir, 'settings.json'))).toBe(false);
    expect(await store.list('settings')).toEqual({});
  });

  it('reads the pre-DocStore files unchanged', async () => {
    // Exactly what the old modules wrote.
    fs.writeFileSync(
      path.join(dir, 'folders.json'),
      JSON.stringify({
        folders: [{ id: 'f1', name: 'Keep' }],
        assignments: { 'dynadot:a.com': 'f1' },
      }),
    );
    fs.writeFileSync(
      path.join(dir, 'cache-portfolio.json'),
      JSON.stringify({ dynadot: { data: { domains: [] }, fetchedAt: 1 } }),
    );
    fs.writeFileSync(
      path.join(dir, 'registrar-state.json'),
      JSON.stringify({ disabled: ['gandi'] }),
    );
    const store = new FsDocStore(dir);
    expect(await store.get('folders', 'folders')).toEqual([
      { id: 'f1', name: 'Keep' },
    ]);
    expect(await store.get('folders', 'assignments')).toEqual({
      'dynadot:a.com': 'f1',
    });
    expect(await store.get('cache-portfolio', 'dynadot')).toEqual({
      data: { domains: [] },
      fetchedAt: 1,
    });
    expect(await store.get('registrar-state', 'disabled')).toEqual(['gandi']);
  });

  it('treats a missing or corrupt file as empty', async () => {
    fs.writeFileSync(path.join(dir, 'bad.json'), '{not json');
    const store = new FsDocStore(dir);
    expect(await store.list('bad')).toEqual({});
    expect(await store.list('missing')).toEqual({});
  });

  it('writes files owner-only and leaves no temp file behind', async () => {
    const store = new FsDocStore(dir);
    await store.put('creds', 'k', 'v');
    if (process.platform !== 'win32') {
      const mode = fs.statSync(path.join(dir, 'creds.json')).mode & 0o777;
      expect(mode).toBe(0o600);
    }
    expect(fs.readdirSync(dir)).toEqual(['creds.json']);
  });
});

describe('migrateLegacyCredentials', () => {
  const noDecrypt = { decrypt: () => null };

  it('is a no-op without a legacy file', async () => {
    const store = new MemoryDocStore();
    expect(await migrateLegacyCredentials(dir, store, noDecrypt)).toBe(true);
    expect(await store.list('registrar-credentials')).toEqual({});
  });

  it('removes the legacy blob only after a verified import', async () => {
    const legacy = path.join(dir, 'credentials.dat');
    fs.writeFileSync(
      legacy,
      JSON.stringify({ dynadot: { apiKey: 'k' }, empty: {} }),
    );
    const store = new MemoryDocStore();
    expect(await migrateLegacyCredentials(dir, store, noDecrypt)).toBe(true);
    expect(await store.list('registrar-credentials')).toEqual({
      dynadot: { apiKey: 'k' },
    });
    expect(fs.existsSync(legacy)).toBe(false);
    expect(fs.existsSync(`${legacy}.pre-v1.bak`)).toBe(false);
  });

  it('decrypts an encrypted legacy blob through the reader', async () => {
    const legacy = path.join(dir, 'credentials.dat');
    fs.writeFileSync(legacy, Buffer.from([0x01, 0x02, 0xff]));
    const store = new MemoryDocStore();
    const reader = {
      decrypt: (b: Buffer) =>
        b[0] === 0x01 ? JSON.stringify({ gandi: { token: 't' } }) : null,
    };
    expect(await migrateLegacyCredentials(dir, store, reader)).toBe(true);
    expect(await store.get('registrar-credentials', 'gandi')).toEqual({
      token: 't',
    });
  });

  it('leaves an unreadable blob in place to retry later', async () => {
    const legacy = path.join(dir, 'credentials.dat');
    fs.writeFileSync(legacy, Buffer.from([0x00, 0xff]));
    const store = new MemoryDocStore();
    expect(await migrateLegacyCredentials(dir, store, noDecrypt)).toBe(false);
    expect(fs.existsSync(legacy)).toBe(true);
    expect(await store.list('registrar-credentials')).toEqual({});
  });
});

it('retires a legacy bearer file without importing any authority', async () => {
  const file = path.join(dir, 'mcp-tokens.json');
  const token = 'synthetic-legacy-pairing';
  fs.writeFileSync(
    file,
    JSON.stringify([
      {
        token,
        clientId: 'fixture-client',
        expiresAt: 4_000_000_000,
        scopes: ['portfolio'],
        extra: { pairedAt: 45, clientName: 'Fixture Client' },
      },
    ]),
  );
  const store = new FsDocStore(dir);
  expect(await migrateLegacyMcpTokens(dir, store)).toBe(0);
  expect(await store.list('mcp')).toEqual({});
  expect(fs.existsSync(file)).toBe(false);
  expect(fs.existsSync(file + '.pre-v1.bak')).toBe(false);
  expect(await migrateLegacyMcpTokens(dir, store)).toBe(0);
});

it('keeps a recovery source when readback fails and never restores stale backups', async () => {
  const legacy = path.join(dir, 'credentials.dat');
  const value = { apiKey: crypto.randomUUID() };
  fs.writeFileSync(legacy, JSON.stringify({ fixture: value }));
  const broken = new MemoryDocStore();
  broken.put = async () => {};
  expect(
    await migrateLegacyCredentials(dir, broken, { decrypt: () => null }),
  ).toBe(false);
  expect(fs.existsSync(legacy)).toBe(true);
  const backup = legacy + '.pre-v1.bak';
  fs.renameSync(legacy, backup);
  const store = new MemoryDocStore();
  const check = () =>
    migrateLegacyCredentials(dir, store, { decrypt: () => null });
  await check();
  expect(fs.existsSync(backup)).toBe(true);
  expect(await store.get('registrar-credentials', 'fixture')).toBeNull();
  await store.put('registrar-credentials', 'fixture', value);
  await check();
  expect(fs.existsSync(backup)).toBe(false);
});

it('seals unmatched old backup bytes without restoring a revoked pairing', async () => {
  const file = path.join(dir, 'mcp-tokens.json.pre-v1.bak');
  const raw = Buffer.from(
    JSON.stringify([{ token: crypto.randomUUID(), clientId: 'fixture' }]),
  );
  fs.writeFileSync(file, raw);
  const store = new MemoryDocStore();
  const vault = new Map<string, string>();
  const cipher = {
    alg: 'fixture',
    async seal(value: string) {
      const id = crypto.randomUUID();
      vault.set(id, value);
      return id;
    },
    async open(id: string) {
      return vault.get(id)!;
    },
  };
  await migrateLegacyMcpTokens(dir, store, cipher);
  expect(fs.existsSync(file)).toBe(false);
  expect(await store.list('mcp')).toEqual({});
  const envelope = JSON.parse(fs.readFileSync(file + '.sealed', 'utf8'));
  expect(
    Buffer.from(await cipher.open(envelope.ct), 'base64').equals(raw),
  ).toBe(true);
});

it('revokes partially imported legacy pairings and never activates later rows', async () => {
  const file = path.join(dir, 'mcp-tokens.json');
  const list = ['first', 'second'].map((clientId) => ({
    clientId,
    token: crypto.randomUUID(),
    scopes: ['portfolio:read'],
  }));
  fs.writeFileSync(file, JSON.stringify(list));
  const store = new FsDocStore(dir);
  const firstKey =
    'token:' + createHash('sha256').update(list[0].token).digest('hex');
  const expiry = Math.floor(Date.now() / 1000) + 90;
  await store.put('mcp', firstKey, {
    clientId: 'first',
    clientName: 'first',
    pairedAt: 0,
    scopes: ['portfolio:read'],
    expiresAt: expiry,
  });
  await store.put('mcp', 'other', { untouched: true });
  expect(await migrateLegacyMcpTokens(dir, store)).toBe(1);
  expect(await store.get('mcp', firstKey)).toBeNull();
  expect(await store.list('mcp')).toEqual({ other: { untouched: true } });
  expect(fs.existsSync(file)).toBe(false);
  await store.delete('mcp', firstKey);
  await migrateLegacyMcpTokens(dir, store);
  expect(await store.get('mcp', firstKey)).toBeNull();
});

it('does not revive a revoked pairing after interruption between commit and retirement', async () => {
  const file = path.join(dir, 'mcp-tokens.json');
  const token = crypto.randomUUID();
  fs.writeFileSync(file, JSON.stringify([{ token, clientId: 'fixture' }]));
  const store = new FsDocStore(dir);
  const key = 'token:' + createHash('sha256').update(token).digest('hex');
  await store.put('mcp', key, { clientId: 'fixture' });
  const remove = store.delete.bind(store);
  store.delete = async (ns, k) => {
    await remove(ns, k);
    throw Error('simulated interruption');
  };
  await expect(migrateLegacyMcpTokens(dir, store)).rejects.toThrow(
    'simulated interruption',
  );
  store.delete = remove;
  expect(fs.existsSync(file)).toBe(true);
  expect(await migrateLegacyMcpTokens(dir, store)).toBe(0);
  expect(await store.get('mcp', key)).toBeNull();
});

it('expires sealed legacy recovery after seven days only when readable', async () => {
  const { expireLegacyRecovery } = await import('./migrate');
  const blob = path.join(dir, 'credentials.dat.sealed');
  fs.writeFileSync(blob, JSON.stringify({ alg: 'test', ct: 'fixture' }));
  const cipher = {
    alg: 'test',
    async seal() {
      return '';
    },
    async open() {
      return 'fixture';
    },
  };
  const now = Date.now();
  await expireLegacyRecovery(dir, cipher, now);
  expect(fs.existsSync(blob)).toBe(true);
  await expireLegacyRecovery(
    dir,
    {
      ...cipher,
      async open() {
        throw Error('locked');
      },
    },
    now + 8 * 86400000,
  );
  expect(fs.existsSync(blob)).toBe(true);
  await expireLegacyRecovery(dir, cipher, now + 8 * 86400000);
  expect(fs.existsSync(blob)).toBe(false);
});
