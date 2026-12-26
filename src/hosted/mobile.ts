import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { Accounts, type SessionUser } from './accounts';
import { readSessionCookie } from './account-session';
import { opaqueToken, tokenHash } from './crypto';
import { verifyPkce } from '../shared/pkce';
import { escapeHtml } from '../shared/html-escape';
import { page } from './views';
import { notificationPreferencesSchema } from '../shared/notification-policy';
import { MobileReadError, portfolioReader } from './mobile-portfolio';
import { askPortfolio } from './mobile-ask';
import { savePush, pushSchema } from './mobile-push';
import { pendingWorkspace } from './on-demand';

const codePattern = /^[a-f0-9]{64}$/;
const challengePattern = /^[A-Za-z0-9_-]{43}$/;
const zone = notificationPreferencesSchema.shape.timeZone;
export const mobileNext = (path: unknown): path is string =>
  typeof path === 'string' &&
  /^\/mobile\/v1\/authorize\?challenge=[A-Za-z0-9_-]{43}&state=[a-f0-9]{64}$/.test(
    path,
  );
const body = z.discriminatedUnion('action', [
  z.object({ action: z.literal('portfolio'), zone }).strict(),
  z
    .object({
      action: z.literal('decision'),
      key: z.string().max(600),
      revision: z.string().uuid().nullable(),
      value: z.enum(['expire', 'handled']).nullable(),
      timeZone: zone,
    })
    .strict(),
  z
    .object({
      action: z.literal('sync'),
      registrar: z.string().min(1).max(64),
      accountId: z.string().min(1).max(160),
    })
    .strict(),
  z.object({ action: z.literal('logout') }).strict(),
  z
    .object({
      action: z.literal('ask'),
      question: z.string().trim().min(1).max(360),
      grant: z.string().regex(codePattern),
    })
    .strict(),
  pushSchema,
]);
const invalid = () =>
  Response.json(
    { error: 'Sign in again to open your portfolio.' },
    { status: 401 },
  );
