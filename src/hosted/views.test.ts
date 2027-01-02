import { describe, expect, it } from 'vitest';
import { legalPage, legalVersion } from './legal';
import {
  passkeyPanel,
  authRetry,
  emailCode,
  emailConfirm,
  authUnavailable,
} from './auth-views';
import {
  accountForm,
  accountSecurity,
  recoveryForm,
  home,
  page,
} from './views';

describe('managed account help and identity', () => {
  it('marks the active account destination and keeps owner navigation out of sign-in', () => {
    const signedIn = accountSecurity({
      email: 'owner@example.test',
      label: 'Portfolio',
    });
    expect(signedIn).toContain('aria-label="Portfolio navigation"');
    expect(signedIn).toContain('href="/account" aria-current="location"');
    expect(accountForm('login')).not.toContain(
      'aria-label="Portfolio navigation"',
    );
  });
  it('provides an actionable recovery contact at login and signup', () => {
    for (const kind of ['login', 'join'] as const)
      expect(accountForm(kind)).toContain('href="/recover"');
    for (const kind of ['login', 'join'] as const)
      expect(accountForm(kind)).toContain(
        'mailto:domains@domains.domains?subject=Account%20recovery',
      );
  });
  it('escapes the signed-in identity and workspace label in the account page', () => {
    const html = accountSecurity({
      email: 'owner@example.test',
      label: '<script>bad()</script>',
    });
    expect(html).toContain('owner@example.test');
    expect(html).toContain('&lt;script&gt;bad()&lt;/script&gt;');
    expect(html).not.toContain('<script>bad()');
  });
  it('escapes retained form context and never fills a password after an error', () => {
    const html = accountForm('login', 'Try again', '', '/app', {
      email: '"><script>bad()</script>',
      notice: '<script>notice()</script>',
    });
    expect(html).toContain(
      'value="&quot;&gt;&lt;script&gt;bad()&lt;/script&gt;"',
    );
    expect(html).not.toContain('<script>');
    const passwordInput = html.match(/<input[^>]*type="password"[^>]*>/)?.[0];
    expect(passwordInput).toContain('autocomplete="current-password"');
    expect(passwordInput).not.toContain('value=');
  });
  it('keeps a valid recovery code on validation errors without accepting malformed markup', () => {
    const html = recoveryForm('a'.repeat(64), '<script>bad()</script>');
    expect(html).toContain('role="alert"');
    expect(html).toContain('name="code" value="' + 'a'.repeat(64) + '"');
    expect(html).not.toContain('<script>');
    expect(recoveryForm('"><script>bad()</script>')).not.toContain(
      'name="code"',
    );
  });
});

