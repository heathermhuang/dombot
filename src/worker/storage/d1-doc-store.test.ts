import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { D1DocStore, openTenantDocuments } from './d1-doc-store';
import { aesGcmCipher, EncryptedDocStore } from '../../core/storage/encrypted';
import { deriveEncryptionKey } from '../keys';

// Production SQL against node:sqlite; only the D1 transport is simulated.
let sqlite: DatabaseSync;
let batches: number[];
let db: D1Database;
beforeEach(() => {
  sqlite = new DatabaseSync(':memory:');
  sqlite.exec(readFileSync('migrations/0001_docs.sql', 'utf8'));
  batches = [];
  db = {
    prepare(sql: string) {
      const stmt = sqlite.prepare(sql);
      const bind = (...values: (string | number)[]) => {
        const params = Object.fromEntries(
          values.map((value, i) => [String(i + 1), value]),
        );
        return {
          execute() {
            if (stmt.columns().length) return { results: stmt.all(params) };
            stmt.run(params);
            return { results: [] };
          },
          async run() {
            return stmt.run(params);
          },
          async first() {
            return stmt.get(params) ?? null;
          },
          async all() {
            return { results: stmt.all(params) };
          },
        };
      };
      return { ...bind(), bind };
    },
    async batch(stmts: { execute(): unknown }[]) {
      batches.push(stmts.length);
      sqlite.exec('BEGIN');
      try {
        const results = stmts.map((statement) => statement.execute());
        sqlite.exec('COMMIT');
        return results;
      } catch (error) {
        sqlite.exec('ROLLBACK');
        throw error;
      }
    },
  } as unknown as D1Database;
});
afterEach(() => sqlite.close());

it('writes many rows in batches, not one query per row', async () => {
  const store = new D1DocStore(db);
  const entries: [string, unknown][] = Array.from({ length: 250 }, (_, i) => [
    `d${i}.com`,
    { n: i },
  ]);
  await store.putMany('domain-purchases', entries);
  expect(batches).toEqual([100, 100, 50]);
  const all = await store.list('domain-purchases');
  expect(Object.keys(all)).toHaveLength(250);
  expect(all['d249.com']).toEqual({ n: 249 });

  // Upserts over existing keys.
  await store.putMany('domain-purchases', [['d0.com', { n: -1 }]]);
  expect((await store.list('domain-purchases'))['d0.com']).toEqual({ n: -1 });
});

it('opens an existing tenant envelope and preserves its raw migration view', async () => {
  const root = new Uint8Array(32).fill(42);
  const original = new D1DocStore(db);
  const sealed = new EncryptedDocStore(
    original,
    await aesGcmCipher(await deriveEncryptionKey(root)),
  );
  await sealed.put('settings', 'mcpEnabled', true);

  const { raw, store } = await openTenantDocuments(db, root);
  expect(await raw.get('settings', 'mcpEnabled')).toEqual(
    await original.get('settings', 'mcpEnabled'),
  );
  expect(await raw.get('settings', 'mcpEnabled')).not.toBe(true);
  expect(await store.get('settings', 'mcpEnabled')).toBe(true);
});

it('rejects a collection publication after a same-key change', async () => {
  const reader = new D1DocStore(db);
  const writer = new D1DocStore(db);
  await writer.put('registrar-accounts', 'existing', { label: 'before' });

  await expect(
    reader.withCollectionSnapshot(['registrar-accounts'], async () => {
      await reader.loadAll();
      await writer.put('registrar-accounts', 'existing', { label: 'after' });
      await reader.putBatch([
        { ns: 'registrar-accounts', key: 'new', value: { label: 'Fixture' } },
        { ns: 'registrar-credentials', key: 'new', value: { fixture: true } },
      ]);
    }),
  ).rejects.toThrow(
    'The document collection changed before the batch was saved.',
  );

  expect(await reader.list('registrar-accounts')).toEqual({
    existing: { label: 'after' },
  });
  expect(await reader.list('registrar-credentials')).toEqual({});
});

