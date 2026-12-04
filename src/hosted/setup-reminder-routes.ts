import {
  agentReadySetupPath,
  agentReadySitemapPath,
  parseAgentReadySetup,
} from '../agent-readiness/setup-link';
import { downloadSitemap } from '../agent-readiness/sitemap';
import { agentReadySetupPage } from './agent-ready-setup';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { Accounts } from './accounts';
import { readSessionCookie } from './account-session';
import { addOneDomainStart, importStart } from './import-start-views';
import { recipientEmailHash, recipientStatus } from './verified-recipient';
import { page } from './views';
import {
  addOneDomainPath,
  enrollSetupReminder,
  importCsvPath,
  setupReminderPath,
  setupReminderSchemaReady,
  signupReminderAvailable,
} from './setup-reminder-store';

const session = (env: HostedEnv, request: Request) =>
  new Accounts(env.CONTROL_DB, env.AUTH_PEPPER).session(
    readSessionCookie(request),
  );

export function setupReminderRoutes() {
  const app = new Hono<{ Bindings: HostedEnv }>();
  app.get(agentReadySetupPath, async (c) => {
    const url = new URL(c.req.url);
    const setup = parseAgentReadySetup(url.pathname + url.search);
    if (!setup)
      return c.text('Enter a public domain to start readiness setup.', 400);
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex, nofollow');
    const user = await session(c.env, c.req.raw);
    if (!user)
      return c.redirect('/login?next=' + encodeURIComponent(setup.next), 303);
    return c.html(
      setup.task === 'add'
        ? addOneDomainStart(user.workspace_id, setup.domain)
        : agentReadySetupPage(user.workspace_id, setup.domain, setup.task),
    );
  });

  app.post(agentReadySitemapPath, async (c) => {
    if (!(await session(c.env, c.req.raw)))
      return c.text('Sign in to build a sitemap.', 401);
    return downloadSitemap(c.req.raw, {
      'Cache-Control': 'no-store',
      'X-Content-Type-Options': 'nosniff',
    });
  });

  for (const path of [addOneDomainPath, importCsvPath]) {
    app.get(path, async (c) => {
      const user = await session(c.env, c.req.raw);
      if (!user)
        return c.redirect('/login?next=' + encodeURIComponent(path), 303);
      return c.html(
        path === addOneDomainPath
          ? addOneDomainStart(user.workspace_id)
          : importStart(user.workspace_id),
      );
    });
  }

  app.get(setupReminderPath, async (c) => {
    const user = await session(c.env, c.req.raw);
    if (!user)
      return c.redirect(
        '/login?next=' + encodeURIComponent(setupReminderPath),
        303,
      );
    if (!(await setupReminderSchemaReady(c.env))) return c.notFound();
    const item = await c.env.CONTROL_DB.prepare(
      'SELECT state FROM empty_portfolio_reminders WHERE user_id=?',
    )
      .bind(user.id)
      .first<{ state: string }>();
    const pending = item?.state === 'pending' || item?.state === 'checking';
    const available = !item || item.state === 'opted-out';
    const choice = pending
      ? '<button name="action" value="stop">Turn off reminder</button>'
      : available
        ? '<button name="action" value="enroll">Email me in 48 hours</button>'
        : '';
    const status = pending
      ? 'Your one-time reminder is on.'
      : available
        ? 'Your setup reminder is off.'
        : 'The one-time reminder has finished.';
    return c.html(
      page(
        'Portfolio setup reminder',
        `<form action="${setupReminderPath}" method="post"><h1>Portfolio setup reminder.</h1><p>${status}</p>
    <p>We send one email after 48 hours if your portfolio is still empty.</p>${choice}
    <p><a href="/account">Back to account settings</a></p></form>`,
      ),
    );
  });

  app.post(setupReminderPath, bodyLimit({ maxSize: 2048 }), async (c) => {
    if (c.req.header('Origin') !== new URL(c.req.url).origin)
      return c.text('Bad origin', 403);
    const user = await session(c.env, c.req.raw);
    if (!user)
      return c.redirect(
        '/login?next=' + encodeURIComponent(setupReminderPath),
        303,
      );
    if (!(await setupReminderSchemaReady(c.env))) return c.notFound();
    const { action } = await c.req.parseBody();
    if (action === 'stop') {
      await c.env.CONTROL_DB.prepare(
        "UPDATE empty_portfolio_reminders SET state='opted-out',lease=NULL,lease_until=NULL WHERE user_id=? AND state IN ('pending','checking')",
      )
        .bind(user.id)
        .run();
    } else if (action === 'enroll') {
      if (!(await signupReminderAvailable(c.env)))
        return c.text('Setup reminders are temporarily unavailable.', 503);
      if (
        !(await recipientStatus(c.env, user.workspace_id, user.email)).verified
      )
        return c.html(
          page(
            'Verify your email',
            '<h1>Verify your email first.</h1><p>Sign in with an email link before requesting a setup reminder.</p><p><a href="/login?next=%2Faccount%2Fsetup-reminder">Sign in with email</a></p>',
          ),
          409,
        );
      await enrollSetupReminder(
        c.env.CONTROL_DB,
        user.id,
        recipientEmailHash(c.env, user.email),
        Date.now(),
      ).run();
    } else return c.text('Choose a reminder preference.', 400);
    return c.redirect(setupReminderPath, 303);
  });

  return app;
}
