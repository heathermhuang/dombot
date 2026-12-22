import { beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryDocStore, type DocStore } from './doc-store';
import {
  Namespace,
  commitNamespacePuts,
  configureStore,
  flushWrites,
  hydrateStores,
} from './namespace';

describe('Namespace over a DocStore', () => {
  let store: MemoryDocStore;
  beforeEach(() => {
    store = new MemoryDocStore();
    configureStore(store);
  });

  it('throws when read before hydration', () => {
    const ns = new Namespace<number>('t-unhydrated');
    expect(() => ns.get('a')).toThrow(/hydrateStores/);
  });

  it('loads only OAuth namespaces and forgets earlier private snapshots', async () => {
    const privateData = new Namespace<string>('t-private');
    const oauth = new Namespace<string>('t-oauth');
    await store.put('t-private', 'secret', 'credential');
    await store.put('t-oauth', 'pending', 'approval');
    await hydrateStores();
    const loadAll = vi.spyOn(store, 'loadAll');
    const list = vi.spyOn(store, 'list');
    await hydrateStores(new Set(['t-oauth']));
    expect(loadAll).not.toHaveBeenCalled();
    expect(list.mock.calls).toEqual([['t-oauth']]);
    expect(oauth.get('pending')).toBe('approval');
    expect(() => privateData.get('secret')).toThrow(/hydrateStores/);
    await hydrateStores();
    expect(privateData.get('secret')).toBe('credential');
  });

  it('round-trips values through the store', async () => {
    const ns = new Namespace<{ n: number }>('t-roundtrip');
    await hydrateStores();
    await ns.set('a', { n: 1 });
    await ns.set('b', { n: 2 });
    expect(ns.get('a')).toEqual({ n: 1 });
    expect(ns.all()).toEqual({ a: { n: 1 }, b: { n: 2 } });
    expect(await store.list('t-roundtrip')).toEqual({
      a: { n: 1 },
      b: { n: 2 },
    });

    await ns.delete('a');
    expect(ns.has('a')).toBe(false);
    expect(await store.get('t-roundtrip', 'a')).toBeNull();

    await ns.clear();
    expect(ns.size()).toBe(0);
    expect(await store.list('t-roundtrip')).toEqual({});
  });

  it('loads what the store already holds', async () => {
    await store.put('t-preload', 'k', 'v');
    const ns = new Namespace<string>('t-preload');
    await hydrateStores();
    expect(ns.get('k')).toBe('v');
  });

  it('reads are synchronous and reflect a write immediately', async () => {
    const ns = new Namespace<number>('t-sync');
    await hydrateStores();
    void ns.set('x', 5);
    expect(ns.get('x')).toBe(5);
    await flushWrites();
  });

  it('publishes durable batches in order without superseding newer optimistic writes', async () => {
    const first = new Namespace<number>('t-atomic-first');
    const second = new Namespace<number>('t-atomic-second');
    await hydrateStores();

    const entered = Promise.withResolvers<void>();
    const release = Promise.withResolvers<void>();
    const putBatch = store.putBatch.bind(store);
    vi.spyOn(store, 'putBatch').mockImplementationOnce(async (puts) => {
      entered.resolve();
      await release.promise;
      await putBatch(puts);
    });
    const atomic = commitNamespacePuts([
      first.prepareSet('key', 1),
      second.prepareSet('key', 2),
    ]);
    await entered.promise;
    expect(first.get('key')).toBeUndefined();
    expect(second.get('key')).toBeUndefined();
    const later = first.set('key', 3);
    release.resolve();
    await atomic;
    expect(first.get('key')).toBe(3);
    expect(second.get('key')).toBe(2);
    await later;
    expect(await store.get('t-atomic-first', 'key')).toBe(3);
    expect(await store.get('t-atomic-second', 'key')).toBe(2);
  });

  it('persists writes in order and survives a failed write', async () => {
    const puts: string[] = [];
    const flaky: DocStore = {
      ...new MemoryDocStore(),
      async take() {
        return null;
      },
      async put(_ns, key) {
        if (key === 'bad') throw new Error('disk full');
        puts.push(key);
      },
      async putMany() {},
      async delete() {},
      async clear() {},
      async get() {
        return null;
      },
      async list() {
        return {};
      },
    };
    configureStore(flaky);
    const ns = new Namespace<number>('t-order');
    await hydrateStores();
    const ok1 = ns.set('one', 1);
    const bad = ns.set('bad', 2);
    const ok2 = ns.set('two', 3);
    await expect(bad).rejects.toThrow('disk full');
    await Promise.all([ok1, ok2]);
    expect(puts).toEqual(['one', 'two']);
    // Memory still holds the value whose persist failed — the caller decides.
    expect(ns.get('bad')).toBe(2);
    // The failure surfaces once to whoever flushes, then the slate is clean.
    await expect(flushWrites()).rejects.toThrow('disk full');
    await expect(flushWrites()).resolves.toBeUndefined();
    await ns.set('three', 4);
    await expect(flushWrites()).resolves.toBeUndefined();
  });

  it('configureStore drops in-memory copies until the next hydrate', async () => {
    const ns = new Namespace<number>('t-reset');
    await hydrateStores();
    await ns.set('a', 1);
    configureStore(new MemoryDocStore());
    expect(ns.loaded).toBe(false);
    await hydrateStores();
    expect(ns.get('a')).toBeUndefined();
  });

  it('does not carry a failed merge into the next single-writer merge', async () => {
    const ns = new Namespace<string[]>('t-committed-merge');
    await hydrateStores();
    await ns.set('members', ['original']);
    vi.spyOn(store, 'put').mockRejectedValueOnce(new Error('disk full'));
    const failed = ns.update('members', (current) => [
      ...(current ?? []),
      'failed',
    ]);
    const saved = ns.update('members', (current) => [
      ...(current ?? []),
      'saved',
    ]);
    await expect(failed).rejects.toThrow('disk full');
    await saved;
    await expect(flushWrites()).rejects.toThrow('disk full');
    expect(await store.get('t-committed-merge', 'members')).toEqual([
      'original',
      'saved',
    ]);
    expect(ns.get('members')).toEqual(['original', 'saved']);
  });
});

it('keeps MCP key material and database diagnostics out of queue logs', async () => {
  const memory = new MemoryDocStore();
  configureStore(memory);
  const test = new Namespace<string>('mcp');
  await hydrateStores();
  const marker = crypto.randomUUID();
  const diagnostic = crypto.randomUUID();
  const error = vi.spyOn(console, 'error').mockImplementation(() => {});
  try {
    memory.put = async () => {
      throw new Error(diagnostic);
    };
    await test.set('code:' + marker, 'fixture').catch(() => {});
    await expect(flushWrites()).rejects.toThrow();
    expect(error).toHaveBeenCalled();
    expect(
      error.mock.calls
        .flat()
        .some(
          (v) => String(v).includes(marker) || String(v).includes(diagnostic),
        ),
    ).toBe(false);
  } finally {
    error.mockRestore();
  }
});
