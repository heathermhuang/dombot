import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import { describe, expect, it } from 'vitest';
import gateway from './gateway';
import { accountForm, home } from './views';
import { landingScript, landingScriptPath } from './landing-interactions';

const production = 'https://domains.domains';

describe('hosted public landing', () => {
  it('offers a live readiness check without collecting any domain or credential on the landing page', () => {
    const html = home(true, true, true);
    expect(html).toContain('Connect your AI to <em>your portfolio.</em>');
    expect(html).toContain(
      'href="https://scan.domains.domains/">Check a public listing',
    );
    expect(html).toContain('https://domains.domains/mcp');
    expect(html).toContain('href="/account/mcp"');
    expect(html).toContain('Sign in and approve access');
    expect(html).toContain('href="/connect-agent"');
    expect(html).toContain('href="/catalog">Browse domains</a>');
    expect(home(false, true, false)).not.toContain('href="/catalog"');
    expect(html).toContain('href="/domains"');
    expect(html).toContain('href="/security"');
    expect(html).not.toMatch(/<(form|input)\b/i);
    expect(landingScript).not.toMatch(
      /\b(fetch|XMLHttpRequest|sendBeacon|localStorage|sessionStorage|innerHTML)\b/,
    );
  });

  it('replays and stops the sample locally and honors reduced motion', () => {
    const button = {
      hidden: true,
      textContent: 'Play renewal check',
      click: () => {},
      addEventListener(_name: string, listener: () => void) {
        this.click = listener;
      },
    };
    const question = { textContent: 'Question' };
    const status = { textContent: '2 domains need review' };
    const domains = { textContent: 'data.app · mail.app' };
    const rows = [new Set(['matched']), new Set(['matched'])];
    const elements = [button, question, status, domains].map(
      (item, index) =>
        [
          [
            '[data-renewal-play]',
            '[data-renewal-question]',
            '[data-renewal-status]',
            '[data-renewal-domains]',
          ][index],
          item,
        ] as const,
    );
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
        querySelector: (selector: string) => new Map(elements).get(selector),
        querySelectorAll: () =>
          rows.map((classes) => ({
            classList: {
              add: classes.add.bind(classes),
              remove: classes.delete.bind(classes),
            },
          })),
      },
      window: {
        matchMedia: () => motion,
        setTimeout: (callback: () => void, delay: number) => {
          timers.set(delay, callback);
          return delay;
        },
        clearTimeout: (timer: number) => timers.delete(timer),
      },
    });
    expect(button.hidden).toBe(false);
    button.click();
    expect(button.textContent).toBe('Stop demo');
    expect(rows.every((row) => !row.has('matched'))).toBe(true);
    timers.get(1050)?.();
    expect(status.textContent).toBe('Checking portfolio…');
    for (const callback of timers.values()) callback();
    expect(status.textContent).toBe('2 domains need review');
    expect(rows.every((row) => row.has('matched'))).toBe(true);
    button.click();
    button.click();
    expect(timers.size).toBe(0);
    expect(button.textContent).toBe('Play renewal check');
    motion.matches = true;
    motion.change();
    expect(button.hidden).toBe(true);
    expect(status.textContent).toBe('2 domains need review');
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
