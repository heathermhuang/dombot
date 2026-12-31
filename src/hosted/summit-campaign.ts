import { wakeOps } from './ops-telegram';
import { summitClip } from './summit-artwork';
import { Hono } from 'hono';
import { escapeHtml } from '../shared/html-escape';
import { Accounts } from './accounts';
import { readSessionCookie } from './account-session';
import { recipientEmailHash } from './verified-recipient';
import { bangkokReport, listingCheck } from './landing';
import { page } from './views';
import { portfolioSetupPath } from './setup-reminder-store';

type Source = 'banner' | 'flyer' | 'direct';
const sourceOf = (input?: string): Source =>
  input === 'banner' || input === 'flyer' ? input : 'direct';

const optedOut = (request: Request) =>
  request.headers.get('DNT') === '1' || request.headers.get('Sec-GPC') === '1';

const session = (env: HostedEnv, request: Request) =>
  new Accounts(env.CONTROL_DB, env.AUTH_PEPPER).session(
    readSessionCookie(request),
  );

export const summitReturn = (
  path: unknown,
): path is `/summit/redeem/${Source}` =>
  typeof path === 'string' &&
  /^\/summit\/redeem\/(banner|flyer|direct)$/.test(path);

const opensAt = Date.parse('2026-12-05T00:00:00+07:00');
const closesAt = Date.parse('2027-01-01T00:00:00+07:00');
const duringSummit = (now: number) => now >= opensAt && now < closesAt;
export function summitLanding(source: Source, now: number) {
  const open = duringSummit(now);
  const closed = now >= closesAt;
  const checkLabel = 'Check my listing →';
  const claim = open
    ? `<a class="btn offer-btn" href="/summit/redeem/${source}">Claim lifetime access →</a>`
    : '';
  const terms = closed
    ? 'The claim window has closed. Previously claimed platform access continues for the lifetime of your account.'
    : 'Claim December 5–31, 2026, Bangkok time. Verify your account email to keep platform access free for the lifetime of that account. Registrar fees remain separate.';
  return page(
    'Domain Summit Asia',
    `<section class="summit-hero" id="offer"><div class="container summit-layout"><div class="summit-copy">
      <p class="summit-event">Domain Summit Asia · Bangkok 2026</p>
      <h1>${closed ? 'Check the domain you brought to <em>Bangkok.</em>' : 'Claim lifetime <em>platform access.</em>'}</h1>
      <p class="summit-lead">Bring a domain you recently repriced. Check which price and contact link a buyer can find today.</p>
      ${now < opensAt ? '<p class="summit-status">Claims open December 5.</p>' : ''}
      <div class="summit-action">${claim}<a${open ? '' : ' class="btn offer-btn"'} href="${listingCheck}">${checkLabel}</a></div>
      <p class="summit-terms">${terms}</p>
    </div><aside class="summit-print summit-report"><h2>bangkok.vc</h2><p>See the seller page, the advertised price and how a buyer can contact the seller.</p><a href="${bangkokReport}">Open the bangkok.vc listing report →</a></aside></div></section>
    <section class="container summit-more"><a href="/">Explore Domains.Domains →</a>${closed ? '<a href="/app">Open your portfolio →</a>' : '<a href="/#readiness">Connect your AI to your portfolio →</a>'}</section>`,
    undefined,
    undefined,
    { summit: true },
  );
}

