import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import gateway from './gateway';
import { landingCountScript } from './landing-counts';
import { accountForm, home } from './views';
import { landingScript, landingScriptPath } from './landing-interactions';

const production = 'https://domains.domains';

describe('hosted public landing', () => {
  it('offers a live readiness check without collecting any domain or credential on the landing page', () => {
    const html = home(true, true, true);
    expect(html).toContain('Connect your AI to <em>your portfolio.</em>');
    expect(html).toContain(
      'href="https://scan.domains.domains/listing-check">Check a public listing',
    );
    expect(html).toContain('https://domains.domains/mcp');
    expect(html).toContain('href="/account/mcp"');
    expect(html).toContain('Sign in and approve access');
    expect(html).toContain('href="/connect-agent"');
    expect(html).toContain('href="/catalog">Browse domains</a>');
    expect(home(false, true, false)).not.toContain('href="/catalog"');
    expect(html).not.toContain('href="/domains"');
    expect(html).toContain('href="/security"');
    expect(html).toContain('href="/support">Support</a>');
    expect(html).not.toMatch(/<(form|input)\b/i);
    expect(landingScript).not.toMatch(
      /\b(fetch|XMLHttpRequest|sendBeacon|localStorage|sessionStorage|innerHTML)\b/,
    );
  });

  it('shows a published total only after every catalog page succeeds', async () => {
    async function render(pages: (number | null)[]) {
      const label = { textContent: '' };
      const urls: string[] = [];
      runInNewContext(landingCountScript, {
        document: { querySelector: () => label },
        window: {},
        async fetch(url: string) {
          urls.push(url);
          const count = pages.shift();
          return {
            ok: count != null,
            json: async () => ({
              count,
              nextCursor: pages.length ? 'next' : null,
            }),
          };
        },
      });
      await new Promise<void>((resolve) => setImmediate(resolve));
      return { text: label.textContent, urls };
    }
    expect(await render([20, 10])).toEqual({
      text: ' (30 published domains)',
      urls: [
        '/api/agent/published-count',
        '/api/agent/published-count?cursor=next',
      ],
    });
    expect((await render([0])).text).toBe(' (0 published domains)');
    expect((await render([1])).text).toBe(' (1 published domain)');
    expect((await render([20, null])).text).toBe('');
  });

  it('renders the first slide and gates the buyer example', () => {
    const html = home(true, true, true);
    expect(html).toContain('data-demo-controls hidden');
    expect(html).toContain('data-demo-position>1 of 4');
    expect(html).toContain(
      'id="demo-renewals" data-demo-scene data-demo-label="Upcoming renewals" aria-label="Upcoming renewals example">',
    );
    for (const [id, label] of [
      ['draft', 'Give a domain its own page'],
      ['marketplaces', 'Before you share a listing'],
      ['catalog', 'Find a domain to inquire about'],
    ]) {
      expect(html).toContain(
        `id="demo-${id}" data-demo-scene data-demo-label="${label}" aria-label="${label} example" hidden inert`,
      );
    }
    expect(html).toContain('Unsaved proposal');
    expect(html).toContain('Sample portfolio');
    expect(html).toContain(
      'href="https://scan.domains.domains/listing-check">inspect your public listing and for-sale DNS',
    );
    expect(html).not.toMatch(/bangkok\.vc|015\.io/i);
    const withoutCatalog = home(true, true, false);
    expect(withoutCatalog).toContain('data-demo-position>1 of 3');
    expect(withoutCatalog).not.toContain('id="demo-catalog"');
  });

  it('cancels playback when switching examples and preserves the result with reduced motion', () => {
    function control(textContent = '') {
      return {
        hidden: true,
        textContent,
        click: () => {},
        addEventListener(_name: string, listener: () => void) {
          this.click = listener;
        },
      };
    }

    function example(id: string, text: string) {
      const play = control('Play example');
      const typed = { textContent: text };
      const progress = { textContent: '' };
      const matches = new Set(['matched']);
      const playing = new Set<string>();
      const classList = (classes: Set<string>) => ({
        add: classes.add.bind(classes),
        remove: classes.delete.bind(classes),
      });
      const elements = new Map<string, { textContent: string }>([
        ['[data-demo-play]', play],
        ['[data-demo-typed]', typed],
        ['[data-demo-progress]', progress],
      ]);
      return {
        dataset: { demoLabel: id },
        hidden: true,
        inert: true,
        contains: () => false,
        play,
        typed,
        progress,
        matches,
        playing,
        classList: classList(playing),
        querySelector: (selector: string) => elements.get(selector),
        querySelectorAll: () => [{ classList: classList(matches) }],
      };
    }

    const first = example('demo-renewals', 'What expires next?');
    first.hidden = first.inert = false;
    const second = example('demo-draft', 'Can you suggest a draft?');
    const previous = control();
    const next = control();
    const position = { textContent: '1 of 2' };
    const title = { textContent: 'demo-renewals' };
    const elements = new Map<string, unknown>([
      ['[data-demo-prev]', previous],
      ['[data-demo-next]', next],
      ['[data-demo-position]', position],
      ['[data-demo-title]', title],
    ]);
    const controls = {
      hidden: true,
      addEventListener: () => {},
      querySelector: (selector: string) => elements.get(selector),
    };
    const deck = { addEventListener: () => {}, setAttribute: () => {} };
    const timers = new Map<number, () => void>();
    const motion = {
      matches: false,
      change: () => {},
      addEventListener(_name: string, listener: () => void) {
        this.change = listener;
      },
    };
    runInNewContext(landingScript, {
      document: {
        querySelector: () => ({
          querySelector: (selector: string) =>
            selector === '.demo-slides' ? deck : controls,
          querySelectorAll: (selector: string) =>
            selector === '[data-demo-scene]'
              ? [first, second]
              : [first.play, second.play],
        }),
      },
      window: {
        matchMedia: () => motion,
        setTimeout: (callback: () => void, delay: number) => {
          timers.set(delay, () => {
            timers.delete(delay);
            callback();
          });
          return delay;
        },
        clearTimeout: (timer: number) => timers.delete(timer),
      },
    });

    expect(controls.hidden).toBe(false);
    expect(first.play.hidden).toBe(false);
    first.play.click();
    expect(first.play.textContent).toBe('Stop demo');
    expect(first.playing.has('is-playing')).toBe(true);
    expect(first.matches.has('matched')).toBe(false);
    timers.get(1100)?.();
    expect(first.progress.textContent).toBe('Checking…');
    next.click();
    expect(first.hidden && first.inert).toBe(true);
    expect(second.hidden || second.inert).toBe(false);
    expect(position.textContent).toBe('2 of 2');
    expect(title.textContent).toBe('demo-draft');
    expect(first.typed.textContent).toBe('What expires next?');
    expect(first.matches.has('matched')).toBe(true);
    expect(timers.size).toBe(0);
    second.play.click();
    timers.get(2300)?.();
    expect(second.playing.size).toBe(0);
    expect(second.typed.textContent).toBe('Can you suggest a draft?');
    expect(second.matches.has('matched')).toBe(true);

    second.play.click();
    second.play.click();
    expect(timers.size).toBe(0);
    expect(second.play.textContent).toBe('Play example');

    second.play.click();
    motion.matches = true;
    motion.change();
    expect(second.play.hidden).toBe(true);
    expect(second.playing.size).toBe(0);
    expect(timers.size).toBe(0);
    next.click();
    expect(first.hidden).toBe(false);
    expect(position.textContent).toBe('1 of 2');
    previous.click();
    expect(second.hidden).toBe(false);
    previous.click();
    expect(first.hidden).toBe(false);
    expect(first.play.hidden).toBe(true);
    expect(first.matches.has('matched')).toBe(true);
  });

  it('serves exact versioned JavaScript under the restrictive landing policy', async () => {
    expect(landingScriptPath).toContain(
      createHash('sha256').update(landingScript).digest('hex').slice(0, 12),
    );
    const script = await gateway.fetch(
      new Request(production + landingScriptPath),
      {} as HostedEnv,
    );
    expect(script.status).toBe(200);
    expect(script.headers.get('Content-Type')).toContain('text/javascript');
    expect(script.headers.get('Cache-Control')).toContain('immutable');
    expect(await script.text()).toBe(landingScript);
    const page = await gateway.fetch(new Request(production), {} as HostedEnv);
    const policy = page.headers.get('Content-Security-Policy');
    expect(page.headers.get('Cache-Control')).toBe('no-store, no-transform');
    expect(policy).toContain("default-src 'none'");
    expect(policy).toContain("script-src 'self'");
    expect(policy).not.toContain('connect-src');
    expect(policy).not.toContain("script-src 'unsafe-inline'");
  });

  it.each(['true', 'false'])(
    'serves support without a session when public addresses are %s',
    async (enabled) => {
      const env = { PUBLIC_SITE_ADDRESSES_ENABLED: enabled } as HostedEnv;
      const response = await gateway.fetch(
        new Request(production + '/support'),
        env,
      );
      expect(response.status).toBe(200);
      expect(response.headers.get('Cache-Control')).toBe(
        'no-store, no-transform',
      );
      expect(response.headers.get('Content-Type')).toContain('text/html');
      expect(response.headers.get('Content-Security-Policy')).toContain(
        "default-src 'none'",
      );
      expect(response.headers.get('Set-Cookie')).toBeNull();
      const html = await response.text();
      expect(html).toContain('<h1>Domains support</h1>');
      expect(html).toContain('href="mailto:domains@domains.domains"');
      expect(html).toContain('Send test notification');
      expect(html).toContain('id="delete-account"');
      expect(html).toContain('href="/account/close"');
      expect(html).toContain('href="/privacy"');
      expect(html).not.toMatch(/<(form|input|script)\b/i);
      const slash = await gateway.fetch(
        new Request(production + '/support/'),
        env,
      );
      expect(slash.status).toBe(308);
      expect(slash.headers.get('Location')).toBe('/support');
    },
  );

  it('serves the public security page even with public portfolio addresses enabled', async () => {
    const response = await gateway.fetch(
      new Request(production + '/security'),
      { PUBLIC_SITE_ADDRESSES_ENABLED: 'true' } as HostedEnv,
    );
    expect(response.status).toBe(200);
    expect(response.headers.get('Cache-Control')).toBe(
      'no-store, no-transform',
    );
    const html = await response.text();
    expect(html).toContain('Inside your private workspace.');
    expect(html).toContain('manages the encryption keys.');
    expect(html).toContain('Workers for Platforms');
    expect(html).not.toContain('Change your password');
  });

  it('retains signup gating and keeps the landing composition off account pages', () => {
    expect(home(false, false)).toContain(
      'By invitation, as accounts become available.',
    );
    expect(home(false, false)).not.toContain('Create free account');
    expect(home(false, true)).toContain('Create free account');
    expect(accountForm('login')).not.toContain('.landing-intro');
    expect(accountForm('login')).not.toContain('Is your domain name');
  });
});
