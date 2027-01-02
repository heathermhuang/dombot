import { z } from 'zod';
import { readWorkspace } from './workspace-observation';

const interval = 10 * 60_000;
const time = z.number().int().nonnegative().safe();
const status = z.enum(['healthy', 'paused', 'unarmed', 'unavailable']);
const snapshot = z.object({
  checkedAt: time,
  observed: status,
  reported: status,
});
const workspaceIds = z
  .array(z.union([z.literal('*'), z.string().uuid()]))
  .max(1000);
const health = z.object({
  workspace: z.string(),
  alarmAt: time.nullable(),
  maintenance: z.object({
    paused: z.boolean(),
    inspection: z.object({ state: z.enum(['empty', 'work', 'unknown']) }),
  }),
});
const notice = {
  healthy: 'Scheduled registrar jobs can run again',
  paused: 'Scheduled registrar jobs are paused',
  unarmed: 'Scheduled registrar jobs have no current alarm',
  unavailable: 'Scheduled registrar jobs could not be verified',
};

export function registrarScheduleScope(raw: string | undefined) {
  try {
    return new Set(
      raw === undefined ? [] : workspaceIds.parse(JSON.parse(raw)),
    );
  } catch {
    console.warn('Invalid registrar schedule watch scope');
    return new Set<string>();
  }
}

export async function observeRegistrarSchedule(
  env: HostedEnv,
  workspace: string,
  stored: unknown,
  now: number,
) {
  const prior = snapshot.safeParse(stored).data;
  if (prior && now - prior.checkedAt < interval) return { snapshot: prior };

  let observed: z.infer<typeof status> = 'unavailable';
  try {
    const { value } = await readWorkspace(
      env,
      workspace,
      'health',
      (body) => health.parse(body),
      { timeoutMs: 4000 },
    );
    if (value.workspace !== workspace) throw Error('Unexpected workspace');
    const { alarmAt, maintenance } = value;
    const inspection = maintenance.inspection.state;
    if (maintenance.paused) observed = 'paused';
    else if (alarmAt !== null && alarmAt > now - interval) observed = 'healthy';
    else if (inspection !== 'unknown') observed = 'unarmed';
  } catch {
    // A failed signed read leaves the underlying scheduler state unknown.
  }

  const previous = prior?.reported ?? 'healthy';
  // A running alarm can briefly disappear from storage. Confirm that and failed
  // observations on a later pass. An explicit operator pause is definitive.
  const confirmed =
    observed === 'paused' ||
    observed === 'healthy' ||
    observed === prior?.observed;
  const reported = confirmed ? observed : previous;
  return {
    snapshot: { checkedAt: now, observed, reported },
    detail:
      previous === reported
        ? undefined
        : `Portfolio ${workspace.slice(0, 8)} · ${notice[reported]}`,
  };
}
