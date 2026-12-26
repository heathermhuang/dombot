import {
  agentReadySetupPath,
  agentReadySitemapPath,
  agentReadySitemapVerifyPath,
  parseAgentReadySetup,
} from '../agent-readiness/setup-link';
import {
  downloadSitemap,
  readSitemapForm,
  sitemapOrigin,
  sitemapPages,
  sitemapStatuses,
  sitemapVerifyApiPath,
  type SitemapVerification,
} from '../agent-readiness/sitemap';
import { readBoundedUtf8 } from '../shared/bounded-utf8';
import { activePortfolioHostname } from './portfolio-domains';
import {
  agentReadySetupPage,
  saleSetupScript,
  saleSetupScriptPath,
} from './agent-ready-setup';
import { hasSqliteTable } from '../shared/sqlite-schema';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { Accounts } from './accounts';
import { readSessionCookie } from './account-session';
import { addOneDomainStart, importStart } from './import-start-views';
import { recipientEmailHash, recipientStatus } from './verified-recipient';
import { page, workspacePage } from './views';
import {
  registrarSetupPath,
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

async function verifyPublicSitemap(
  site: string,
  urls: string,
  expected: string[],
): Promise<SitemapVerification> {
  try {
    const response = await fetch(
      'https://scan.domains.domains' + sitemapVerifyApiPath,
      {
        method: 'POST',
        body: new URLSearchParams({ site, urls }),
        redirect: 'manual',
        signal: AbortSignal.timeout(10_000),
      },
    );
    if (!response.ok) {
      await response.body?.cancel();
      return { status: 'unavailable', missing: [] };
    }
    const result: SitemapVerification = JSON.parse(
      await readBoundedUtf8(response.body, 48 * 1024),
    );
    if (
      !sitemapStatuses.includes(result.status) ||
      !Array.isArray(result.missing)
    )
      return { status: 'unavailable', missing: [] };
    return {
      status: result.status,
      missing: expected.filter((url) => result.missing.includes(url)),
    };
  } catch {
    return { status: 'unavailable', missing: [] };
  }
}

export function setupReminderRoutes() {
  const app = new Hono<{ Bindings: HostedEnv }>();
  app.get(saleSetupScriptPath, (c) =>
    c.body(saleSetupScript, 200, {
      'Content-Type': 'text/javascript; charset=utf-8',
      'Cache-Control': 'public, max-age=3600',
    }),
  );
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
        : agentReadySetupPage(user.workspace_id, setup.domain, setup.task, {
            managed:
              setup.task === 'discovery' &&
              (await activePortfolioHostname(c.env, user.workspace_id))
                ?.hostname === setup.domain,
          }),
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

  app.post(agentReadySitemapVerifyPath, async (c) => {
    const url = new URL(c.req.url);
    if (c.req.header('origin') !== url.origin)
      return c.text('Open readiness setup and submit the form again.', 403);
    const accounts = new Accounts(c.env.CONTROL_DB, c.env.AUTH_PEPPER);
    const user = await accounts.session(readSessionCookie(c.req.raw));
    if (!user) return c.text('Sign in to verify a sitemap.', 401);
    let form: Awaited<ReturnType<typeof readSitemapForm>>;
    let site: string;
    try {
      form = await readSitemapForm(c.req.raw);
      site = sitemapOrigin(form.site);
    } catch {
      return c.text('Enter a public HTTPS address and valid page URLs.', 400);
    }
    const domain = new URL(site).hostname;
    const managed =
      (await activePortfolioHostname(c.env, user.workspace_id))?.hostname ===
      domain;
    const urls = managed ? site + '/' : form.urls;
    try {
      const expected = sitemapPages(site, urls);
      if (
        !(await accounts.rateLimit(
          'sitemap:workspace:' + user.workspace_id,
          20,
        ))
      )
        return c.html(
          agentReadySetupPage(user.workspace_id, domain, 'discovery', {
            managed,
            urls,
            error: 'You reached the verification limit. Try again later.',
          }),
          429,
        );
      const verification = await verifyPublicSitemap(site, urls, expected);
      // Carry the owner's selected URLs into subsequent portfolio scans.
      if (await hasSqliteTable(c.env.CONTROL_DB, 'readiness_results')) {
        const db = c.env.CONTROL_DB,
          w = user.workspace_id,
          now = Date.now();
        const saved = await db
          .prepare(
            "UPDATE readiness_results SET sitemap_urls=? WHERE workspace_id=? AND domain=? AND goal='website'",
          )
          .bind(expected.join('\n'), w, domain)
          .run();
        if (
          saved.meta.changes &&
          ['missing', 'incomplete', 'invalid'].includes(verification.status)
        ) {
          await db
            .prepare(
              "INSERT OR IGNORE INTO readiness_milestones(workspace_id,domain,path,started_at) VALUES(?,?,'website-discovery',?)",
            )
            .bind(w, domain, now)
            .run();
        } else if (saved.meta.changes && verification.status === 'verified') {
          await db
            .prepare(
              "UPDATE readiness_milestones SET verified_at=? WHERE workspace_id=? AND domain=? AND path='website-discovery' AND verified_at IS NULL",
            )
            .bind(now, w, domain)
            .run();
        }
      }
      return c.html(
        agentReadySetupPage(user.workspace_id, domain, 'discovery', {
          managed,
          urls,
          verification,
        }),
      );
    } catch (error) {
      return c.html(
        agentReadySetupPage(user.workspace_id, domain, 'discovery', {
          managed,
          urls,
          error:
            error instanceof Error
              ? error.message
              : 'Check the page URLs and try again.',
        }),
        400,
      );
    }
  });

  for (const path of [addOneDomainPath, importCsvPath, registrarSetupPath]) {
    app.get(path, async (c) => {
      const user = await session(c.env, c.req.raw);
      if (!user)
        return c.redirect('/login?next=' + encodeURIComponent(path), 303);
      if (path === registrarSetupPath)
        return c.redirect(
          '/w/' +
            user.workspace_id +
            '/?setup=registrar#/settings?tab=registrars',
          303,
        );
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
      workspacePage(
        'Portfolio setup reminder',
        `<form action="${setupReminderPath}" method="post"><h1>Portfolio setup reminder.</h1><p>${status}</p>
    <p>We send one email after 48 hours if your portfolio is still empty.</p>${choice}
    <p><a href="/account">Back to account settings</a></p></form>`,
        user.workspace_id,
        'account',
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