export function summitRoutes() {
  const app = new Hono<{ Bindings: HostedEnv }>();
  app.get('/summit/portfolio-clip.svg', (c) =>
    c.body(summitClip, 200, {
      'Content-Type': 'image/svg+xml',
      'Cache-Control': 'public, max-age=3600',
    }),
  );
  app.get('/summit', async (c) => {
    const source = sourceOf(c.req.query('via'));
    const now = Date.now();
    if (c.req.method === 'GET' && !optedOut(c.req.raw)) {
      const day = new Date(now + 7 * 3600_000).toISOString().slice(0, 10);
      await c.env.CONTROL_DB.prepare(
        'INSERT INTO summit_daily_activity(day,source,visits) VALUES(?,?,1) ON CONFLICT(day,source) DO UPDATE SET visits=visits+1',
      )
        .bind(day, source)
        .run()
        .catch(() => console.warn('Summit page view unavailable'));
    }
    return c.html(summitLanding(source, now));
  });
  app.get('/summit/redeem/:source', async (c) => {
    if (!summitReturn(c.req.path)) return c.notFound();
    const user = await session(c.env, c.req.raw);
    if (!user)
      return duringSummit(Date.now())
        ? c.redirect('/login?next=' + encodeURIComponent(c.req.path), 303)
        : c.redirect('/summit', 303);
    const held = await c.env.CONTROL_DB.prepare(
      'SELECT 1 FROM summit_lifetime_access WHERE user_id=?',
    )
      .bind(user.id)
      .first();
    if (held)
      return c.html(
        page(
          'Summit lifetime access',
          '<section class="account"><h1>Your lifetime access is active.</h1><p>Your account has the Summit platform-fee waiver.</p><a class="button" href="' +
            portfolioSetupPath +
            '">Set up your portfolio →</a><p><a href="/app">Open your portfolio →</a></p><p><a href="' +
            listingCheck +
            '">Check my public listing</a></p></section>',
        ),
      );
    const now = Date.now();
    if (!duringSummit(now)) return c.redirect('/summit', 303);
    return c.html(
      page(
        'Claim Summit access',
        `<form method="post"><h1>Claim lifetime free access</h1><p>Apply the Summit platform-fee waiver to ${escapeHtml(user.email)}. Registrar charges remain separate.</p><button>Apply offer to my account</button></form>`,
      ),
    );
  });
  app.post('/summit/redeem/:source', async (c) => {
    if (!summitReturn(c.req.path)) return c.notFound();
    if (c.req.header('origin') !== new URL(c.req.url).origin)
      return c.text('Bad origin', 403);
    const user = await session(c.env, c.req.raw);
    if (!user)
      return duringSummit(Date.now())
        ? c.redirect('/login?next=' + encodeURIComponent(c.req.path), 303)
        : c.redirect('/summit', 303);
    const now = Date.now();
    // Admission and insertion share one database statement across retries and races.
    await c.env.CONTROL_DB.prepare(
      `INSERT INTO summit_lifetime_access(user_id,claimed_at,source)
      SELECT u.id,?,? FROM users u JOIN workspaces w ON w.id=u.workspace_id
      LEFT JOIN sales_verified_recipients r ON r.workspace_id=w.id AND r.email_hash=?
      WHERE (r.workspace_id IS NOT NULL OR ?='email') AND u.id=? AND w.enabled=1 AND NOT EXISTS(SELECT 1 FROM closure_requests WHERE workspace_id=w.id)
      AND ? >= ? AND ? < ? ON CONFLICT(user_id) DO NOTHING`,
    )
      .bind(
        now,
        optedOut(c.req.raw) ? 'private' : sourceOf(c.req.param('source')),
        recipientEmailHash(c.env, user.email),
        user.auth_method ?? '',
        user.id,
        now,
        opensAt,
        now,
        closesAt,
      )
      .run();
    if (c.env.OPS_TELEGRAM_QUEUE) wakeOps(c.env, c.executionCtx);
    const held = await c.env.CONTROL_DB.prepare(
      'SELECT 1 FROM summit_lifetime_access WHERE user_id=?',
    )
      .bind(user.id)
      .first();
    if (!held)
      return c.html(
        page(
          'Offer unavailable',
          '<section class="account"><h1>This claim could not be applied.</h1><p>The offer must be open and the account email verified.</p><a href="/summit">Return to the Summit offer</a></section>',
        ),
        409,
      );
    return c.redirect(c.req.path, 303);
  });
  return app;
}
