import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { escapeHtml as e } from '../shared/html-escape';
import { saleDomainSchema } from '../shared/hosted-sales';
import { agentReadySetupLink } from '../agent-readiness/setup-link';
import { Accounts, type SessionUser } from './accounts';
import { readSessionCookie } from './account-session';
import { agentCatalogEnabled } from './agent-catalog';
import { activePortfolioHostname } from './portfolio-domains';
import { page } from './views';
import {
  messages,
  observeSale,
  observeWebsite,
  suppressedSaleObservation,
  type Goal,
  type Outcome,
} from './readiness-observation';
import {
  domainPresence,
  checkGeneration,
  guardCheck,
  finish,
  noticeLabel,
  recordSale,
  startSaleSetup,
  saveResult,
  start,
  type Monitor,
} from './readiness-store';
import { hasSqliteTable } from '../shared/sqlite-schema';

const root = '/account/readiness';
const link = (url: string, label: string) =>
  `<a href="${e(url)}">${e(label)}</a>`;
function action(
  domain: string,
  goal: Goal,
  op: string,
  label: string,
  extra = '',
  fields = '',
) {
  return `<form method="post" action="${root}/${e(domain)}"><input type="hidden" name="goal" value="${goal}"><input type="hidden" name="action" value="${op}">${fields}${extra}<button type="submit">${e(label)}</button></form>`;
}
const hidden = (name: string, value: string) =>
  `<input type="hidden" name="${e(name)}" value="${e(value)}">`;