const callback = 'domains.domains.mobile://complete';
export function mobileRoutes() {
  const app = new Hono<{ Bindings: HostedEnv }>();
  app.use('*', bodyLimit({ maxSize: 8192 }));
  app.use('*', async (c, next) => {
    if (
      c.env.MOBILE_ENABLED !== 'true' ||
      new URL(c.req.url).origin !== c.env.CANONICAL_ORIGIN
    )
      return c.notFound();
    c.header('Cache-Control', 'private, no-store');
    await next();
  });
  app.get('/authorize', async (c) => {
    const { challenge, state } = c.req.query();
    if (!challengePattern.test(challenge) || !codePattern.test(state))
      return c.text('Invalid request', 400);
    const user = await new Accounts(
      c.env.CONTROL_DB,
      c.env.AUTH_PEPPER,
    ).session(readSessionCookie(c.req.raw));
    if (!user)
      return c.redirect(
        '/login?next=' +
          encodeURIComponent(
            '/mobile/v1/authorize?challenge=' + challenge + '&state=' + state,
          ),
        303,
      );
    return c.html(
      page(
        'Connect Domains',
        `<form method="post" action="/mobile/v1/authorize"><h1>Connect this phone?</h1><p>Domains can show your portfolio, refresh registrar data and manage reminders for ${escapeHtml(user.email)}. Ask requires separate read-only approval.</p><input type="hidden" name="challenge" value="${challenge}"><input type="hidden" name="state" value="${state}"><input type="hidden" name="user" value="${escapeHtml(user.id)}"><button>Connect Domains</button><a href="/app">Cancel</a></form>`,
      ),
    );
  });
  app.post('/authorize', async (c) => {
    if (c.req.header('Origin') !== c.env.CANONICAL_ORIGIN)
      return c.text('Invalid origin', 403);
    const accounts = new Accounts(c.env.CONTROL_DB, c.env.AUTH_PEPPER);
    const session = readSessionCookie(c.req.raw);
    const user = await accounts.session(session);
    const form = await c.req.parseBody();
    if (!session || !user || user.id !== form.user) return invalid();
    const { challenge, state } = form;
    if (
      typeof challenge !== 'string' ||
      typeof state !== 'string' ||
      !challengePattern.test(challenge) ||
      !codePattern.test(state)
    )
      return c.text('Invalid request', 400);
    if (!(await accounts.rateLimit('mobile-authorize:' + user.id, 12)))
      return c.text('Please try later.', 429);
    const code = opaqueToken();
    await c.env.CONTROL_DB.prepare(
      'INSERT INTO mobile_devices(id,session_hash,challenge,code_hash,expires) VALUES(?,?,?,?,?)',
    )
      .bind(
        crypto.randomUUID(),
        await tokenHash(session),
        challenge,
        await tokenHash(code),
        Date.now() + 120000,
      )
      .run();
    return c.html(
      page(
        'Open Domains',
        `<section class="account"><h1>Phone approved</h1><a href="${callback}?code=${code}&amp;state=${state}">Return to Domains</a></section>`,
      ),
    );
  });
  app.get('/mcp-return', (c) => {
    const { code, state } = c.req.query();
    if (!codePattern.test(state) || !codePattern.test(code))
      return c.text('Connection cancelled. Return to Domains.', 400);
    return c.redirect(callback + '?code=' + code + '&state=' + state, 302);
  });
  app.post('/exchange', async (c) => {
    const input = z
      .object({
        code: z.string().regex(codePattern),
        verifier: z.string().regex(codePattern),
      })
      .strict()
      .safeParse(await c.req.json().catch(() => null));
    if (!input.success) return invalid();
    const hash = await tokenHash(input.data.code);
    const proof = await c.env.CONTROL_DB.prepare(
      'SELECT challenge FROM mobile_devices WHERE code_hash=? AND expires>?',
    )
      .bind(hash, Date.now())
      .first<{ challenge: string }>();
    if (!proof || !(await verifyPkce(input.data.verifier, proof.challenge)))
      return invalid();
    const token = opaqueToken();
    const issued = await c.env.CONTROL_DB.prepare(
      'UPDATE mobile_devices SET code_hash=NULL,challenge=NULL,token_hash=?,expires=(SELECT expires_at FROM sessions WHERE token_hash=session_hash) WHERE code_hash=? AND expires>? AND EXISTS(SELECT 1 FROM sessions WHERE token_hash=session_hash AND expires_at>?) RETURNING id',
    )
      .bind(await tokenHash(token), hash, Date.now(), Date.now())
      .first();
    return issued ? c.json({ token }) : invalid();
  });
  app.post('/request', async (c) => {
    const token = /^Bearer ([a-f0-9]{64})$/.exec(
      c.req.header('Authorization') ?? '',
    )?.[1];
    if (!token) return invalid();
    const device = await c.env.CONTROL_DB.prepare(
      `SELECT u.id,u.workspace_id,d.id device,d.preferences FROM mobile_devices d JOIN sessions s ON d.session_hash=s.token_hash JOIN users u ON u.id=s.user_id JOIN workspaces w ON w.id=u.workspace_id
      WHERE d.token_hash=? AND d.expires>? AND s.expires_at>? AND w.enabled=1 AND NOT EXISTS(SELECT 1 FROM closure_requests WHERE workspace_id=w.id)`,
    )
      .bind(await tokenHash(token), Date.now(), Date.now())
      .first<
        Pick<SessionUser, 'id' | 'workspace_id'> & {
          device: string;
          preferences: string | null;
        }
      >();
    if (!device) return invalid();
    const input = body.safeParse(await c.req.json().catch(() => null));
    if (!input.success)
      return c.json({ error: 'Check the request and try again.' }, 400);
    const { device: id, workspace_id: workspace } = device;
    const action = input.data;
    if (action.action === 'logout') {
      await c.env.CONTROL_DB.prepare('DELETE FROM mobile_devices WHERE id=?')
        .bind(id)
        .run();
      return c.json({ ok: true });
    }
    const accounts = new Accounts(c.env.CONTROL_DB, c.env.AUTH_PEPPER);
    const limit = { ask: 20, sync: 4, portfolio: 90, decision: 60, push: 15 }[
      action.action
    ];
    if (
      !(await accounts.rateLimit(
        'mobile:' + action.action + ':' + workspace,
        limit,
      ))
    )
      return c.json(
        { error: 'Too many requests. Please try again later.' },
        429,
      );
    if (action.action === 'ask')
      return askPortfolio(
        c.env,
        device,
        action,
        c.req.header('cf-connecting-ip'),
      );
    if (action.action === 'push') return savePush(c.env, id, action);
    const base = {
      workspace,
      preferences: device.preferences ? JSON.parse(device.preferences) : null,
    };
    if (await pendingWorkspace(c.env, workspace)) {
      if (action.action !== 'portfolio')
        return c.json({ error: 'Add your first domain.' }, 409);
      return c.json({
        ...base,
        rows: [],
        accounts: [],
        reminders: [],
        inquiries: [],
        pending: true,
      });
    }
    try {
      const reader = await portfolioReader(c.env, device);
      if (!reader) throw new MobileReadError(503);
      if (action.action === 'decision') {
        return c.json(
          await reader.decide({
            key: action.key,
            revision: action.revision,
            value: action.value,
            timeZone: action.timeZone,
          }),
        );
      }
      if (action.action === 'sync') {
        if (!(await accounts.rateLimit('provider:' + workspace, 20)))
          return c.json(
            { error: 'Provider refresh limit reached. Try later.' },
            429,
          );
        await reader.recheck(action.registrar, action.accountId);
        return c.json({ ok: true });
      }
      const portfolio = await reader.holdings();
      const reminders = await reader.reminders(action.zone).catch(() => null);
      const inquiries = await reader.inquiries().catch(() => null);
      return c.json({
        ...base,
        ...portfolio,
        reminders: reminders?.items ?? [],
        inquiries: inquiries?.items ?? [],
        reviewIncomplete: !reminders || reminders.more,
        inboxIncomplete: !inquiries || inquiries.more,
      });
    } catch (error) {
      if (error instanceof MobileReadError && error.status === 409)
        return c.json(
          { error: 'The record changed. Refresh and review it again.' },
          409,
        );
      return c.json(
        { error: 'Portfolio unavailable. Try again shortly.' },
        503,
      );
    }
  });
  return app;
}