it('retries an encrypted document update when another store edits the same row', async () => {
  const root = new Uint8Array(32).fill(12);
  const reader = await openTenantDocuments(db, root);
  const writer = await openTenantDocuments(db, root);
  await writer.store.put('registrar-accounts', 'fixture', { label: 'Before' });
  let calls = 0;
  const saved = await reader.store.update!(
    'registrar-accounts',
    'fixture',
    async (current) => {
      if (++calls === 1)
        await writer.store.put('registrar-accounts', 'fixture', {
          label: 'After',
        });
      return { ...(current as { label: string }), trackedSince: 20 };
    },
  );
  expect(calls).toBe(2);
  expect(saved).toEqual({ label: 'After', trackedSince: 20 });
  expect(await writer.store.get('registrar-accounts', 'fixture')).toEqual(
    saved,
  );
  expect(await writer.raw.get('registrar-accounts', 'fixture')).toMatchObject({
    __sealed: 1,
  });
});

it('retains ciphertext that cannot be opened by a guarded merge', async () => {
  const { raw, store } = await openTenantDocuments(
    db,
    new Uint8Array(32).fill(13),
  );
  const damaged = { __sealed: 1, alg: 'aes-gcm', ct: 'AAAA' };
  await raw.put('registrar-accounts', 'fixture', damaged);
  expect(
    await store.update!('registrar-accounts', 'fixture', async () => {
      throw new Error('Expected the opaque row to be retained');
    }),
  ).toBeNull();
  expect(await raw.get('registrar-accounts', 'fixture')).toEqual(damaged);
});

it.each(['account', 'unrelated'] as const)(
  'rechecks a current eligibility collection when a %s toggle races a document merge',
  async (changed) => {
    const root = new Uint8Array(32).fill(23);
    const { store } = await openTenantDocuments(db, root);
    const { store: writer } = await openTenantDocuments(db, root);
    await store.put('connections', 'account', { configured: true });
    await store.put('detail', 'name', { quote: 1 });
    const condition = await store.captureWriteCondition!([
      {
        ns: 'connections',
        key: 'account',
        matches: async (row) =>
          (row as { configured?: boolean })?.configured === true,
      },
    ]);
    expect(condition).not.toBeNull();
    let calls = 0;
    const saved = await condition!.update(
      'detail',
      'name',
      async (current) => {
        if (++calls === 1)
          await writer.put('enablement', 'disabled', [changed]);
        return { ...(current as object), nameservers: ['ns.example'] };
      },
      {
        ns: 'enablement',
        matches: async ({ disabled }) =>
          !Array.isArray(disabled) || !disabled.includes('account'),
      },
    );
    expect(calls).toBe(changed === 'account' ? 1 : 2);
    expect(saved).toEqual(
      changed === 'account'
        ? null
        : {
            value: { quote: 1, nameservers: ['ns.example'] },
          },
    );
    expect(await store.get('detail', 'name')).toEqual(
      changed === 'account' ? { quote: 1 } : saved?.value,
    );
  },
);

it('checks projected route rows on admission, commit and merge without pinning unrelated labels', async () => {
  const root = new Uint8Array(32).fill(23);
  const { store } = await openTenantDocuments(db, root);
  await store.put('connections', 'account', { credential: 'synthetic' });
  await store.put('routes', 'selected', { address: 'first', label: 'Before' });
  const condition = await store.captureWriteCondition!([
    { ns: 'connections', key: 'account', matches: async (row) => row !== null },
  ]);
  expect(condition).not.toBeNull();
  const projected = [
    {
      ns: 'routes',
      key: 'selected',
      matches: async (row: unknown) =>
        (row as { address: string } | null)?.address === 'first',
    },
  ];
  await store.put('routes', 'selected', { address: 'first', label: 'After' });
  expect(await condition!.isCurrent(projected)).toBe(true);
  expect(
    await condition!.commit(
      [{ ns: 'cache', key: 'detail', value: { version: 1 } }],
      undefined,
      projected,
    ),
  ).toBe(true);
  expect(
    await condition!.update(
      'cache',
      'detail',
      async () => {
        await store.put('routes', 'selected', {
          address: 'replacement',
          label: 'After',
        });
        return { version: 2 };
      },
      undefined,
      projected,
    ),
  ).toBeNull();
  expect(await condition!.isCurrent(projected)).toBe(false);
  expect(await store.get('cache', 'detail')).toEqual({ version: 1 });
});

