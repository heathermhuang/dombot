import { summitClip } from './summit-artwork';
import { Hono } from 'hono';
import { escapeHtml } from '../shared/html-escape';
import { Accounts } from './accounts';
import { readSessionCookie } from './account-session';
import { recipientEmailHash } from './verified-recipient';
import { registrarLogos } from './registrar-logos';
import { page } from './views';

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
  const offer = duringSummit(now)
    ? `<a class="button" href="/summit/redeem/${source}">Claim lifetime free access →</a>`
    : `<p class="summit-status" role="status">${now < opensAt ? 'Claims open December 5.' : 'The claim window has closed.'}</p>`;
  const html = page(
    'Domain Summit Asia',
    `<section class="summit-hero"><div>
    <p class="eyebrow">Domain Summit Asia · Bangkok 2026</p>
    <h1>Free lifetime access.</h1>
    <p class="lead">All your domains across registrars. One MCP server for your AI.</p>
    <p>Use this link December 5–31, 2026 (Bangkok time). Verify your email and claim once to keep Domains.Domains platform access free for the lifetime of your account. Your registrar charges separately for registrations, renewals and transfers.</p>
    ${offer}
    </div><img src="/summit/portfolio-clip.svg" alt="An MCP binder clip holds cards for domains, renewals and listings." width="1448" height="1086"></section>
    <section class="summit-demo"><h2>Ask your portfolio</h2><p>“Which domains expire in 30 days with auto-renew off?”</p><a href="/#mcp">Try the sample portfolio demo →</a><p class="note">${registrarLogos.length} supported registrar integrations · 1 MCP server</p></section>`,
    undefined,
    { href: '/login', label: 'Sign in' },
  );
  return html.replace(
    '</head>',
    `<style>
    body{background:#fff5df;color:#193628}.summit-hero{padding:clamp(36px,7vw,78px) 0;display:grid;grid-template-columns:1.1fr 1fr;gap:30px;align-items:center}.summit-hero h1{font-size:clamp(48px,6.8vw,86px);max-width:12ch;line-height:.98}.summit-hero img{width:100%;height:auto}.summit-hero .button{background:#20382b;font-weight:700}.summit-demo{border-top:1px solid #93a27e;padding:24px 0 40px}.summit-status{font-weight:700}.summit-demo a{text-decoration:underline}@media(max-width:680px){.summit-hero{grid-template-columns:1fr}.summit-hero img{max-width:330px;justify-self:center}}</style></head>`,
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
          '<section class="account"><h1>Your lifetime access is active.</h1><p>Your account has the Summit platform-fee waiver.</p><a class="button" href="/app">Open your portfolio →</a></section>',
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
