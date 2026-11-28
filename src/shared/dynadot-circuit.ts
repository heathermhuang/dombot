import { z } from 'zod';

export const DYNADOT_MAX_RECOVERY_PROBES = 3;

export const dynadotCircuitSchema = z.object({
  state: z.enum(['open', 'half_open', 'attention_required']),
  reason: z.literal('failed_request_ip'),
  scope: z.literal('global'),
  probes: z.number().int().min(0).max(DYNADOT_MAX_RECOVERY_PROBES),
  notBefore: z.number().int().nonnegative().safe(),
});

export type DynadotCircuitStatus = z.infer<typeof dynadotCircuitSchema>;

export function dynadotRestrictionDisposition(
  restriction: DynadotCircuitStatus,
) {
  if (restriction.state !== 'attention_required') return 'waiting';
  return restriction.probes >= DYNADOT_MAX_RECOVERY_PROBES
    ? 'exhausted'
    : 'verify-egress';
}

export function projectDynadotRestriction(
  restriction: DynadotCircuitStatus,
  attempts: number,
  source: 'inventory' | 'pricing' | 'rearm',
) {
  const disposition = dynadotRestrictionDisposition(restriction);
  const prefix =
    'Dynadot failed-request IP restriction. Cached domains are retained; renewal pricing is blocked with pending work retained.';
  let suffix = '';
  switch (disposition) {
    case 'exhausted':
      suffix =
        source === 'pricing'
          ? ' Automatic recovery exhausted; provider/operator action is required.'
          : ' Automatic recovery stopped after three unsuccessful probes; provider/operator action is required.';
      break;
    case 'verify-egress':
      suffix =
        ' Automatic recovery requires verified affected egress; provider/operator action is required.';
      break;
    case 'waiting':
      if (source !== 'pricing') {
        const period =
          source === 'rearm' ? 'application quiet period' : 'quiet period';
        suffix = ` One inventory recovery probe is eligible after the ${period}; provider clearance is not guaranteed.`;
      }
      break;
  }
  return {
    lastError: prefix + suffix,
    recovery: {
      state: disposition === 'waiting' ? 'deferred' : 'failed',
      attempts,
      retryAt: restriction.notBefore,
      restriction,
    },
  } as const;
}
