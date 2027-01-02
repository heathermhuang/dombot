import { expiryReview } from './expiry-review';
import { expiryReviewRequest } from '../shared/expiry-review';
import { observeActivity, retainWork } from './activity';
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
import { askPortfolio, chatOptions } from './mobile-ask';
import { available, deliveryPlatforms } from './mobile-delivery';
import { savePush, pushSchema, testPush } from './mobile-push';
import { drainSalesWorkspace } from './sales-notifications';
import { messageSchema } from '../shared/hosted-sales';
import { setupActions, setupPortfolio } from './mobile-setup';
import { pendingWorkspace } from './on-demand';
import { mobileWebLink, mobileWebPath } from './mobile-web-link';
import { manageMobile, mobileManageAction } from './mobile-manage';
import { mobileApprovalRoutes } from './mobile-approval';
import { hasSqliteTable } from '../shared/sqlite-schema';

const codePattern = /^[a-f0-9]{64}$/;
const challengePattern = /^[A-Za-z0-9_-]{43}$/;
const zone = notificationPreferencesSchema.shape.timeZone;
export const mobileNext = (path: unknown): path is string =>
  typeof path === 'string' &&
  (/^\/mobile\/v1\/authorize\?challenge=[A-Za-z0-9_-]{43}&state=[a-f0-9]{64}$/.test(
    path,
  ) ||
    /^\/mobile\/v1\/confirm\/[a-f0-9]{64}$/.test(path) ||
    (path.length < 1800 &&
      path.startsWith(mobileWebPath + '?') &&
      !/[\r\n\\#]/.test(path) &&
      mobileWebLink(new URLSearchParams(path.slice(mobileWebPath.length))) !==
        null));
const lead = z.string().uuid();
const cursor = z.string().min(1).max(2048).optional();
const body = z.discriminatedUnion('action', [
  z
    .object({
      action: z.literal('registryExpiries'),
      review: expiryReviewRequest,
    })
    .strict(),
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
  z.object({ action: z.literal('inquiries'), cursor }).strict(),
  z.object({ action: z.literal('thread'), lead, cursor }).strict(),
  z
    .object({
      action: z.literal('reply'),
      lead,
      message: messageSchema.extend({ direction: z.literal('reply') }),
    })
    .strict(),
  z
    .object({ action: z.literal('block'), lead, revision: z.string().uuid() })
    .strict(),
  z.object({ action: z.literal('logout') }).strict(),
  z
    .object({
      action: z.literal('ask'),
      chat: chatOptions.optional(),
      question: z.string().trim().min(1).max(360),
      grant: z.string().regex(codePattern),
    })
    .strict(),
  ...setupActions,
  mobileManageAction,
  pushSchema,
  z.object({ action: z.literal('testPush') }).strict(),
]);
const invalid = () =>
  Response.json(
    { error: 'Sign in again to open your portfolio.' },
    { status: 401 },
  );
const callback = 'domains.domains.mobile://complete';
export function mobileRoutes() {
  const app = new Hono<{ Bindings: HostedEnv }>();
  app.use('*', bodyLimit({ maxSize: 32768 }));
  app.use('*', async (c, next) => {
    if (
      c.env.MOBILE_ENABLED !== 'true' ||
      new URL(c.req.url).origin !== c.env.CANONICAL_ORIGIN
    )
      return c.notFound();
    c.header('Cache-Control', 'private, no-store');
    await next();
  });
  app.route('/', mobileApprovalRoutes());
  app.get('/open', async (c) => {
    const url = new URL(c.req.url);
    const target = mobileWebLink(url.searchParams);
    if (!target) return c.notFound();
    const user = await new Accounts(
      c.env.CONTROL_DB,
      c.env.AUTH_PEPPER,
    ).session(readSessionCookie(c.req.raw));
    if (!user)
      return c.redirect(
        '/login?next=' + encodeURIComponent(url.pathname + url.search),
        303,
      );
    if (user.workspace_id !== target.workspace)
      return c.text('Open this link with its portfolio owner account.', 403);
    return c.redirect(target.path, 303);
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
        `<form class="phone-approval" method="post" action="/mobile/v1/authorize"><h1>Connect this phone?</h1><p class="phone-owner">${escapeHtml(user.email)}</p><p>Use Domains to check your portfolio, add domains, connect registrars, refresh data and manage reminders. Manage domains, edit private Sales drafts, and review publication and registrar changes before applying them.</p><p>Read verified buyer inquiries, send replies and block spam. Ask needs separate read-only approval.</p><input type="hidden" name="management" value="1"><input type="hidden" name="setup" value="1"><input type="hidden" name="inbox" value="1"><input type="hidden" name="challenge" value="${challenge}"><input type="hidden" name="state" value="${state}"><input type="hidden" name="user" value="${escapeHtml(user.id)}"><button type="submit">Connect Domains</button><a class="phone-cancel" href="${callback}?cancel=1&amp;state=${state}">Cancel</a></form>`,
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
    const device = crypto.randomUUID();
    await c.env.CONTROL_DB.prepare(
      'INSERT INTO mobile_devices(id,session_hash,challenge,code_hash,expires,inbox_access,setup_access) VALUES(?,?,?,?,?,?,?)',
    )
      .bind(
        device,
        await tokenHash(session),
        challenge,
        await tokenHash(code),
        Date.now() + 120000,
        form.inbox === '1' ? 1 : 0,
        form.setup === '1' ? 1 : 0,
      )
      .run();
    if (
      form.management === '1' &&
      (await hasSqliteTable(c.env.CONTROL_DB, 'mobile_change_approvals'))
    )
      await c.env.CONTROL_DB.prepare(
        'UPDATE mobile_devices SET management_access=1 WHERE id=?',
      )
        .bind(device)
        .run();
    // Complete the system auth session with the fixed, registered callback.
    c.header('Referrer-Policy', 'no-referrer');
    return c.redirect(callback + '?code=' + code + '&state=' + state, 303);
  });
  app.get('/mcp-return', (c) => {
    const { code, state, error } = c.req.query();
    if (error === 'access_denied' && !code && codePattern.test(state))
      return c.redirect(callback + '?cancel=1&state=' + state, 302);
    if (error) return c.text('Connection cancelled. Return to Domains.', 400);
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
      `SELECT u.id,u.workspace_id,u.email,d.id device,d.preferences,d.inbox_access,d.setup_access,w.label,d.expires, d.push_token FROM mobile_devices d JOIN sessions s ON d.session_hash=s.token_hash JOIN users u ON u.id=s.user_id JOIN workspaces w ON w.id=u.workspace_id
      WHERE d.token_hash=? AND d.expires>? AND s.expires_at>? AND w.enabled=1 AND NOT EXISTS(SELECT 1 FROM closure_requests WHERE workspace_id=w.id)`,
    )
      .bind(await tokenHash(token), Date.now(), Date.now())
      .first<
        Pick<SessionUser, 'id' | 'workspace_id' | 'email'> & {
          setup_access: number;
          expires: number;
          push_token: string | null;
          label: string;
          inbox_access: number;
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
    const limit = {
      inquiries: 60,
      thread: 90,
      reply: 30,
      block: 12,
      ask: 20,
      sync: 4,
      registryExpiries: 20,
      portfolio: 90,
      decision: 60,
      push: 15,
      testPush: 3,
      setupCatalog: 30,
      lookupDomain: 20,
      addDomains: 20,
      connectRegistrar: 6,
      manage: 90,
    }[action.action];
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
    if (
      action.action === 'lookupDomain' ||
      action.action === 'setupCatalog' ||
      action.action === 'addDomains' ||
      action.action === 'connectRegistrar'
    ) {
      if (device.setup_access !== 1)
        return c.json(
          { error: 'Approve setup access for this phone first.' },
          403,
        );
      const task = setupPortfolio(c.env, device, action);
      if (action.action === 'addDomains' && !action.preview) {
        return retainWork(
          c,
          task.then(async (response) => {
            if (response.ok) {
              const result = (await response
                .clone()
                .json()
                .catch(() => null)) as { counts?: { new?: number } } | null;
              if ((result?.counts?.new ?? 0) > 0)
                await observeActivity(c, device.id, 'import');
            } else if (response.status >= 500)
              await observeActivity(c, device.id, 'import_error');
            return response;
          }),
        );
      }
      const response = await task;
      if (action.action === 'connectRegistrar' && response.ok)
        await observeActivity(c, device.id, 'registrar');
      return response;
    }
    if (action.action === 'ask')
      return askPortfolio(
        c.env,
        device,
        action,
        c.req.header('cf-connecting-ip'),
      );
    if (action.action === 'testPush') return testPush(c.env, id);
    if (action.action === 'push') return savePush(c.env, id, action);
    const managementAccess =
      (await hasSqliteTable(c.env.CONTROL_DB, 'mobile_change_approvals')) &&
      (
        await c.env.CONTROL_DB.prepare(
          'SELECT management_access AS access FROM mobile_devices WHERE id=?',
        )
          .bind(id)
          .first<{ access: number }>()
      )?.access === 1;
    const base = {
      workspace,
      managementAccess,
      inboxAccess: device.inbox_access === 1,
      setupAccess: device.setup_access === 1,
      pushReady: !!c.env.MOBILE_EXPO_ACCESS_TOKEN,
      sessionExpires: device.expires,
      pushEnrolled: available(c.env, device.push_token),
      pushPlatforms: deliveryPlatforms(c.env),
      preferences: device.preferences ? JSON.parse(device.preferences) : null,
    };
    if (await pendingWorkspace(c.env, workspace)) {
      if (action.action !== 'portfolio')
        return c.json({ error: 'Add your first domain.' }, 409);
      await observeActivity(c, device.id, 'open');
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
      if (action.action === 'registryExpiries') {
        if (!managementAccess || device.setup_access !== 1)
          return c.json(
            { error: 'Reconnect this phone to review registry dates.' },
            403,
          );
        return expiryReview(c.env, device, action.review, reader);
      }
      if (action.action === 'manage') {
        if (!managementAccess)
          return c.json(
            { error: 'Reconnect this phone to manage domains.' },
            403,
          );
        return c.json(await manageMobile(c.env, device, reader, action));
      }
      if (action.action === 'inquiries')
        return c.json(await reader.inquiries(action.cursor));
      if (
        action.action === 'thread' ||
        action.action === 'reply' ||
        action.action === 'block'
      ) {
        if (!device.inbox_access)
          return c.json(
            { error: 'Reconnect this phone to use buyer messages.' },
            403,
          );
        if (action.action === 'thread')
          return c.json(
            await reader.conversation(action.lead, device.email, action.cursor),
          );
        if (action.action === 'block')
          return c.json(await reader.block(action.lead, action.revision));
        const saved = await reader.reply(
          action.lead,
          device.email,
          action.message,
        );
        try {
          c.executionCtx.waitUntil(
            drainSalesWorkspace(c.env, workspace).catch(() =>
              console.warn('Mobile reply dispatch deferred'),
            ),
          );
        } catch {
          // A scheduled pass also picks up committed messages.
        }
        return c.json(saved);
      }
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
      // The device and workspace are authorized above. Only inventory is
      // required. Reconcile the optional reads against it before responding.
      const [{ portfolio, refreshRegistration }, reminders, inquiries] =
        await Promise.all([
          reader.holdings(),
          reader.reminders(action.zone).catch(() => null),
          reader.inquiries().catch(() => null),
        ]);
      await observeActivity(c, device.id, 'open');
      const held = new Set(portfolio.rows.map((row) => row.name));
      // Reminder/decision reads are a separate projection. When current
      // public evidence removed an imported holding, omit any old reminder
      // for it without hiding a connected account that still holds the name.
      const unregistered = new Set(
        portfolio.archive
          .filter(
            (row) =>
              row.imported && row.registered === false && !held.has(row.name),
          )
          .map((row) => row.name),
      );
      if (refreshRegistration) {
        try {
          c.executionCtx.waitUntil(
            refreshRegistration().catch(() => undefined),
          );
        } catch {
          // The runtime may not provide a background context.
        }
      }
      return c.json({
        ...base,
        ...portfolio,
        reminders:
          reminders?.items.filter((item) => !unregistered.has(item.domain)) ??
          [],
        inquiries: inquiries?.items ?? [],
        reviewIncomplete: !reminders || reminders.more,
        inboxIncomplete: !inquiries || inquiries.more,
        inboxCursor: inquiries?.cursor ?? null,
      });
    } catch (error) {
      if (
        action.action === 'manage' &&
        error instanceof MobileReadError &&
        [400, 403, 404, 409, 428, 429, 503].includes(error.status)
      )
        return Response.json(
          { error: error.message },
          {
            status: error.status,
            headers: { 'Cache-Control': 'private, no-store' },
          },
        );
      if (
        error instanceof MobileReadError &&
        ['inquiries', 'thread', 'reply', 'block'].includes(action.action) &&
        (error.status === 403 || error.status === 404)
      )
        return c.json(
          {
            error:
              error.status === 404
                ? 'This inquiry is no longer available.'
                : 'Replies are unavailable for this conversation.',
          },
          error.status,
        );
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
