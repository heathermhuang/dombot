import { it, expect } from 'vitest';
import { readInventoryHealth } from './inventory-health';
import { tenantDataCipher } from './keys';
import type { DomBotEnvironment } from './engine-contract';

it('finds an overdue sibling without a sync event and withholds private data', async () => {
  const cipher = await tenantDataCipher(new Uint8Array(32));
  const seal = async (v: unknown) =>
    JSON.stringify({
      __sealed: 1,
      alg: 'aes-gcm',
      ct: await cipher.seal(JSON.stringify(v)),
    });
  const now = Date.now();
  const rows = await Promise.all(
    [18, 36, 72].map(async (hours) => ({
      key: String(hours),
      minutes: await seal(1440),
      disabled: await seal(['72']),
      value: await seal({
        data: {
          lastSyncedAt: now - hours * 3600000,
          domains: [
            {
              domainName: 'private.example',
              expirationDate: new Date(now + 86400000),
            },
          ],
        },
      }),
    })),
  );
  const env = {
    DOMBOT_SECRET: btoa('\0'.repeat(32)),
    DB: { prepare: () => ({ all: async () => ({ results: rows }) }) },
  } as unknown as DomBotEnvironment;
  const health = await readInventoryHealth(env);
  expect(health).toMatchObject({
    enabled: 2,
    overdue: 1,
    critical: 1,
    warning: 0,
    expiring: 1,
  });
  expect(JSON.stringify(health)).not.toContain('private.example');
  rows[0].minutes = await seal(0);
  expect((await readInventoryHealth(env)).enabled).toBe(0);
  rows[0].minutes = await seal(1440);
  rows[0].value = '{}';
  await expect(readInventoryHealth(env)).rejects.toThrow();
});

it('reports previously rejected and new pauses without replaying legacy mail or disclosing cached errors', async () => {
  const cipher = await tenantDataCipher(new Uint8Array(32));
  const id = crypto.randomUUID();
  const rows = await Promise.all(
    [undefined, { state: 'paused', incident: id }].map(
      async (authentication, n) => ({
        key: String(n),
        disabled: null,
        minutes: null,
        value: JSON.stringify({
          __sealed: 1,
          alg: 'aes-gcm',
          ct: await cipher.seal(
            JSON.stringify({
              data: {
                domains: [],
                lastSyncedAt: 1000,
                lastError:
                  "Request to 'https://registrar.invalid/list' failed with HTTP 401",
                inventoryFailures: 2,
                inventoryRetryAt: 9999,
                authentication,
              },
            }),
          ),
        }),
      }),
    ),
  );
  const env = {
    DOMBOT_SECRET: btoa('\0'.repeat(32)),
    DB: { prepare: () => ({ all: async () => ({ results: rows }) }) },
  } as unknown as DomBotEnvironment;
  const health = await readInventoryHealth(env);
  expect(health).toMatchObject({ paused: 2, reconnect: [id] });
  expect(JSON.stringify(health)).not.toContain('registrar.invalid');
});
