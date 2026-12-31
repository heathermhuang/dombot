import {
  agentIntakeAvailable,
  agentListing,
  agentListingMediaType,
} from '../shared/agent-listing';
import {
  captureInquiryRequest,
  type InquiryRequest,
} from '../shared/inquiry-identity';
import { recordJourney } from './sales-journey';
import { validateSalesDestination } from '../shared/sales-provider';
import {
  publicDomainPath,
  publicDomainUrl,
} from '../shared/public-publishing-links';
import { publishedBacklinks } from './publication-links';
import { publicShop, publicSalesCsv } from './sales-shop';
import {
  salesFormScript,
  salesFormScriptPath,
} from '../shared/sales-form-script';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { canonicalDomain } from '../shared/publication';
import {
  inquirySchema,
  unlistedInquirySchema,
  salePriceLabel,
  saleModeLabel,
} from '../shared/hosted-sales';
import {
  renderSalesLander,
  salesPage,
  salesEscape as e,
  salesHeaders,
} from '../shared/render-sales-lander';
import { verifyTenantAdmission } from '../shared/gateway-proof';
import { SalesError } from '../shared/sales-review';
import { SalesStore, readPublicSale } from './sales-store';
import { SalesInquiryStore, tokenHash } from './sales-inquiry-store';
import { brandFontPath, brandFontResponse } from '../shared/brand-font';

function requestDomainForm(
  sitekey: string,
  fields: Record<string, unknown> = {},
  error?: string,
  invalidField?: string,
) {
  const key = z.uuid().safeParse(fields.idempotencyKey);
  const value = (name: string) =>
    e(typeof fields[name] === 'string' ? fields[name] : '');
  const invalid = (name: string) =>
    name === invalidField
      ? ' aria-invalid="true" aria-errormessage="request-error" autofocus'
      : '';
  return salesPage(
    'Request a domain',
    `
      <section class="flow"><h1>Request a domain</h1>
      <p>Send a private inquiry about a domain you’re interested in. Confirm your email so the Domains.Domains team can reply.</p>
      <script src="https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit&amp;onload=salesChallengeReady" defer></script>
      ${error ? `<p role="alert" id="request-error" class="error">${e(error)}</p>` : ''}
      <form class="panel" method="post" action="/request-domain">
        <input type="hidden" name="idempotencyKey" value="${e(key.success ? key.data : crypto.randomUUID())}">
        <label for="domain">Domain name</label><input id="domain" name="domain" value="${value('domain')}"${invalid('domain')} placeholder="example.com" maxlength="253" autocapitalize="none" required>
        <label for="name">Full name</label><input id="name" name="name" value="${value('name')}"${invalid('name')} maxlength="100" autocomplete="name" required>
        <label for="email">Email</label><input id="email" name="email" value="${value('email')}"${invalid('email')} type="email" maxlength="254" autocomplete="email" required>
        <label for="message">Message</label><textarea id="message" name="message" maxlength="4000" required${invalid('message')}>${value('message')}</textarea>
        <div class="hp" aria-hidden="true"><label>Website<input name="website" tabindex="-1" autocomplete="off"></label></div>
        <div class="cf-turnstile" data-sitekey="${e(sitekey)}" data-action="sales-inquiry"></div>
        <p class="note" data-challenge-status role="status">Complete the security check to send.</p>
        <button data-challenge-submit disabled>Send inquiry</button>
        <p class="note">The review team can see your inquiry, contact details, IP address, browser and approximate IP location. <a href="/privacy" rel="noreferrer">Privacy Policy</a></p>
      </form></section>`,
    true,
  );
}

