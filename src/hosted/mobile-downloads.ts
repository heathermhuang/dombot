import { mobileArtwork } from './mobile-artwork';

const appleId = 6852303903;
const bundle = 'domains.domains.mobile';
export const playUrl =
  'https://play.google.com/store/apps/details?id=' + bundle;
export const iosStatus = '<span class="ios-status">Coming soon to iOS</span>';
export const appleUrl = 'https://apps.apple.com/app/id' + appleId;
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
  return `<nav class="mobile-downloads" aria-label="Download Domains – Portfolio Manager">
    ${apple ? `<a href="${appleUrl}" rel="noreferrer"><img width="132" height="44" alt="Download on the App Store" src="${mobileArtwork.apple.path}"></a>` : ''}
    <a href="${playUrl}" rel="noreferrer"><img width="170" height="66" alt="Get it on Google Play" src="${mobileArtwork.play.path}"></a>
    ${apple ? '' : iosStatus}
  </nav>`;
}

export function mobileSection(apple: boolean): string {
  return `<section class="container mobile-section" id="mobile" aria-labelledby="mobile-title">
    <div class="mobile-copy">
      <h2 id="mobile-title">Your portfolio <em>on your phone.</em></h2>
      <p>Use your domains.domains account in <strong>Domains – Portfolio Manager</strong>. Try the sample portfolio before signing in.</p>
      <ul>
        <li>Check renewal estimates and set reminders.</li>
        <li>Get alerts and reply to verified buyer inquiries.</li>
        <li>Ask which domains expire next with read-only MCP access.</li>
      </ul>
      ${mobileDownloads(apple)}
      <a class="mobile-help" href="/support#connect-phone">How to connect your phone →</a>
    </div>
    <figure>
      <div class="mobile-screens">
        <a href="${mobileArtwork.renewals.path}"><img src="${mobileArtwork.renewals.path}" width="540" height="960" loading="lazy" alt="Enlarge the Renewals screen showing a 30-day cost estimate and upcoming dates"></a>
        <a href="${mobileArtwork.ask.path}"><img src="${mobileArtwork.ask.path}" width="540" height="960" loading="lazy" alt="Enlarge the Ask screen showing which domains expire in the next 30 days"></a>
      </div>
      <figcaption>Android screenshots · Sample portfolio and estimates</figcaption>
    </figure>
  </section>`;
}