const stamp = (time: number) => new Date(time).toISOString();
const salePreview = (sale: Awaited<ReturnType<typeof observeSale>>) => {
  const { listing, destination, dns } = sale;
  if (!listing)
    return '<p>Private draft or withdrawn listing. No published revision is available to a buyer’s assistant.</p>';
  return `<dl><dt>Domain</dt><dd>${e(listing.domain)}</dd><dt>Published asking price</dt><dd>${listing.askingPrice ? e(listing.askingPrice.currency + ' ' + listing.askingPrice.amount) : listing.priceStatus === 'needs-reconfirmation' ? 'Price needs reconfirmation' : 'Price on request'}</dd>
 <dt>Terms last confirmed</dt><dd>${e(listing.lastVerified)}</dd>
 <dt>Buyer destination</dt><dd>${listing.route && destination ? link(destination, destination) : 'No public buyer action'}</dd>
 ${dns?.prices.length ? `<dt>Price from public DNS</dt><dd>${dns.prices.map((p) => e(p.currency + ' ' + p.amount)).join(', ')}</dd>` : ''}</dl>`;
};
export function portfolioReadinessRoutes() {
  const app = new Hono<{
    Bindings: HostedEnv;
    Variables: { user: SessionUser };
  }>();
  app.use('*', bodyLimit({ maxSize: 32768 }));
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    c.header('X-Robots-Tag', 'noindex, nofollow');
    if (!agentCatalogEnabled(c.env)) return c.notFound();
    if (
      c.req.method === 'POST' &&
      c.req.header('origin') !== new URL(c.req.url).origin
    )
      return c.text('Bad origin', 403);
    const user = await new Accounts(
      c.env.CONTROL_DB,
      c.env.AUTH_PEPPER,
    ).session(readSessionCookie(c.req.raw));
    if (
      !user ||
      (await c.env.CONTROL_DB.prepare(
        'SELECT 1 FROM closure_requests WHERE workspace_id=?',
      )
        .bind(user.workspace_id)
        .first())
    )
      return c.text('Sign in to your portfolio to check readiness.', 401);
    c.set('user', user);
    await next();
  });
  app.onError((err, c) =>
    String(err).includes('readiness_check_current') ||
    String(err.cause).includes('readiness_check_current')
      ? c.text('The readiness result changed. Check again.', 409)
      : c.html(
          page(
            'Readiness temporarily unavailable',
            '<h1>Could not complete the check</h1><p>Try again to get fresh public evidence.</p>',
          ),
          503,
        ),
  );
  app.post('/summaries', async (c) => {
    const names = z
      .array(saleDomainSchema)
      .max(100)
      .safeParse(await c.req.json());
    if (!names.success) return c.json([], 400);
    const db = c.env.CONTROL_DB;
    if (!(await hasSqliteTable(db, 'readiness_results'))) return c.json([]);
    const rows = await db
      .prepare(
        `SELECT r.domain,r.goal,r.revision,r.draft_revision,r.outcome,r.checked_at,m.notice
   FROM readiness_results r LEFT JOIN readiness_monitors m USING(workspace_id,domain,goal)
   WHERE r.workspace_id=? AND r.domain IN(SELECT value FROM json_each(?))
   ORDER BY r.checked_at DESC`,
      )
      .bind(c.get('user').workspace_id, JSON.stringify(names.data))
      .all();
    return c.json(
      rows.results.map((row) => ({
        ...row,
        label: row.notice
          ? noticeLabel(row.notice as Outcome)
          : messages[row.outcome as Outcome],
      })),
    );
  });
  app.post('/:domain/dns-start', async (c) => {
    const domain = saleDomainSchema.safeParse(c.req.param('domain'));
    if (!domain.success) return c.notFound();
    const w = c.get('user').workspace_id,
      db = c.env.CONTROL_DB;
    if (!(await hasSqliteTable(db, 'readiness_milestones')))
      return c.body(null, 204);
    const owned = await db
      .prepare(
        "SELECT 1 FROM public_domain_routes WHERE workspace_id=? AND domain=? AND state='active'",
      )
      .bind(w, domain.data)
      .first();
    if (!owned) return c.notFound();
    await start(db, w, domain.data, 'dns-manual', Date.now()).run();
    return c.body(null, 204);
  });
  app.get('/digest', async (c) => {
    const rows = await c.env.CONTROL_DB.prepare(
      'SELECT domain,goal,notice FROM readiness_monitors WHERE workspace_id=? AND digest=1 AND notice IS NOT NULL ORDER BY domain,goal LIMIT 100',
    )
      .bind(c.get('user').workspace_id)
      .all<{ domain: string; goal: Goal; notice: Outcome }>();
    return c.html(
      page(
        'Readiness digest',
        '<h1>Readiness digest</h1>' +
          (rows.results.length
            ? '<ul>' +
              rows.results
                .map(
                  (r) =>
                    '<li>' +
                    link(root + '/' + r.domain + '?goal=' + r.goal, r.domain) +
                    ' · ' +
                    e(noticeLabel(r.notice)) +
                    '</li>',
                )
                .join('') +
              '</ul>'
            : '<p>No persistent changes to review.</p>'),
      ),
    );
  });
  app.on(['GET', 'POST'], '/:domain', async (c) => {
    const parsed = saleDomainSchema.safeParse(c.req.param('domain'));
    if (!parsed.success) return c.notFound();
    const domain = parsed.data,
      user = c.get('user'),
      w = user.workspace_id,
      db = c.env.CONTROL_DB;
    const posted = c.req.method === 'POST',
      form = posted ? await c.req.parseBody() : {};
    const op = posted ? String(form.action) : 'view';
    const goal = z
      .enum(['sale', 'website'])
      .safeParse(posted ? form.goal : c.req.query('goal'));
    const pageFor = (html: string) =>
      c.html(
        page(
          'Agent readiness',
          `<p>${link('/w/' + w + '/#/', 'Portfolio')}</p><h1>${e(domain)}</h1><h2>Agent readiness</h2>${html}`,
        ),
      );
    if (!goal.success && posted) return c.text('Choose a readiness goal.', 400);
    if (!goal.success)
      return pageFor(
        action(domain, 'sale', 'start', 'Sell this domain') +
          action(domain, 'website', 'start', 'Help agents read my website'),
      );
    const g = goal.data,
      key = [w, domain, g],
      url = root + '/' + domain + '?goal=' + g;
    if (op === 'stop') {
      await db.batch([
        db
          .prepare(
            'DELETE FROM readiness_monitors WHERE workspace_id=? AND domain=? AND goal=?',
          )
          .bind(...key),
        db
          .prepare(
            'DELETE FROM readiness_check_generations WHERE workspace_id=? AND domain=? AND goal=?',
          )
          .bind(...key),
      ]);
      return c.redirect(url, 303);
    }
    if (
      !(await new Accounts(db, c.env.AUTH_PEPPER).rateLimit(
        'readiness:' + w,
        40,
      ))
    )
      return c.text('Check again in a few minutes.', 429);
    const presence = await domainPresence(c.env, w, user.id, domain);
    if (!presence) return c.text('Select a domain in your portfolio.', 404);
    const sales =
      presence.sales.state === 'known' ? presence.sales.value : null;
    if (g === 'sale' && !sales)
      return c.text('Could not read the Sales state. Check again.', 503);
    if (
      g === 'sale' &&
      sales?.editingEnabled === false &&
      !sales.publishedRevision
    )
      return pageFor(
        '<p>Sales editing is disabled for this portfolio. This domain has no published Sales listing.</p>' +
          action(domain, 'website', 'start', 'Help agents read my website'),
      );
    const generation = await checkGeneration(db, key);
    if (!generation || (op === 'monitor' && form.generation !== generation))
      return c.text('The readiness result changed. Check again.', 409);
    const monitor = await db
      .prepare(
        'SELECT * FROM readiness_monitors WHERE workspace_id=? AND domain=? AND goal=?',
      )
      .bind(...key)
      .first<Monitor>();
    const editor = sales?.id
      ? '/w/' + w + '/#/sales/listings/' + sales.id
      : agentReadySetupLink(domain, 'sale');
    let body = '',
      policy = false;
    const at = Date.now();
    let observation;
    if (g === 'sale') {
      const entryStartedAt =
        op === 'start' ? await startSaleSetup(db, w, at) : null;
      const sale = await observeSale(c.env, w, domain, fetch, user.id);
      observation =
        !sale.listing && sales?.publishedRevision && !sales.actionable
          ? suppressedSaleObservation(
              sales.publishedRevision,
              !!sales.sourceTermsExpired,
            )
          : sale.result;
      if (
        sale.listing &&
        (sales?.publishedRevision !== sale.listing.revision ||
          sales?.id !== sale.listingId)
      )
        return c.text('The listing changed. Check it again.', 409);
      await recordSale(
        c.env,
        w,
        domain,
        observation,
        sales?.draftRevision ?? null,
        entryStartedAt,
        sale.matches,
        generation,
      );
      const next = observation.outcome;
      const dnsPage = editor + '/setup?view=for-sale';
      if (
        op === 'dns' &&
        sale.listing &&
        ['dns', 'dns-conflict'].includes(next)
      ) {
        if (!sale.provider) await start(db, w, domain, 'dns-manual', at).run();
        return c.redirect(dnsPage, 303);
      }
      body = '<p>' + e(messages[next]) + '</p>';
      if (next === 'private' || next === 'route' || next === 'terms')
        body +=
          sales?.editingEnabled === false
            ? '<p>Sales editing is disabled for this portfolio.</p>'
            : link(
                editor,
                sales?.id
                  ? 'Review listing in Sales'
                  : 'Prepare a private Sales draft',
              );
      else if (next === 'dns' || next === 'dns-conflict')
        body += action(
          domain,
          g,
          'dns',
          next === 'dns' ? 'Review DNS setup' : 'Review existing DNS',
        );
      else if (next === 'verified')
        body += link(sale.listing!.urls.listing, 'Open public seller page');
      body += `<details${c.req.query('preview') === '1' ? ' open' : ''}><summary>Preview as a buyer’s assistant</summary>${!sale.listing && sales?.publishedRevision ? '<p>The last publication is currently unavailable to anonymous buyers.</p>' : salePreview(sale)}</details>`;
      if (sale.dns) {
        body += `<p>Public TXT · ${e('_for-sale.' + domain)} · ${e(observation.dnsState ?? 'unknown')} · ${e(sale.dns.checkedAt)}</p>`;
        if (next === 'dns-conflict')
          body +=
            '<p>Expected ' +
            e(sale.listing!.urls.listing) +
            '<br>Observed ' +
            sale.dns.contacts.map((x) => e(x.uri)).join(', ') +
            '</p>';
      }
    } else {
      const pref = await db
        .prepare(
          "SELECT keep_restriction,sitemap_urls FROM readiness_results WHERE workspace_id=? AND domain=? AND goal='website'",
        )
        .bind(w, domain)
        .first<{ keep_restriction: number; sitemap_urls: string | null }>();
      policy =
        op === 'keep' || (op !== 'review-policy' && !!pref?.keep_restriction);
      const web = await observeWebsite(
        domain,
        policy,
        fetch,
        pref?.sitemap_urls,
      );
      observation = web.result;
      const work = [
        guardCheck(db, key, generation),
        saveResult(db, w, domain, observation, null),
      ];
      work.push(
        db
          .prepare(
            "UPDATE readiness_results SET keep_restriction=? WHERE workspace_id=? AND domain=? AND goal='website' AND checked_at=?",
          )
          .bind(Number(policy), w, domain, observation.checkedAt),
      );
      for (const check of web.checks)
        if (check.state === 'pass')
          work.push(finish(db, w, domain, 'website-' + check.key, observation));
      if (op === 'fix' && web.first?.key === form.check) {
        work.push(start(db, w, domain, 'website-' + web.first.key, at));
        await db.batch(work);
        return c.redirect(agentReadySetupLink(domain, web.first.key), 303);
      }
      await db.batch(work);
      if (web.first) {
        body =
          '<h3>' +
          e(web.first.title) +
          '</h3><p>' +
          e(web.first.detail) +
          '</p>';
        if (web.first.fix)
          body +=
            '<p>' +
            e(web.first.fix.steps) +
            '</p><p>' +
            e(web.first.fix.retest) +
            '</p>';
        body += action(
          domain,
          g,
          'fix',
          web.first.fix?.label ?? 'Open setup',
          '',
          hidden('check', web.first.key),
        );
        if (web.first.key === 'crawlers' && web.first.state === 'fix')
          body += action(domain, g, 'keep', 'Keep my crawler restriction');
      } else body = '<p>Website readability and discovery verified.</p>';
      body +=
        '<p>' +
        link(
          agentReadySetupLink(domain, 'discovery'),
          'Verify specific sitemap pages',
        ) +
        '</p>';
      if (policy)
        body +=
          '<p>Keeping your crawler restriction.</p>' +
          action(domain, g, 'review-policy', 'Review crawler policy');
      if ((await activePortfolioHostname(c.env, w))?.hostname === domain)
        body += link('/w/' + w + '/#/public-page', 'Edit your managed website');
      body +=
        '<details><summary>Public website evidence</summary>' +
        web.website.evidence
          .map(
            (group) =>
              '<h3>' +
              e(group.title) +
              '</h3><ul>' +
              group.observations
                .map(
                  (o) =>
                    '<li>' +
                    e(o.label) +
                    ' · ' +
                    e(o.value) +
                    (o.href ? ' · ' + link(o.href, o.href) : '') +
                    '</li>',
                )
                .join('') +
              '</ul>',
          )
          .join('') +
        '</details>';
    }
    const r = observation;
    if (op === 'monitor') {
      if (c.env.READINESS_MONITORING_ENABLED !== 'true')
        return c.text('Monitoring is unavailable.', 409);
      if (r.outcome !== 'verified' || form.fingerprint !== r.fingerprint)
        return c.text(
          'The public evidence changed. Review it before enabling monitoring.',
          409,
        );
      await db.batch([
        guardCheck(db, key, generation),
        db
          .prepare(
            `INSERT INTO readiness_monitors(workspace_id,domain,goal,revision,baseline,next_check_at,generation,digest,keep_restriction) VALUES(?,?,?,?,?,?,?,?,?)
    ON CONFLICT(workspace_id,domain,goal) DO UPDATE SET revision=excluded.revision,baseline=excluded.baseline,next_check_at=excluded.next_check_at,generation=excluded.generation,
    digest=excluded.digest,keep_restriction=excluded.keep_restriction,candidate=NULL,failures=0,notice=NULL`,
          )
          .bind(
            ...key,
            r.revision,
            r.fingerprint,
            at + 86400000,
            crypto.randomUUID(),
            Number(form.digest === 'on'),
            Number(policy),
          ),
      ]);
      return c.redirect(url, 303);
    }
    body +=
      '<p>Checked ' +
      e(stamp(r.checkedAt)) +
      ' · ' +
      link(url, 'Check again') +
      '</p>';
    if (monitor) {
      if (monitor.notice)
        body += '<p>' + e(noticeLabel(monitor.notice)) + '</p>';
      body +=
        action(domain, g, 'stop', 'Stop monitoring') +
        link(root + '/digest', 'Open readiness digest');
    }
    if (
      c.env.READINESS_MONITORING_ENABLED === 'true' &&
      r.outcome === 'verified' &&
      (!monitor || monitor.notice)
    )
      body += action(
        domain,
        g,
        'monitor',
        monitor ? 'Accept current result' : 'Monitor for changes',
        '<label><input type="checkbox" name="digest"> Include changes in my portfolio digest</label>',
        hidden('fingerprint', r.fingerprint) + hidden('generation', generation),
      );
    return pageFor(
      body + '<p>' + link(root + '/' + domain, 'Choose another goal') + '</p>',
    );
  });
  return app;
}