export function createPublicSalesRoutes() {
  const app = new Hono<{
    Bindings: Env;
    Variables: {
      salesBase: string;
      customSalesHost: boolean;
      inquiryRequest?: InquiryRequest;
    };
  }>();
  app.get(salesFormScriptPath, (c) =>
    c.body(salesFormScript, 200, {
      'Content-Type': 'text/javascript',
      'Cache-Control': 'public,max-age=3600',
    }),
  );
  app.get(brandFontPath, brandFontResponse);
  const patterns = ['/d/*', '/i/*', '/t/*', '/shop/*', '/request-domain'];
  for (const path of patterns)
    app.use(path, async (c, next) => {
      c.set('salesBase', c.env.DOMBOT_PUBLIC_BASE_PATH ?? '');
      c.set('customSalesHost', false);
      for (const [k, v] of Object.entries(salesHeaders)) c.header(k, v);
      if (c.env.DOMBOT_AUTH === 'gateway') {
        const proof = await verifyTenantAdmission(c.env, c.req.raw);
        if (
          proof?.sales?.purpose !== 'sales-public' ||
          proof.sales.host !== new URL(c.req.url).hostname
        )
          return c.text('Sales page not found', 404);
        c.set('inquiryRequest', proof.sales.inquiryRequest);
        if (proof.sales.listing) {
          c.set('salesBase', '');
          c.set('customSalesHost', true);
          const binding = await c.env.DB.prepare(
            'SELECT 1 FROM sales_host_bindings WHERE hostname=? AND listing_id=? AND epoch=? AND enabled=1',
          )
            .bind(proof.sales.host, proof.sales.listing, proof.sales.epoch)
            .first();
          if (!binding) return c.text('Sales page not found', 404);
          if (/^\/(?:i|t)\//.test(c.req.path)) {
            const raw = c.req.path.split('/')[2];
            const scoped = await c.env.DB.prepare(
              'SELECT 1 FROM sales_tokens t JOIN sales_leads l ON l.id=t.lead_id WHERE t.token_hash=? AND l.listing_id=?',
            )
              .bind(await tokenHash(raw), proof.sales.listing)
              .first();
            if (!scoped) return c.text('Conversation unavailable', 404);
          }
          const mapped = await c.env.DB.prepare(
            'SELECT domain FROM published_sales WHERE id=?',
          )
            .bind(proof.sales.listing)
            .first<{ domain: string }>();
          if (
            !mapped ||
            (c.req.path.startsWith('/d/') &&
              canonicalDomain(
                c.req.param('domain') ?? c.req.path.split('/')[2],
              ) !== mapped.domain)
          )
            return c.text('Sales page not found', 404);
        }
      }
      if (
        c.req.method === 'POST' &&
        c.req.header('origin') !== new URL(c.req.url).origin
      )
        return c.text('Bad origin', 403);
      await next();
    });
  for (const path of patterns)
    app.use(
      path,
      bodyLimit({
        maxSize: 16384,
        onError: (c) => c.text('Message is too large.', 413),
      }),
    );
  app.onError((error, c) => {
    if (error instanceof SalesError)
      return c.html(
        salesPage(
          'Please review',
          `<h1>Please review</h1><p role="alert">${e(error.message)}</p>`,
        ),
        error.status,
        salesHeaders,
      );
    if (error instanceof z.ZodError)
      return c.html(
        salesPage(
          'Check your message',
          `<h1>Check your message</h1><p role="alert">${e(
            error.issues
              .slice(0, 3)
              .map((i) =>
                i.code === 'unrecognized_keys'
                  ? 'Remove unsupported fields.'
                  : i.path.join('.') + ': ' + i.message,
              )
              .join('; '),
          )}</p>`,
        ),
        400,
        salesHeaders,
      );
    return c.html(
      salesPage(
        'Temporarily unavailable',
        '<h1>Temporarily unavailable</h1><p>Please try again later.</p>',
      ),
      503,
      salesHeaders,
    );
  });
  const inbox = async (env: Env) => {
    if (!env.DOMBOT_SALES_ORIGIN?.startsWith('https://'))
      throw new SalesError(
        'NOT_CONFIGURED',
        'Inquiry delivery is not configured.',
        503,
      );
    return new SalesInquiryStore(
      await SalesStore.from(env),
      env.DOMBOT_SALES_ORIGIN,
    );
  };
  const base = (c: { get: (key: 'salesBase') => string }) => c.get('salesBase');
  const challenge = async (
    request: Request,
    secret: string,
    token: string,
    ip: string,
  ) => {
    const checked = await fetch(
      'https://challenges.cloudflare.com/turnstile/v0/siteverify',
      {
        method: 'POST',
        body: new URLSearchParams({ secret, response: token, remoteip: ip }),
        signal: AbortSignal.timeout(10_000),
      },
    );
    const result = (await checked.json()) as {
      success?: boolean;
      hostname?: string;
      action?: string;
    };
    return (
      result.success &&
      result.hostname === new URL(request.url).hostname &&
      result.action === 'sales-inquiry'
    );
  };
  app.use('/request-domain', async (c, next) => {
    if (
      c.env.DOMBOT_AUTH !== 'gateway' ||
      c.get('customSalesHost') ||
      new URL(c.env.DOMBOT_SALES_ORIGIN ?? 'https://invalid.invalid').origin !==
        new URL(c.req.url).origin ||
      c.env.SALES_INQUIRIES_ENABLED !== 'true' ||
      c.env.SALES_PRIVACY_REVIEWED !== 'true' ||
      c.env.SALES_MAIL_ENABLED !== 'true' ||
      !c.env.SALES_TURNSTILE_SITEKEY ||
      !c.env.SALES_TURNSTILE_SECRET
    )
      return c.notFound();
    await next();
  });
  app.get('/request-domain', (c) =>
    c.html(
      requestDomainForm(c.env.SALES_TURNSTILE_SITEKEY!),
      200,
      salesHeaders,
    ),
  );
  app.post('/request-domain', async (c) => {
    const json = c.req.header('content-type')?.includes('application/json');
    const fields = json ? null : await c.req.parseBody();
    const parsed = unlistedInquirySchema.safeParse(
      json
        ? await c.req.json()
        : {
            domain: fields!.domain,
            idempotencyKey: fields!.idempotencyKey,
            name: fields!.name,
            email: fields!.email,
            message: fields!.message,
            website: fields!.website,
            turnstileToken: fields!['cf-turnstile-response'] ?? '',
          },
    );
    const retry = (
      message: string,
      status: 400 | 403 | 404 | 409 | 429 | 503,
      field?: string,
    ) =>
      c.html(
        requestDomainForm(
          c.env.SALES_TURNSTILE_SITEKEY!,
          fields ?? {},
          message,
          field,
        ),
        status,
        salesHeaders,
      );
    if (!parsed.success) {
      if (json) throw parsed.error;
      const field = String(parsed.error.issues[0].path[0] ?? 'message');
      const errors: Record<string, string> = {
        domain: 'Enter a domain name such as example.com.',
        name: 'Enter your full name (up to 100 characters).',
        email: 'Enter a valid email address.',
        message: 'Enter a message of up to 4,000 characters.',
      };
      return retry(
        errors[field] ??
          'Review your details and complete a fresh security check.',
        400,
        field,
      );
    }
    const input = parsed.data;
    let receipt;
    try {
      const db = await inbox(c.env);
      const ip = c.req.header('cf-connecting-ip');
      if (!ip)
        throw new SalesError(
          'SOURCE_UNAVAILABLE',
          'We couldn’t verify the request source. Try again later.',
          503,
        );
      await db.reserve(`unlisted-intake:${ip}`, 5, 3600_000);
      const previous = await db.receipt(input, null);
      if (
        !previous &&
        (!input.turnstileToken ||
          !(await challenge(
            c.req.raw,
            c.env.SALES_TURNSTILE_SECRET!,
            input.turnstileToken,
            ip,
          )))
      )
        throw new SalesError(
          'CHALLENGE_REQUIRED',
          'Complete a fresh security check before sending.',
          400,
        );
      receipt =
        previous ?? (await db.intakeUnlisted(input, c.get('inquiryRequest')));
    } catch (error) {
      if (json) throw error;
      if (error instanceof SalesError)
        return retry(error.message, error.status);
      return retry(
        'We couldn’t confirm whether your request was received. Try again with the same details to check for a receipt.',
        503,
      );
    }
    return json
      ? c.json({ ...receipt, delivery: 'queued' }, 202)
      : c.html(
          salesPage(
            'Check your email',
            `<section class="flow"><h1>Check your inbox.</h1><p>Your inquiry about <strong>${e(input.domain)}</strong> is saved. Check <strong>${e(input.email)}</strong> for the confirmation link to start your private conversation.</p><p class="note">Delivery can take a few minutes. Check your spam folder if you cannot find the message.</p><p class="receipt">Inquiry reference: ${e(receipt.id)}</p></section>`,
          ),
          202,
          salesHeaders,
        );
  });
  app.get('/d/:domain/provider', async (c) => {
    const domain = canonicalDomain(c.req.param('domain'));
    const snapshot = await readPublicSale(c.env.DB, domain);
    const unavailable = () => {
      if (
        c.req.method !== 'GET' ||
        !c.req.header('Accept')?.includes('text/html')
      )
        return c.text('Provider path unavailable', 404, salesHeaders);
      const returnPath = c.get('customSalesHost')
        ? '/'
        : publicDomainPath(base(c), domain);
      const next = snapshot
        ? `<p>The provider link is unavailable. Open the domain page for the latest contact options.</p><a class="cta" href="${e(returnPath)}">Return to ${e(domain)}</a>`
        : '<p>No public listing is available here. Check the name or look up another domain.</p><a class="cta" href="https://domains.domains/help/find-a-domain">Look up a domain</a>';
      return c.html(
        salesPage(
          'Provider link unavailable',
          '<section class="flow"><h1>Provider link unavailable</h1>' +
            next +
            '</section>',
          false,
        ),
        404,
        salesHeaders,
      );
    };
    if (
      !snapshot?.destination ||
      !['buy-now', 'external'].includes(snapshot.mode)
    )
      return unavailable();
    let destination;
    try {
      destination = validateSalesDestination(
        snapshot.destination.provider,
        snapshot.destination.url,
        snapshot.domain,
      );
    } catch (error) {
      if (c.req.header('Accept')?.includes('text/html')) return unavailable();
      throw error;
    }
    if (c.req.method !== 'HEAD')
      await recordJourney(c.env.DB, snapshot.id, 'provider-opened');
    return new Response(null, {
      status: 303,
      headers: { ...salesHeaders, Location: destination },
    });
  });
  app.get('/d/:domain', async (c) => {
    const snapshot = await readPublicSale(
      c.env.DB,
      canonicalDomain(c.req.param('domain')),
    );
    if (!snapshot) return c.text('Sales page unavailable', 404, salesHeaders);
    const admission =
      c.env.DOMBOT_AUTH === 'gateway'
        ? await verifyTenantAdmission(c.env, c.req.raw)
        : null;
    c.header('X-Domains-Sales-Revision', snapshot.revision);
    if (
      c.get('customSalesHost') &&
      c.req.header('Accept') === agentListingMediaType &&
      c.env.DOMBOT_SALES_ORIGIN
    ) {
      const listing = agentListing(
        snapshot,
        agentIntakeAvailable(c.env),
        c.env.DOMBOT_SALES_ORIGIN,
      );
      return c.body(JSON.stringify(listing), 200, {
        ...salesHeaders,
        'Content-Type': agentListingMediaType,
        Vary: 'Accept',
        'X-Domains-Sales-Revision': snapshot.revision,
      });
    }
    if (
      c.req.method !== 'HEAD' &&
      c.req.header('User-Agent') !== 'Domains.Domains-readiness/1'
    )
      await recordJourney(c.env.DB, snapshot.id, 'page-rendered');
    return c.html(
      renderSalesLander(
        snapshot,
        base(c),
        c.env.SALES_INQUIRIES_ENABLED === 'true' &&
          c.env.SALES_PRIVACY_REVIEWED === 'true'
          ? (c.env.SALES_TURNSTILE_SITEKEY ?? null)
          : null,
        admission?.sales?.purpose === 'sales-public' && admission.sales.listing
          ? {
              canonicalUrl: new URL(c.req.url).origin + '/',
              backlinks: await publishedBacklinks(
                c.env.DB,
                snapshot,
                c.env.DOMBOT_SALES_ORIGIN,
              ),
              inquiryPath: '/inquiries',
              providerPath: '/provider',
              privacyUrl: new URL(
                '/privacy',
                c.env.DOMBOT_SALES_ORIGIN ?? c.req.url,
              ).href,
            }
          : {
              canonicalUrl: c.env.DOMBOT_SALES_ORIGIN
                ? publicDomainUrl(c.env.DOMBOT_SALES_ORIGIN, snapshot.domain)
                : undefined,
              backlinks: await publishedBacklinks(
                c.env.DB,
                snapshot,
                c.env.DOMBOT_SALES_ORIGIN,
              ),
              privacyUrl: new URL(
                '/privacy',
                c.env.DOMBOT_SALES_ORIGIN ?? c.req.url,
              ).href,
            },
      ),
      200,
      salesHeaders,
    );
  });
  app.post('/d/:domain/inquiries', async (c) => {
    if (
      c.env.SALES_INQUIRIES_ENABLED !== 'true' ||
      c.env.SALES_PRIVACY_REVIEWED !== 'true' ||
      !c.env.SALES_TURNSTILE_SECRET
    )
      return c.text('Inquiries are temporarily unavailable.', 503);
    const s = await readPublicSale(
      c.env.DB,
      canonicalDomain(c.req.param('domain')),
    );
    if (!s) return c.text('Sales page unavailable', 404);
    const json = c.req.header('content-type')?.includes('application/json');
    const fields = json ? null : await c.req.parseBody();
    const parsedInput = inquirySchema.safeParse(
      json
        ? await c.req.json()
        : {
            observedRevision: fields!.observedRevision,
            idempotencyKey: fields!.idempotencyKey,
            name: fields!.name,
            email: fields!.email,
            message: fields!.message,
            website: fields!.website,
            buyerDetails: {
              profileUrl: fields!.profileUrl ?? undefined,
              company: fields!.company ?? undefined,
              companyWebsite: fields!.companyWebsite ?? undefined,
              inquiryRole: fields!.inquiryRole ?? undefined,
            },
            offer:
              fields!.intent === 'offer' && fields!.amount
                ? { amount: fields!.amount, currency: fields!.currency }
                : null,
            turnstileToken: fields!['cf-turnstile-response'] ?? '',
          },
    );
    const retryForm = (error: string, field?: string) =>
      c.html(
        renderSalesLander(s, base(c), c.env.SALES_TURNSTILE_SITEKEY ?? null, {
          ...(c.get('customSalesHost') ? { inquiryPath: '/inquiries' } : {}),
          error,
          invalidField: field,
          fields: Object.fromEntries(
            Object.entries(fields ?? {}).filter(
              (p): p is [string, string] => typeof p[1] === 'string',
            ),
          ),
          canonicalUrl: new URL(
            publicDomainPath(base(c), s.domain),
            c.env.DOMBOT_SALES_ORIGIN ?? c.req.url,
          ).href,
        }),
        400,
        salesHeaders,
      );
    if (!parsedInput.success) {
      if (json) throw parsedInput.error;
      const issue = parsedInput.error.issues[0];
      const field = String(
        issue.path[0] === 'buyerDetails'
          ? issue.path[1]
          : (issue.path[0] ?? 'message'),
      );
      const fieldErrors: Record<string, string> = {
        name: 'Enter your full name (up to 100 characters).',
        email: 'Enter a valid email address.',
        offer: 'Enter a valid offer amount.',
        message: 'Enter a message (up to 4,000 characters) or an offer.',
        company: 'Check the organization name (up to 150 characters).',
        companyWebsite: 'Enter a valid company website URL.',
        profileUrl: 'Enter a valid profile URL.',
        inquiryRole: 'Choose an inquiry role from the list.',
      };
      return retryForm(
        fieldErrors[field] ??
          'Review the current listing and complete the security check before sending again.',
        field === 'offer' ? 'amount' : field,
      );
    }
    const input = parsedInput.data;
    const db = await inbox(c.env),
      ip = c.req.header('cf-connecting-ip');
    if (!ip) return c.text('Cannot identify request source.', 503);
    await db.reserve(`intake:${s.id}:${ip}`, 5, 3600_000);
    const previous = await db.receipt(input, s.id);
    if (!previous && input.observedRevision !== s.revision) {
      if (json)
        return c.json(
          {
            code: 'PUBLIC_REVISION_CHANGED',
            error: 'Review the latest terms before sending.',
            current: s,
          },
          409,
        );
      const nextCurrency =
        s.publicPrice?.currency ?? s.publicMinimumOffer?.currency ?? 'USD';
      return c.html(
        renderSalesLander(s, base(c), c.env.SALES_TURNSTILE_SITEKEY ?? null, {
          ...(c.get('customSalesHost') ? { inquiryPath: '/inquiries' } : {}),
          revisionConflict: true,
          error:
            'The terms changed. Review the latest price, currency and sales path below before sending again.',
          fields: {
            ...input.buyerDetails,
            name: input.name,
            email: input.email,
            message: input.message,
            amount:
              input.offer?.currency === nextCurrency ? input.offer.amount : '',
          },
        }),
        409,
        salesHeaders,
      );
    }
    let receipt = previous;
    if (!previous) {
      if (
        !input.turnstileToken ||
        !(await challenge(
          c.req.raw,
          c.env.SALES_TURNSTILE_SECRET,
          input.turnstileToken,
          ip,
        ))
      ) {
        if (!json)
          return retryForm(
            'Please complete a fresh security check. Your message is still here.',
          );
        return c.json(
          {
            code: 'CHALLENGE_REQUIRED',
            error:
              'Complete a fresh security check. Your message is still here.',
          },
          400,
        );
      }
      receipt = await db.intake(
        input,
        s,
        c.env.DOMBOT_AUTH === 'gateway'
          ? c.get('inquiryRequest')
          : captureInquiryRequest(c.req.raw),
      );
    }
    return json
      ? c.json(
          {
            ...receipt,
            delivery:
              c.env.SALES_MAIL_ENABLED === 'true'
                ? 'queued'
                : 'temporarily-unavailable',
          },
          202,
        )
      : c.html(
          salesPage(
            'Check your email',
            `<section class="flow"><span class="eyebrow">Inquiry saved</span><h1>Check your inbox.</h1><div class="panel"><p>We saved your inquiry about <strong>${e(s.domain)}</strong>.</p><p>${c.env.SALES_MAIL_ENABLED === 'true' ? `A confirmation email is on its way to <strong>${e(input.email)}</strong>.` : 'Email delivery is temporarily unavailable. Your inquiry is saved and waiting for delivery.'}</p><ol><li>Open the email from domains.domains.</li><li>Choose <strong>Confirm email address</strong>.</li><li>Open your private conversation.</li></ol><p class="note">Can’t see it? Check Spam or All Mail. Delivery can take a few minutes.</p></div><p class="receipt">Inquiry reference: ${e(receipt!.id)}</p></section>`,
          ),
          202,
        );
  });
  app.get('/i/:token', async (c) => {
    const db = await inbox(c.env),
      grant = await db.token(c.req.param('token'), 'verify');
    return c.html(
      salesPage(
        'Confirm inquiry',
        grant
          ? `<section class="flow"><h1>Confirm your inquiry</h1><div class="panel"><p>Confirm your email to open your private conversation with the recipient.</p><form method="post" action="${e(base(c))}/i/${e(c.req.param('token'))}/confirm"><button>Confirm email address</button></form></div></section>`
          : '<section class="flow"><h1>This link expired or was revoked.</h1><p>It can no longer confirm an inquiry. If you still want to get in touch, return to the public domain page you visited and send a new inquiry.</p><p><a class="cta" href="https://domains.domains/help/find-a-domain">Look up the domain again</a></p><p class="note">Need help? <a href="mailto:domains@domains.domains">Contact support</a>. Do not forward private conversation links.</p></section>',
        false,
      ),
      grant ? 200 : 403,
    );
  });
  app.post('/i/:token/confirm', async (c) => {
    const db = await inbox(c.env);
    const thread = await db.confirm(c.req.param('token'));
    if (thread) {
      // Managed sale hosts can detach while the conversation stays accessible.
      const location = c.get('customSalesHost') ? db.publicBase : base(c);
      return c.redirect(`${location}/t/${thread}`, 303);
    }
    return c.html(
      salesPage(
        'Inquiry confirmed',
        '<section class="flow"><h1>Inquiry confirmed</h1><div class="panel"><p>Your inquiry is confirmed. We’ll send any reply to your inbox, with a link to this conversation.</p><p class="note">You can close this page. There’s no account to create and no purchase commitment.</p></div></section>',
      ),
    );
  });
  app.get('/t/:token', async (c) => {
    const db = await inbox(c.env),
      raw = c.req.param('token'),
      grant = await db.token(raw, 'thread');
    if (!grant || grant.verification !== 'verified' || grant.status === 'spam')
      return c.html(
        salesPage(
          'Conversation link expired',
          `<h1>This conversation link expired.</h1><form method="post" action="${e(base(c))}/t/${e(raw)}/resend"><button>Email a fresh link</button></form>`,
        ),
        403,
      );
    const thread = await db.thread(
      grant.lead_id,
      true,
      c.req.query('cursor') ?? '',
    );
    return c.html(
      salesPage(
        'Your inquiry',
        `<section class="conversation"><span class="eyebrow">Your conversation</span><h1>${e(thread.original.snapshot.domain)}</h1><div class="panel">${thread.original.offer ? `<p>Your offer · <strong>${e(salePriceLabel(thread.original.offer))}</strong></p>` : ''}<p role="status"><strong>${'buyerStatus' in thread && thread.buyerStatus === 'seller-replied' ? 'Seller replied' : 'Awaiting seller review'}</strong></p><p class="note">Your email is confirmed. Keep this link private to reopen the conversation.</p></div>${thread.original.message ? `<article class="message"><strong class="message-meta">Your inquiry</strong><p>${e(thread.original.message)}</p></article>` : ''}${thread.messages.map((m) => `<article class="message"><div class="message-meta"><strong>${m.direction === 'reply' ? 'Reply' : 'You'}</strong> · <time datetime="${e(new Date(m.createdAt).toISOString())}">${e(new Date(m.createdAt).toUTCString())}</time></div><p>${e(m.body)}</p></article>`).join('')}${thread.cursor ? `<a href="?cursor=${e(thread.cursor)}">More conversation history</a>` : ''}<form method="post" action="${e(base(c))}/t/${e(raw)}/messages"><input type="hidden" name="idempotencyKey" value="${crypto.randomUUID()}"><label for="body">Your reply</label><textarea id="body" name="body" maxlength="4000" required></textarea><button>Send message</button></form></section>`,
      ),
    );
  });
  app.post('/t/:token/messages', async (c) => {
    const db = await inbox(c.env),
      grant = await db.token(c.req.param('token'), 'thread');
    if (!grant || grant.verification !== 'verified' || grant.status === 'spam')
      return c.text('Conversation unavailable', 403);
    await db.reserve(`buyer-message:${grant.lead_id}`, 20, 3600_000);
    const body = await c.req.parseBody(),
      lead = await db.lead(grant.lead_id);
    await db.message(lead.id, messageSchemaInput(body, lead.revision), true);
    return c.redirect(`${base(c)}/t/${c.req.param('token')}`, 303);
  });
  app.post('/t/:token/resend', async (c) => {
    await (await inbox(c.env)).resend(c.req.param('token'), 'thread');
    return c.html(
      salesPage(
        'Check your email',
        '<h1>If this conversation is eligible, we’ll email a fresh link.</h1>',
      ),
    );
  });
  app.get('/shop/:handle/export', async (c) => {
    const result = await publicShop(
      c.env.DB,
      c.req.param('handle'),
      c.req.query(),
    );
    return c.body(publicSalesCsv(result.items), 200, {
      ...salesHeaders,
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': 'attachment; filename="selected-domains.csv"',
      ...(result.cursor ? { 'X-Next-Cursor': result.cursor } : {}),
    });
  });
  app.get('/shop/:handle', async (c) => {
    const result = await publicShop(
        c.env.DB,
        c.req.param('handle'),
        c.req.query(),
      ),
      { shop, filters: f, items, cursor } = result;
    const hasFilters = Object.entries(f).some(
      ([key, value]) => key !== 'cursor' && value,
    );
    const values = new URLSearchParams(f),
      exportQuery = new URLSearchParams(f);
    if (cursor) values.set('cursor', cursor);
    return c.html(
      salesPage(
        shop.title,
        `<h1>${e(shop.title)}</h1><p>${e(shop.intro)}</p>
${
  hasFilters || items.length > 1 || cursor || f.cursor
    ? `<form class="shop-search"><label for="q">Find a domain</label><div class="shop-search-row"><input id="q" name="q" value="${e(f.q)}" placeholder="Search names or keywords"><button>Search</button></div>
<details class="shop-filters" ${Object.entries(f).some(([key, value]) => key !== 'q' && key !== 'cursor' && value) ? 'open' : ''}><summary>Advanced filters</summary><div class="shop-filter-grid">
<label for="mode">Buyer action<select id="mode" name="mode"><option value="">All buyer actions</option>${['inquiry', 'offer', 'buy-now', 'external'].map((m) => `<option value="${m}" ${f.mode === m ? 'selected' : ''}>${e(saleModeLabel(m))}</option>`).join('')}</select></label>
<label for="tld">Extension<input id="tld" name="tld" value="${e(f.tld)}" placeholder="e.g. com"></label><label for="category">Category<input id="category" name="category" value="${e(f.category)}" placeholder="e.g. Technology"></label><label for="currency">Price currency<input id="currency" name="currency" maxlength="3" value="${e(f.currency)}" placeholder="e.g. USD"></label><label for="min">Minimum asking amount<input id="min" name="min" inputmode="numeric" value="${e(f.min)}" placeholder="e.g. 1000"></label><label for="max">Maximum asking amount<input id="max" name="max" inputmode="numeric" value="${e(f.max)}" placeholder="e.g. 10000"></label></div><button>Apply filters</button></details></form>`
    : ''
}
<p class="shop-results">${items.length} ${items.length === 1 ? 'domain' : 'domains'} shown${cursor ? ' · More on the next page' : ''}${
          hasFilters
            ? ` · Filters: ${e(
                Object.entries(f)
                  .filter(([key, value]) => key !== 'cursor' && value)
                  .map(
                    ([key, value]) =>
                      `${({ q: 'Search', mode: 'Sales path', tld: 'Extension', category: 'Category', currency: 'Currency', min: 'Minimum', max: 'Maximum' } as Record<string, string>)[key]}: ${key === 'mode' ? saleModeLabel(value) : value}`,
                  )
                  .join(' · '),
              )} · <a href="?">Reset filters</a>`
            : ''
        }</p>
<table class="ledger"><thead><tr><th>Domain</th><th>Price</th><th>Buyer action</th></tr></thead><tbody>${items.map((s) => `<tr><td><a href="${e(publicDomainPath(base(c), s.domain))}">${e(s.displayName)}</a><span class="shop-mobile-mode">${e(saleModeLabel(s.mode))}</span></td><td>${e(salePriceLabel(s.publicPrice))}</td><td>${e(saleModeLabel(s.mode))}</td></tr>`).join('')}</tbody></table>${!items.length ? (hasFilters ? '<p>No matching domains. <a href="?">Clear filters</a> to see all featured names.</p>' : f.cursor ? '<p>You’ve reached the end. <a href="?">Return to the first page</a>.</p>' : '<p>This shop has no featured domains yet.</p>') : ''}${cursor ? `<a class="cta secondary" href="?${e(values.toString())}">Next page</a>` : ''}<p class="note"><a href="${e(base(c))}/shop/${e(shop.handle)}/export?${e(exportQuery.toString())}">Download these results as CSV (up to 100)</a></p>`,
      ),
    );
  });

  return app;
}
function messageSchemaInput(body: Record<string, unknown>, revision: string) {
  return z
    .object({
      direction: z.literal('reply'),
      body: z.string().trim().min(1).max(4000),
      revision: z.string().uuid(),
      idempotencyKey: z.string().uuid(),
    })
    .strict()
    .parse({
      direction: 'reply',
      body: body.body,
      revision,
      idempotencyKey: body.idempotencyKey,
    });
}
