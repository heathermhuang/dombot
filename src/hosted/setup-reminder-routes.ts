import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { Accounts } from './accounts';
import { readSessionCookie } from './account-session';
import { addOneDomainStart, importStart } from './import-start-views';
import { recipientEmailHash, recipientStatus } from './verified-recipient';
import { page } from './views';
import { setupInventoryState } from './setup-reminders';
import { pendingWorkspace } from './on-demand';
import {
  addOneDomainPath,
  enrollSetupReminder,
  guidedImportPath,
  importCsvPath,
  portfolioSetupPath,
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
  app.get(portfolioSetupPath, async (c) => {
    const user = await session(c.env, c.req.raw);
    if (!user)
      return c.redirect(
        '/login?next=' + encodeURIComponent(portfolioSetupPath),
        303,
      );
    const base = '/w/' + user.workspace_id + '/';
    const inventory = await setupInventoryState(c.env, user.workspace_id);
    const hasDomains = inventory === 'has-domains';
    const pending =
      inventory === 'unallocated' ||
      (inventory === 'unknown' &&
        (await pendingWorkspace(c.env, user.workspace_id)));
    return c.html(
      page(
        'Set up your portfolio',
        `<style>.setup-journey{padding-inline-start:22px}.setup-journey li{padding-bottom:10px}.setup-journey h2{margin-bottom:6px}.setup-journey p{margin:0 0 12px}.setup-journey blockquote{margin:12px 0;padding:12px 14px;background:var(--paper);border:1px solid var(--line);border-radius:8px}</style>
        <section class="account"><h1>Set up your portfolio.</h1><p>Add your domains, check the renewal dates, then let your AI read them if you want.</p>
        <ol class="setup-journey">
        <li><h2>Add your domains</h2>${hasDomains ? '<p>Your portfolio has domains. You can add more at any time.</p>' : '<p>Import a CSV with expiration dates, or let a supported registrar bring them in.</p>'}
        <p><a${hasDomains ? '' : ' class="button"'} href="${guidedImportPath}">Import domains</a> · <a href="${pending ? base + '?continue=setup' : base + '#/settings?tab=registrars'}">Connect a registrar</a></p></li>
        <li><h2>Check your renewal dates</h2><p>Open Renewals to see upcoming expirations. Add missing dates or confirm them with your registrar.</p>
        <p>${pending ? 'Renewals is available after you save your first domains.' : `<a${hasDomains ? ' class="button"' : ''} href="${base}#/renewals">Open Renewals</a>`}</p></li>
        <li><h2>Ask your AI about renewals</h2><p>Turn on MCP in Settings and copy the server URL into your assistant. Approve portfolio access when prompted.</p>
        <blockquote>Which of my domains expire in the next 30 days? Put the soonest first and flag any missing renewal dates.</blockquote>
        ${pending ? '<p>You can enable MCP after you add domains.</p>' : '<p><a href="/account/mcp">Open MCP settings</a></p>'}</li>
        </ol><p><a href="/app">Go to your portfolio</a></p></section>`,
      ),
    );
  });
  for (const path of [addOneDomainPath, importCsvPath]) {
    app.get(path, async (c) => {
      const user = await session(c.env, c.req.raw);
      const guided =
        path === importCsvPath && c.req.query('continue') === 'setup';
      if (!user)
        return c.redirect(
          '/login?next=' + encodeURIComponent(guided ? guidedImportPath : path),
          303,
        );
      return c.html(
        path === addOneDomainPath
          ? addOneDomainStart(user.workspace_id)
          : importStart(user.workspace_id, guided),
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