it.each(['target', 'dependency'] as const)(
  'merges against the current target while enforcing the dependency version after a %s edit',
  async (changed) => {
    const root = new Uint8Array(32).fill(23);
    const { store } = await openTenantDocuments(db, root);
    const { store: writer } = await openTenantDocuments(db, root);
    await store.put('connections', 'account', { configured: true });
    await store.put('detail', 'domain', { quote: 1 });
    const condition = await store.captureWriteCondition!([
      {
        ns: 'connections',
        key: 'account',
        matches: async (value) =>
          (value as { configured?: boolean })?.configured === true,
      },
    ]);
    expect(condition).not.toBeNull();
    let calls = 0;
    const result = await condition!.update(
      'detail',
      'domain',
      async (current) => {
        if (++calls === 1) {
          if (changed === 'target')
            await writer.put('detail', 'domain', { quote: 2 });
          else await writer.delete('connections', 'account');
        }
        return {
          ...(current as { quote: number }),
          nameservers: ['ns.example'],
        };
      },
    );
    if (changed === 'target') {
      expect(calls).toBe(2);
      expect(result).toEqual({
        value: { quote: 2, nameservers: ['ns.example'] },
      });
    } else {
      expect(calls).toBe(1);
      expect(result).toBeNull();
    }
    expect(await writer.get('detail', 'domain')).toEqual(
      result?.value ?? { quote: 1 },
    );
  },
);

it.each(['insert', 'replace'] as const)(
  'rejects publication if the checked collection changes after an intervening %s',
  async (change) => {
    const root = new Uint8Array(32).fill(24);
    const { store } = await openTenantDocuments(db, root);
    const { store: writer } = await openTenantDocuments(db, root);
    await store.put('connections', 'fixture', { configured: true });
    if (change === 'replace')
      await store.put('market', 'existing', { label: 'Before' });
    const condition = await store.captureWriteCondition!([
      {
        ns: 'connections',
        key: 'fixture',
        matches: async (value) => value != null,
      },
    ]);
    expect(condition).not.toBeNull();
    const published = await condition!.commit(
      [
        { ns: 'market', key: 'candidate', value: { registered: true } },
        { ns: 'sync', key: 'candidate', value: { observed: true } },
      ],
      {
        ns: 'market',
        matches: async (values) => {
          expect(values).toEqual(
            change === 'replace' ? { existing: { label: 'Before' } } : {},
          );
          await writer.put('market', 'existing', { label: 'After' });
          return true;
        },
      },
    );
    expect(published).toBe(false);
    expect(await store.list('market')).toEqual({
      existing: { label: 'After' },
    });
    expect(await store.get('sync', 'candidate')).toBeNull();
  },
);

it.each([false, true])(
  'commits two collections and a dependent delete together (competing write: %s)',
  async (competingWrite) => {
    const { store } = await openTenantDocuments(
      db,
      new Uint8Array(32).fill(32),
    );
    const proxy = { ns: 'registrar-proxies', key: 'default' };
    const attached = { proxyId: 'default' };
    const detached = { proxyId: null };
    await store.put(proxy.ns, proxy.key, attached);
    await store.put('registrar-accounts', 'first', attached);
    await store.put('market-accounts', 'second', attached);
    const condition = await store.captureWriteCondition!([
      { ...proxy, matches: async (value) => value !== null },
    ]);
    expect(condition).not.toBeNull();

    const accepted = await condition!.commit(
      [
        { ns: 'registrar-accounts', key: 'first', value: detached },
        { ns: 'market-accounts', key: 'second', value: detached },
        { ...proxy, delete: true },
      ],
      [
        { ns: 'registrar-accounts', matches: async () => true },
        {
          ns: 'market-accounts',
          matches: async () => {
            if (competingWrite)
              await store.put('registrar-accounts', 'third', attached);
            return true;
          },
        },
      ],
    );

    expect(accepted).toBe(!competingWrite);
    expect(await store.get(proxy.ns, proxy.key)).toEqual(
      competingWrite ? attached : null,
    );
    expect(await store.get('registrar-accounts', 'first')).toEqual(
      competingWrite ? attached : detached,
    );
    expect(await store.get('market-accounts', 'second')).toEqual(
      competingWrite ? attached : detached,
    );
    expect(await store.get('registrar-accounts', 'third')).toEqual(
      competingWrite ? attached : null,
    );
  },
);

