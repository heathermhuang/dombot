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
    await vi.waitFor(() => expect(saved).toBeDefined());
    for (const path of ['/', '/support']) {
      const html = await page(path);
      expect(html).toContain(android);
      expect(html.includes(ios)).toBe(visible);
      expect(html).not.toContain('itunes.apple.com');
    }
    expect(lookup).toHaveBeenCalledOnce();
    expect(lookup).toHaveBeenCalledWith(
      'https://itunes.apple.com/lookup?id=6852303903&country=sg',
      expect.objectContaining({ redirect: 'manual' }),
    );
  },
);
