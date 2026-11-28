import { expect, it } from 'vitest';
import {
  checkDispatchAuthority,
  type DispatchClaim,
} from './request-admission';

it('rejects a claim whose deadline passes while the combined predicate is pending', async () => {
  let now = 0;
  const deadline = 10;
  const claim: DispatchClaim = {
    check: { ns: 'bulk-jobs', key: 'job', matches: async () => true },
    isLive: () => now < deadline,
  };

  const result = await checkDispatchAuthority(async (checks) => {
    expect(checks).toEqual([claim.check]);
    now = deadline;
    return true;
  }, claim);

  expect(result).toBe(false);
});