it('claims each single web renewal once across isolates and binds its inputs', async () => {
  const { vi } = await import('vitest');
  const { coreMethods, invoke } = await import('../../core/api');
  const { webApi } = await import('../api');
  const { configureStore } = await import('../../core/storage/namespace');
  const root = crypto.getRandomValues(new Uint8Array(32));
  const one = await openTenantDocuments(db, root),
    two = await openTenantDocuments(db, root);
  const target = {
    domainName: 'fixture.example',
    accountId: 'fixture',
    registrar: 'dynadot' as const,
  };
  const result = { target, status: 'ok' as const, message: 'Done' };
  const execute = vi
    .spyOn(coreMethods.applyDomainOp, 'handler')
    .mockResolvedValue(result);
  const id = crypto.randomUUID();
  const submit = (operationId: string | undefined, years = 1) =>
    invoke('applyDomainOp', webApi.applyDomainOp, [
      target,
      { kind: 'renew', years, operationId },
    ]);
  try {
    configureStore(one.store);
    const first = submit(id);
    configureStore(two.store);
    const second = submit(id);
    const results = await Promise.all([first, second]);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(results.some((r) => r.status === 'ok')).toBe(true);
    expect(await submit(id)).toEqual(result);
    expect((await submit(id, 2)).status).toBe('failed');
    expect((await submit(undefined)).status).toBe('failed');
    expect(execute).toHaveBeenCalledTimes(1);
    const other = crypto.randomUUID();
    execute.mockRejectedValueOnce(new Error('interrupted'));
    await expect(submit(other)).rejects.toThrow('interrupted');
    expect((await submit(other)).status).toBe('unknown');
    expect(execute).toHaveBeenCalledTimes(2);
    expect(await submit(crypto.randomUUID())).toEqual(result);
    expect(execute).toHaveBeenCalledTimes(3);
    const interrupted = crypto.randomUUID();
    const write = vi
      .spyOn(two.store, 'put')
      .mockRejectedValueOnce(new Error('receipt unavailable'));
    try {
      expect(await submit(interrupted)).toEqual(result);
      expect(write).toHaveBeenCalledOnce();
      expect((await submit(interrupted)).status).toBe('unknown');
      expect(execute).toHaveBeenCalledTimes(4);
    } finally {
      write.mockRestore();
    }
  } finally {
    execute.mockRestore();
  }
});

it('hydrates portfolio documents without loading private single-renewal receipts', async () => {
  const { store } = await openTenantDocuments(
    db,
    crypto.getRandomValues(new Uint8Array(32)),
  );
  await store.put('single-renewals', 'fixture', { status: 'pending' });
  await store.put('settings', 'theme', 'dark');
  expect(await store.loadAll!()).toEqual({ settings: { theme: 'dark' } });
  expect(await store.get('single-renewals', 'fixture')).toEqual({
    status: 'pending',
  });
});

it.each(['registrar-credentials', 'market-credentials', 'registrar-proxies'])(
  'quarantines unexpected clear values in %s without overwriting them',
  async (ns) => {
    const { raw, store } = await openTenantDocuments(
      db,
      crypto.getRandomValues(new Uint8Array(32)),
    );
    const row = { marker: crypto.randomUUID() };
    await raw.put(ns, 'account', row);
    expect((await store.get(ns, 'account')) === null).toBe(true);
    expect(Object.keys(await store.list(ns))).toHaveLength(0);
    expect((await store.loadAll!())[ns]).toEqual({});
    expect(await store.update!(ns, 'account', async () => ({}))).toBeNull();
    expect(
      ((await raw.get(ns, 'account')) as typeof row).marker === row.marker,
    ).toBe(true);
    await store.put(ns, 'account', row);
    expect(
      ((await store.get(ns, 'account')) as typeof row).marker === row.marker,
    ).toBe(true);
  },
);
