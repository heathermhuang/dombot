import { afterEach, describe, expect, it, vi } from 'vitest';
import { notificationRequest } from './notification-client';

describe('notification preferences feedback', () => {
  afterEach(() => vi.unstubAllGlobals());
  it('offers a load error when a session or host returns HTML', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(new Response('<!doctype html>')),
    );
    await expect(
      notificationRequest('/account/notifications'),
    ).rejects.toMatchObject({
      message: 'Could not load notification settings.',
    });
  });
  it('retains an actionable conflict from a save response', async () => {
    vi.stubGlobal(
      'fetch',
      vi
        .fn()
        .mockResolvedValue(
          Response.json(
            { error: 'Settings changed in another tab. Reload before saving.' },
            { status: 409 },
          ),
        ),
    );
    await expect(
      notificationRequest('/account/notifications', 'PATCH', {}),
    ).rejects.toMatchObject({
      status: 409,
      message: 'Settings changed in another tab. Reload before saving.',
    });
  });
});
