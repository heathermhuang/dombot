import type { Preferences } from './portfolio';

export type AlertStatus = 'off' | 'blocked' | 'push' | 'local' | 'pending';
export const defaultsFor = (zone: string): Preferences => ({
  buyers: true,
  renewals: true,
  quiet: true,
  zone,
});

export function choicesForPhone(
  saved: Preferences | null,
  remembered: string | null,
  zone: string,
): Preferences {
  if (saved) return { ...saved, zone };
  if (remembered !== null) {
    const { buyers, renewals, quiet } = JSON.parse(remembered);
    if ([buyers, renewals, quiet].some((v) => typeof v !== 'boolean'))
      throw Error('Check alert preferences.');
    return { buyers, renewals, quiet, zone };
  }
  return defaultsFor(zone);
}
export const preferenceKey = (workspace: string) =>
  'domains-alerts-' + workspace;

type Permission = 'granted' | 'denied' | 'undetermined';
// On Android 13+, the system may describe the never-requested state as
// denied while still allowing the first prompt. Remember our actual request.
export function permissionState(
  result: { granted: boolean; status: string; canAskAgain: boolean },
  android: boolean,
  alreadyAsked: boolean,
  manual: boolean,
): Permission {
  if (result.granted) return 'granted';
  if (!result.canAskAgain || (!manual && alreadyAsked)) return 'denied';
  return result.status === 'undetermined' || android
    ? 'undetermined'
    : 'denied';
}

export interface Enrollment {
  preferences: Preferences;
  remote: boolean;
  enrolled: boolean;
  saved: Preferences | null;
  // A new session or a new token should refresh even an existing registration.
  refreshToken: boolean;
  manual: boolean;
  current: () => boolean;
  permission: () => Promise<Permission>;
  prompt: () => Promise<boolean>;
  deviceToken: () => Promise<string>;
  save: (preferences: Preferences, token: string | null) => Promise<void>;
}
export async function enrollAlerts(input: Enrollment): Promise<AlertStatus> {
  const {
    preferences: p,
    saved,
    remote,
    manual,
    refreshToken,
    enrolled,
    current,
  } = input;
  if (!current()) return 'pending';
  const prefs = { ...p, buyers: remote && p.buyers };
  const enabled = prefs.buyers || prefs.renewals;
  if (!enabled) {
    if (manual || enrolled) await input.save(prefs, null);
    return 'off';
  }
  const permission = await input.permission();
  if (!current()) return 'pending';
  if (permission !== 'granted') {
    if (permission === 'denied' || !(await input.prompt())) return 'blocked';
  }
  if (!current()) return 'pending';
  const changed =
    !saved ||
    saved.buyers !== prefs.buyers ||
    saved.renewals !== prefs.renewals ||
    saved.quiet !== prefs.quiet ||
    saved.zone !== prefs.zone;
  if (manual || changed || (remote && (!enrolled || refreshToken))) {
    const token = remote ? await input.deviceToken() : null;
    if (!current()) return 'pending';
    if (remote && !token) throw Error('Notification registration unavailable.');
    await input.save(prefs, token);
  }
  return remote ? 'push' : 'local';
}
