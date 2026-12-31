import { createHash } from 'node:crypto';
import { mobileArtwork } from './mobile-artwork';
import { afterEach, expect, it, vi } from 'vitest';
import gateway from './gateway';

const app = {
  trackId: 6852303903,
  bundleId: 'domains.domains.mobile',
  kind: 'software',
};
const android =
  'href="https://play.google.com/store/apps/details?id=domains.domains.mobile"';
const ios = 'href="https://apps.apple.com/app/id6852303903"';
const origin = 'https://domains.domains';
const page = async (path: string) => {
  const result = await gateway.fetch(new Request(origin + path), {
    CANONICAL_ORIGIN: origin,
  } as HostedEnv);
  expect(result.status).toBe(200);
  return result.text();
};

afterEach(() => vi.unstubAllGlobals());

it.each([
  { label: 'public app', results: [app], visible: true },
  { label: 'not yet listed', results: [], visible: false },
  {
    label: 'different bundle',
    results: [{ ...app, bundleId: 'other' }],
    visible: false,
  },
  {
    label: 'different listing',
    results: [{ ...app, trackId: 1 }],
    visible: false,
  },
  { label: 'store unavailable', results: null, visible: false },
])(
  'shows verified links on home and support for $label',
  async ({ results, visible }) => {
    let saved: Response | undefined;
    const lookup = vi.fn(async () => {
      if (!results) throw new Error('offline');
      return Response.json({ results });
    });
    vi.stubGlobal('fetch', lookup);
    vi.stubGlobal('caches', {
      default: {
        match: async () => saved?.clone(),
        put: async (_: string, response: Response) => {
          saved = response;
        },
      },
    });
    const initial = await page('/support');
    expect(initial).toContain(android);
    expect(initial).not.toContain(ios);
    expect(initial).toContain('Coming soon to iOS');
    await vi.waitFor(() => expect(saved).toBeDefined());
    for (const path of ['/', '/support']) {
      const html = await page(path);
      expect(html).toContain(android);
      expect(html.includes(ios)).toBe(visible);
      expect(
        html.match(/<span class="ios-status">Coming soon to iOS<\/span>/g) ??
          [],
      ).toHaveLength(visible ? 0 : path === '/' ? 2 : 1);
      expect(html.includes('Coming soon to iOS')).toBe(!visible);
      expect(html.includes(mobileArtwork.apple.path)).toBe(visible);
      expect(html).toContain(mobileArtwork.play.path);
      expect(html).not.toContain('itunes.apple.com');
    }
    expect(lookup).toHaveBeenCalledOnce();
    expect(lookup).toHaveBeenCalledWith(
      'https://itunes.apple.com/lookup?id=6852303903&country=sg',
      expect.objectContaining({ redirect: 'manual' }),
    );
  },
);

it('uses sample screenshots, verified store branding and accurate connection help', async () => {
  const home = await page('/');
  expect(home).toContain('id="mobile"');
  expect(home).toContain('Domains – Portfolio Manager');
  expect(home).toContain('Sample portfolio and estimates');
  expect(home).toContain('href="/support#connect-phone"');
  const help = await page('/support');
  expect(help).toContain('return to the app automatically');
  expect(help).not.toContain('choose <strong>Return to Domains');
  expect(help).toContain('/privacy#mobile-alerts');
  const privacy = await gateway.fetch(new Request(origin + '/privacy'), {
    LEGAL_OPERATOR_NAME: 'Operator',
    LEGAL_JURISDICTION: 'Hong Kong',
  } as HostedEnv);
  const policy = await privacy.text();
  for (const text of [
    'id="mobile-alerts"',
    'device push token',
    'Apple Push Notification service',
    'Firebase Cloud Messaging',
    'Expo',
    'quiet hours',
  ])
    expect(policy).toContain(text);
});

it('serves all four immutable local assets with the expected content and cache key', async () => {
  const home = await page('/');
  for (const [name, asset] of Object.entries(mobileArtwork)) {
    const response = await gateway.fetch(new Request(origin + asset.path), {
      PUBLIC_SITE_ADDRESSES_ENABLED: 'true',
    } as HostedEnv);
    expect(response.status).toBe(200);
    expect(response.headers.get('Content-Type')).toContain(asset.type);
    expect(response.headers.get('Cache-Control')).toContain('immutable');
    const bytes = Buffer.from(await response.arrayBuffer());
    expect(asset.path).toContain(
      createHash('sha256').update(bytes).digest('hex').slice(0, 12),
    );
    expect(home.includes(asset.path)).toBe(name !== 'apple');
  }
});