describe('public website brand and product clarity', () => {
  it('credits upstream DomBot separately from the hosted SaaS source in one shared footer', () => {
    const env = {
      LEGAL_OPERATOR_NAME: 'Magic Crystal Limited',
      LEGAL_JURISDICTION: 'Hong Kong',
    } as HostedEnv;
    for (const html of [
      home(true, true),
      accountForm('login'),
      legalPage('terms', env),
    ]) {
      expect(html.match(/<footer\b/g)).toHaveLength(1);
      expect(html).toContain(
        '<p class="software-credit">domains.domains is a hosted, multi-tenant version of <a href="https://github.com/aoxborrow/dombot">aoxborrow/dombot</a>.</p>',
      );
      expect(html).toContain('href="https://github.com/aoxborrow/dombot"');
      expect(html).toContain('href="/source"');
    }
    expect(legalPage('terms', env)).toContain(
      'The original DomBot project was created by Aaron Oxborrow.',
    );
    expect(legalPage('terms', env)).toContain('Our SaaS layer adds');
    expect(legalPage('terms', env)).toContain(
      'do not reduce rights granted by the software licenses',
    );
  });
  it('publishes the confirmed operator and jurisdiction with the dated policies', () => {
    const env = {
      LEGAL_OPERATOR_NAME: 'Magic Crystal Limited',
      LEGAL_JURISDICTION: 'Hong Kong',
    } as HostedEnv;
    for (const kind of ['terms', 'privacy'] as const) {
      const html = legalPage(kind, env);
      expect(html).toContain('Magic Crystal Limited');
      expect(html).toContain('Hong Kong');
      expect(html).toContain(legalVersion);
      expect(html).not.toContain('publication pending');
      expect(html).toContain('aria-label="Policy sections"');
      for (const link of html.matchAll(/href="#([a-z-]+)"/g))
        expect(html).toContain('id="' + link[1] + '"');
      expect(html).not.toContain('href="/app">Your portfolio');
      expect(html).not.toContain('[Operator');
    }
    expect(legalPage('privacy', env)).toContain(
      'Office of the Privacy Commissioner',
    );
  });
  it('uses the full wordmark and excludes the owner-rejected d.d mark on every page', () => {
    for (const html of [
      home(true),
      accountForm('login'),
      accountForm('join'),
      accountSecurity({ email: 'owner@example.test', label: 'Portfolio' }),
      recoveryForm(''),
      page('Status', '<p>Status</p>'),
    ]) {
      const brand = html.match(/<a class="brand"[^>]*>(.*?)<\/a>/s)?.[1];
      expect(html).toContain('aria-label="domains.domains"');
      expect(brand?.match(/domains/g)).toHaveLength(2);
      expect(brand).not.toContain('<svg');
      expect(html).not.toContain('viewBox="0 0 320 200"');
      expect(html).not.toContain('M140 10H104');
    }
  });
  it('uses account and portfolio wording and only advertises public creation when enabled', () => {
    for (const html of [
      home(true),
      home(true, true),
      accountForm('login'),
      accountForm('join'),
      accountSecurity({ email: 'owner@example.test', label: 'Portfolio' }),
      recoveryForm(''),
    ]) {
      const textFragments = html.split(
        /<style\b[^>]*>[\s\S]*?<\/style>|<script\b[^>]*>[\s\S]*?<\/script>|<[^>]+>/i,
      );
      for (const fragment of textFragments)
        expect(fragment).not.toMatch(/workspace/i);
      expect(html).not.toContain('Magic Crystal Limited');
    }
    expect(home(true, true)).toContain('Create free account');
    expect(home(true, true)).toContain('No invitation needed.');
    expect(home(true, true)).not.toContain('by invitation');
    expect(home(true)).not.toContain('Create free account');
  });
  it('labels synthetic portfolio examples and preserves access without featuring a single seller', () => {
    const html = home(true);
    expect(html).toContain('aria-label="Domain inventory"');
    expect(html).toContain('https://domains.domains/mcp');
    expect(html).toContain('See supported registrars');
    expect(html).toContain('Sample portfolio');
    expect(html).toContain('fern.example');
    expect(html).toContain('href="https://demo.dombot.ai/"');
    expect(html).toContain('Domain inventory');
    expect(html).toContain('Portfolio assistant');
    const main = html.match(/<main[^>]*>([\s\S]*?)<\/main>/)?.[1] ?? '';
    expect(main).not.toMatch(/>[^<]*(?:dombot|upstream|original demo)/i);
    expect(html).toContain('href="/signup"');
    expect(html).toContain('href="/login"');
    expect(html).not.toContain('href="/domains"');
    expect(home(true, true, true)).toContain('href="/catalog"');
    expect(html).toContain('By invitation, as accounts become available.');
    expect(home(false)).not.toContain('href="/domains"');
  });
});

describe('account UI recovery and credential identification', () => {
  it('keeps each passkey reference stable when another key is removed and escapes its label', () => {
    const first = {
      id: 'credential-a',
      reference: 'stable-a',
      created_at: 1792800000000,
      authenticator: 'Built-in or synced authenticator',
      last_used_at: 1792803600000,
    };
    const second = {
      id: 'credential-b',
      reference: 'stable-b',
      created_at: 1792800000000,
    };
    expect(passkeyPanel([first, second])).toContain('Remove Passkey stable-b');
    expect(passkeyPanel([second])).toContain('Remove Passkey stable-b');
    expect(passkeyPanel([first])).toContain('Last used');
    expect(passkeyPanel([second])).toContain('Not used yet');
    expect(
      passkeyPanel([{ ...first, reference: '<script>bad()</script>' }]),
    ).not.toContain('<script>bad()');
  });
  it('preserves legal fields, generic recovery and readable retry time without requiring script', () => {
    expect(emailConfirm('sample', 'proof', 'new@example.test', true)).toContain(
      'name="accept" value="yes" required',
    );
    expect(emailCode('sample')).not.toContain('name="legalVersion"');
    expect(emailCode('sample')).not.toContain('name="accept"');
    expect(authUnavailable()).toContain('href="/auth/email/retry"');
    const retry = emailCode('sample', '', '/account');
    expect(retry).toContain('href="/auth/email/retry?next=%2Faccount"');
    expect(retry).toContain('name="next" value="/account"');
    const html = authRetry('<script>bad()</script>', 65);
    expect(html).toContain('2 minutes');
    expect(html).toContain('data-local-time datetime=');
    expect(html).not.toContain('<script>bad()');
  });
  it('shows escaped user names alongside stable references and names the removal target', () => {
    const html = passkeyPanel([
      {
        id: 'sample-id',
        name: 'Laptop <backup>',
        reference: 'stable-a',
        created_at: 1792800000000,
      },
    ]);
    expect(html).toContain('<h3>Laptop &lt;backup&gt;</h3>');
    expect(html).toContain('Reference stable-a');
    expect(html).toContain(
      'data-passkey-name="Laptop &lt;backup&gt; (reference stable-a)"',
    );
    expect(html).toContain('data-rename-passkey="sample-id"');
    expect(html).toContain('name="name" value="Laptop &lt;backup&gt;"');
    expect(html).not.toContain('<backup>');
  });
});
