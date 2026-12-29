import type {
  ConnectRegistrarResult,
  RegistrarAccount,
  RegistrarName,
} from '../../shared/ipc';

export const DYNADOT_ACTIVATION_NOTICE =
  'Dynadot hasn’t accepted this key yet. New settings can take 10 minutes or more. We’ll check again automatically during the first 10 minutes. You can stop waiting at any time.';

export class DynadotActivationPending extends Error {
  constructor() {
    super(
      'Dynadot still hasn’t accepted this key. If you just created it, wait a little longer and retry. Otherwise, check that the API key and secret are correct, API access is enabled, and any IP restrictions allow this connection.',
    );
  }
}

function waitForActivation(signal: AbortSignal, delay: number): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(signal.reason);
    };
    const timer = setTimeout(() => {
      signal.removeEventListener('abort', abort);
      resolve();
    }, delay);
    signal.addEventListener('abort', abort, { once: true });
    if (signal.aborted) abort();
  });
}

/** Only retry Dynadot authentication during account creation. A rejected
 * connection test never persists an account; other failures may be from saving
 * and must not be replayed. Dynadot answers 401 both for a key that isn't
 * active yet and for a bad one, so keep the wait bounded and the guidance
 * conditional. */
export async function connectRegistrarWithActivationWait(
  registrar: RegistrarName,
  connect: () => Promise<ConnectRegistrarResult>,
  signal: AbortSignal,
  onWaiting: (waiting: boolean) => void,
): Promise<RegistrarAccount> {
  // Space checks out so a fresh key gets a test at the ten-minute mark.
  const started = Date.now();
  const checks = [30, 60, 180, 300, 600].map(
    (seconds) => started + seconds * 1000,
  );
  const deadline = started + 600_000;
  for (let retry = 0; ; retry++) {
    signal.throwIfAborted();
    if (retry > 0 && Date.now() > deadline + 5_000)
      throw new DynadotActivationPending();
    const result = await connect();
    if (result.success) return result.account;
    if (registrar !== 'dynadot' || result.status !== 401)
      throw new Error(result.message);
    const now = Date.now();
    const next = checks.find((time) => time > now);
    if (retry >= checks.length || next === undefined)
      throw new DynadotActivationPending();
    onWaiting(true);
    try {
      await waitForActivation(signal, next - now);
    } finally {
      onWaiting(false);
    }
  }
}
