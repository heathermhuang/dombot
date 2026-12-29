import type { Provider } from './setup-input';

export type Activation = {
  started: number;
  due: number;
  attempt: number;
};

// The gateway permits six connection calls per workspace in ten minutes.
// Skip missed checks after backgrounding rather than replaying them.
const offsets = [30, 60, 180, 300, 600];
export function nextActivation(
  registrar: string,
  response: { status: number; code?: string },
  started: number,
  attempt: number,
  now: number,
): Activation | undefined {
  if (
    registrar !== 'dynadot' ||
    response.status !== 422 ||
    response.code !== 'dynadot_key_rejected'
  )
    return;
  const index = offsets.findIndex(
    (seconds, i) => i >= attempt && started + seconds * 1000 > now,
  );
  if (index < 0) return;
  return { started, attempt: index + 1, due: started + offsets[index] * 1000 };
}

export function activationDelay(wait: Activation, now: number) {
  // Allow timer jitter, but don't start an old attempt after a long absence.
  if (now > wait.started + 615_000 || now < wait.started) return null;
  return Math.max(0, wait.due - now);
}

export function setupLinks(provider: Provider, sample: boolean) {
  if (sample) return [];
  // Older gateways may not include the links in the setup catalog.
  const links =
    provider.links ??
    (provider.id === 'dynadot'
      ? [
          {
            label: 'Open Dynadot API settings',
            url: 'https://www.dynadot.com/account/domain/setting/api.html',
          },
        ]
      : []);
  return links.filter(({ url }) => {
    try {
      const parsed = new URL(url);
      return (
        parsed.protocol === 'https:' &&
        !parsed.username &&
        !parsed.password &&
        !parsed.port
      );
    } catch {
      return false;
    }
  });
}

export function connectionMessage(name: string, synced?: number | null) {
  if (synced == null || !Number.isSafeInteger(synced) || synced < 0)
    return (
      name +
      ' account saved. Sync is unconfirmed. Refresh your portfolio before trying again.'
    );
  if (!synced)
    return (
      name +
      ' connected. No domains were returned. Check which domains this key can access.'
    );
  return (
    name +
    ' connected. ' +
    synced +
    (synced === 1 ? ' domain synced.' : ' domains synced.')
  );
}
