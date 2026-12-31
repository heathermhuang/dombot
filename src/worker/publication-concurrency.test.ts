import { expect, it, vi } from 'vitest';
import { MemoryDocStore } from '../core/storage/doc-store';
import { EncryptedDocStore } from '../core/storage/encrypted';
import { tenantDataCipher } from './keys';
import { emptyDraft } from '../shared/publication';

vi.mock('./auth', async (original) => ({
  ...(await original<typeof import('./auth')>()),
  isAuthenticated: async () => true,
}));
vi.mock('./root-retirement', () => ({
  withRootLease: (_env: unknown, work: () => Promise<Response>) => work(),
}));
vi.mock('../core/storage/migrations', () => ({
  runMigrations: async () => {},
}));
vi.mock('./storage/d1-doc-store', () => ({
  openTenantDocuments: async (_db: unknown, root: Uint8Array) => {
    const raw = new MemoryDocStore();
    const store = new EncryptedDocStore(raw, await tenantDataCipher(root));
    return { raw, store };
  },
}));
vi.mock('./proxy-transport', () => ({
  createWorkerProxyFetch: () => vi.fn(),
  workerProxyPolicy: () => () => ({}),
}));
vi.mock('./sales-backup', async (original) => ({
  ...(await original<typeof import('./sales-backup')>()),
  hasSales: async () => false,
}));
// This fixture uses MemoryDocStore rather than a SQL database and has no
// connector tables. Keep its existing publication/provider-lock assertion.
vi.mock('./parkio-backup', async (original) => ({
  ...(await original<typeof import('./parkio-backup')>()),
  hasParkio: async () => false,
}));
vi.mock('./publication-store', async (original) => ({
  ...(await original<typeof import('./publication-store')>()),
  PublicationStore: class {
    async draft() {
      return { draft: emptyDraft(), revision: null };
    }
    async published() {
      return null;
    }
  },
}));

it('serves the real Worker publication path while its provider lock is held after hydration', async () => {
  const { default: worker } = await import('./index');
  const { withRequestLock } = await import('./lock');
  const env = {
    DOMBOT_AUTH: 'password',
    DOMBOT_PASSWORD: crypto.randomUUID(),
    DOMBOT_SECRET: btoa('synthetic-test-root-key-32-bytes!!'),
  } as Env;
  const warm = await worker.fetch(
    new Request('https://worker.example/api/getSettings', {
      method: 'POST',
      headers: {
        Origin: 'https://worker.example',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ args: [] }),
    }),
    env,
  );
  expect(warm.status).toBe(200);
  const enable = await worker.fetch(
    new Request('https://worker.example/api/updateSettings', {
      method: 'POST',
      headers: {
        Origin: 'https://worker.example',
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ args: [{ mcpEnabled: true }] }),
    }),
    env,
  );
  expect(enable.status).toBe(200);
  const discovery = await worker.fetch(
    new Request(
      'https://worker.example/.well-known/oauth-authorization-server',
    ),
    env,
  );
  expect(await discovery.json()).toMatchObject({
    scopes_supported: ['portfolio:read', 'portfolio:sync', 'domains:write'],
  });
  let release!: () => void;
  let entered!: () => void;
  const started = new Promise<void>((resolve) => {
    entered = resolve;
  });
  const held = withRequestLock(async () => {
    entered();
    await new Promise<void>((resolve) => {
      release = resolve;
    });
  });
  await started;
  try {
    for (const path of ['/publishing', '/publishing/site']) {
      let timer: ReturnType<typeof setTimeout> | undefined;
      try {
        const response = await Promise.race([
          worker.fetch(new Request('https://worker.example' + path), env),
          new Promise<null>((resolve) => {
            timer = setTimeout(() => resolve(null), 1000);
          }),
        ]);
        expect(response?.status, path).toBe(200);
        expect(await response!.json()).toMatchObject({
          draft: emptyDraft(),
          review: [],
        });
      } finally {
        clearTimeout(timer);
      }
    }
  } finally {
    release();
    await held;
  }
});
