import * as Notifications from 'expo-notifications';
import { Platform } from 'react-native';
import { localDates, warningTime } from './reminder-plan';
import type { Portfolio } from './portfolio';

let pending = Promise.resolve();
export function scheduleLocal(profile?: Portfolio) {
  const run = async () => {
    if (Platform.OS === 'web') return 0;
    const dates =
      profile?.preferences?.renewals && !profile.pushEnrolled
        ? localDates(profile.reminders, profile.sessionExpires ?? 0)
        : [];
    const prefix = 'domains-renewal-';
    const wanted = new Map(dates.map((at) => [prefix + at, at]));
    const warning =
      profile?.preferences?.renewals ||
      (profile?.pushEnrolled && profile.preferences?.buyers)
        ? warningTime(profile.sessionExpires)
        : null;
    const warningId = prefix + 'expires-' + warning;
    if (warning) wanted.set(warningId, warning);
    const scheduled = await Notifications.getAllScheduledNotificationsAsync();
    for (const item of scheduled) {
      if (!item.identifier.startsWith(prefix)) continue;
      if (!wanted.delete(item.identifier))
        await Notifications.cancelScheduledNotificationAsync(item.identifier);
    }
    if (wanted.size && !(await Notifications.getPermissionsAsync()).granted)
      throw Error('Allow notifications in your phone settings.');
    for (const [identifier, date] of wanted) {
      await Notifications.scheduleNotificationAsync({
        identifier,
        content: {
          title: 'Domains',
          body:
            identifier === warningId
              ? 'Sign in again today to keep phone alerts active.'
              : 'Review your upcoming renewals.',
          data: { category: 'renewals' },
          sound: 'default',
        },
        trigger: {
          type: Notifications.SchedulableTriggerInputTypes.DATE,
          date,
          channelId: 'domains',
        },
      });
    }
    return dates.length;
  };
  const next = pending.then(run);
  pending = next.then(
    () => undefined,
    () => undefined,
  );
  return next;
}
