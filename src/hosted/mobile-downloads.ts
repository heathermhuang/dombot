const appleId = 6852303903;
const bundle = 'domains.domains.mobile';
const key = 'https://domains.domains/.store-cache/ios-' + appleId;

// The existing Android release is public. Never advertise a TestFlight build.
// Keep the store lookup off the request path and send no visitor information.
async function refresh(cache: Cache) {
  let available = false;
  let seconds = 300;
  try {
    const response = await fetch(
      'https://itunes.apple.com/lookup?id=' + appleId + '&country=sg',
      { redirect: 'manual', signal: AbortSignal.timeout(4000) },
    );
    if (response.ok) {
      const data = await response.json<{
        results: { trackId: number; bundleId: string; kind: string }[];
      }>();
      available = data.results.some(
        (app) =>
          app.trackId === appleId &&
          app.bundleId === bundle &&
          app.kind === 'software',
      );
      seconds = available ? 86400 : 1800;
    }
  } catch {
    // A transient store error should only postpone the next availability check.
  }
  await cache.put(
    key,
    new Response(available ? 'yes' : 'no', {
      headers: { 'Cache-Control': 'public, max-age=' + seconds },
    }),
  );
}

export async function appleAvailable(
  keep: (work: Promise<void>) => void,
): Promise<boolean> {
  if (typeof caches === 'undefined') return false;
  try {
    const cache = caches.default;
    const prior = await cache.match(key);
    if (prior) return (await prior.text()) === 'yes';
    keep(refresh(cache).catch(() => {}));
  } catch {
    // Support and Android downloads work even without the edge cache.
  }
  return false;
}

export function mobileDownloads(apple: boolean): string {
  return `<nav class="mobile-downloads" aria-label="Download the Domains app">
    <span>Get the app</span>
    <a href="https://play.google.com/store/apps/details?id=${bundle}" rel="noreferrer">Google Play <span aria-hidden="true">↗</span></a>
    ${apple ? `<a href="https://apps.apple.com/app/id${appleId}" rel="noreferrer">App Store <span aria-hidden="true">↗</span></a>` : ''}
  </nav>`;
}
