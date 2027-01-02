import { afterEach, it, expect, vi } from 'vitest';
import { Accounts } from './accounts';
import { expiryReview } from './expiry-review';
import * as registration from './mobile-registration';
const owner = { id: crypto.randomUUID(), workspace_id: crypto.randomUUID() };
const env = { AUTH_PEPPER: 'k'.repeat(42) } as HostedEnv;
const names = ['alpha.example', 'beta.example', 'other.example'];
const read = vi.fn();
afterEach(() => {
  vi.restoreAllMocks();
  read.mockReset();
});
it('reviews only eligible imports and binds each date to the portfolio and name', async () => {
  vi.spyOn(Accounts.prototype, 'rateLimit').mockResolvedValue(true);
  const lookup = vi
    .spyOn(registration, 'lookupDomain')
    .mockImplementation(async (domain) =>
      Response.json({
        status: 'found',
        row: { domain, expirationDate: '2099-01-01' },
      }),
    );
  read.mockResolvedValueOnce({
    eligible: names.slice(0, 2).map((domain) => ({ domain, addedAt: 123 })),
  });
  const review = await expiryReview(
    env,
    owner,
    { mode: 'check', names },
    { read },
  );
  expect(review.status).toBe(200);
  const { results } = await review.json<{
    results: { domain: string; proof: string; date: string; reason?: string }[];
  }>();
  expect(results.map((r) => r.domain)).toEqual(names);
  expect(lookup).toHaveBeenCalledTimes(2);
  expect(results[2].reason).toBeTruthy();
  const { domain, date, proof } = results[0];
  const save = (item: unknown, session = owner) =>
    expiryReview(env, session, { mode: 'save', items: [item] }, { read });
  expect(
    (
      await save(
        { domain, date, proof },
        { ...owner, workspace_id: crypto.randomUUID() },
      )
    ).status,
  ).toBe(409);
  expect((await save({ domain: names[1], date, proof })).status).toBe(409);
  expect((await save({ domain, date: '2099-01-02', proof })).status).toBe(409);
  expect(read).toHaveBeenCalledTimes(1);
  read.mockResolvedValueOnce({ saved: 1 });
  expect((await save({ domain, date, proof })).status).toBe(200);
  expect(read).toHaveBeenLastCalledWith('/api/registry-expiries', {
    mode: 'save',
    items: [{ domain, date, addedAt: 123 }],
  });
});
it('applies the workspace rate limit before a registry read', async () => {
  vi.spyOn(Accounts.prototype, 'rateLimit').mockResolvedValue(false);
  expect(
    (await expiryReview(env, owner, { mode: 'check', names }, { read })).status,
  ).toBe(429);
  expect(read).not.toHaveBeenCalled();
});
