import { z } from 'zod';
import { notificationPreferencesSchema } from '../../shared/notification-policy';

export const savedNotificationSchema = z.object({
  preferences: notificationPreferencesSchema,
  revision: z.string().uuid().nullable(),
  verified: z.boolean(),
  address: z.string().email().optional(),
  workspaceId: z.string().uuid().optional(),
  deliveryEnabled: z.boolean(),
  deliveries: z.array(z.object({ state: z.string(), count: z.number() })),
});
export type SavedNotifications = z.infer<typeof savedNotificationSchema>;
export class NotificationRequestError extends Error {
  constructor(
    message: string,
    readonly status: number,
  ) {
    super(message);
  }
}
export async function notificationRequest(
  path: string,
  method = 'GET',
  body?: unknown,
) {
  const response = await fetch(path, {
    method,
    credentials: 'same-origin',
    signal: AbortSignal.timeout(15_000),
    ...(body === undefined
      ? {}
      : {
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(body),
        }),
  });
  const value = await response.json().catch(() => null);
  const fallback =
    method === 'GET'
      ? 'Could not load notification settings.'
      : 'Could not save notification settings.';
  if (!value || typeof value !== 'object')
    throw new NotificationRequestError(fallback, response.status);
  if (!response.ok)
    throw new NotificationRequestError(
      typeof value.error === 'string' ? value.error : fallback,
      response.status,
    );
  return value;
}
