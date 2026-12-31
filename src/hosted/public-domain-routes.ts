import { isPublicSiteAsset } from '../shared/public-publishing-links';
import { page } from './views';
import { captureInquiryRequest } from '../shared/inquiry-identity';
import { PublicDomainDirectory } from './public-domain-directory';
import { z } from 'zod';
import { canonicalDomain } from '../shared/publication';
import { PROOF_HEADER, signGatewayRequest } from '../shared/gateway-proof';
import { workspaceFor, workspaceKey, workspaceService } from './workspaces';
import { Accounts } from './accounts';
import { noIndexListingDomains } from './listing-discovery-policy';

const headers = {
  'Cache-Control': 'no-store',
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'X-Robots-Tag': 'noindex, nofollow',
};
const eligibility = z
  .object({
    revision: z.string().uuid().nullable(),
    listing: z.string().uuid().nullable(),
  })
  .strict();

// Search engines treat Product markup as a rich-result candidate. Inquiry pages
// and negotiable terms have no fixed offer to support that search presentation.
function listingSearchSchema(html: string, domain: string): string {
  return html.replace(
    /<script type="application\/ld\+json">([^<]+)<\/script>/g,
    (tag, source: string) => {
      try {
        const data = JSON.parse(source);
        if (
          data['@type'] !== 'Product' ||
          data.name !== domain ||
          data['@id'] !== data.url + '#domain-name' ||
          data.offers
        )
          return tag;
        const page = {
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: data.name,
          url: data.url,
          description: data.description,
          about: { '@type': 'Thing', '@id': data['@id'], name: data.name },
        };
        return `<script type="application/ld+json">${JSON.stringify(page).replace(/</g, '\\u003c')}</script>`;
      } catch {
        return tag;
      }
    },
  );
}

/** Constant-fleet-cost locator lookup followed by the selected tenant eligibility read. */
export async function publicDomainRequest(
  request: Request,
  env: HostedEnv,
  inquiryMetadata?: ReturnType<typeof captureInquiryRequest>,
): Promise<Response | null> {
  if (!env.CANONICAL_ORIGIN) return null;
  const incoming = new URL(request.url);
  if (incoming.origin !== new URL(env.CANONICAL_ORIGIN).origin) return null;
  if (isPublicSiteAsset(incoming.pathname)) return null;
  const legacy = incoming.pathname.match(
    /^\/w\/([a-f0-9-]{36})\/d\/([^/]+)(\/(?:inquiries|provider))?\/?$/,
  );
  const short = incoming.pathname.match(
    /^\/([^/]+\.[^/]+)(\/(?:inquiries|provider))?\/?$/,
  );
  if (!legacy && !short) return null;
  const raw = legacy?.[2] ?? short![1];
  const suffix = legacy?.[3] ?? short?.[2] ?? '';
  const inquiry = suffix === '/inquiries';
  function unavailable(status = 404) {
    const title =
      status === 503
        ? 'Domain page temporarily unavailable'
        : 'Domain page unavailable';
    if (
      request.method === 'GET' &&
      request.headers.get('Accept')?.includes('text/html')
    ) {
      const content =
        status === 503
          ? '<p>We couldn’t check this page. Try again in a few minutes.</p>'
          : '<p>There is no public listing available here. Check the spelling or look up another domain.</p>';
      return new Response(
        page(
          title,
          '<h1>' +
            title +
            '</h1>' +
            content +
            '<p><a href="/help/find-a-domain">Look up a domain</a></p>',
          undefined,
          { href: '/help', label: 'Buyer help' },
        ),
        {
          status,
          headers: { ...headers, 'Content-Type': 'text/html; charset=utf-8' },
        },
      );
    }
    return new Response(request.method === 'HEAD' ? null : title, {
      status,
      headers,
    });
  }
  let domain: string;
  try {
    domain = canonicalDomain(decodeURIComponent(raw));
  } catch {
    return unavailable();
  }
  if (
    !['GET', 'HEAD'].includes(request.method) &&
    !(request.method === 'POST' && inquiry)
  )
    return new Response('Method not allowed', { status: 405, headers });
  const formLink =
    inquiry &&
    ['GET', 'HEAD'].includes(request.method) &&
    request.headers.get('accept')?.includes('text/html');
  if (inquiry && request.method !== 'POST' && !formLink) return unavailable();
  if (
    request.method === 'POST' &&
    request.headers.get('origin') !== incoming.origin
  )
    return new Response(
      'Open the listing on this site to send a new inquiry. Cross-site submissions are blocked.',
      { status: 403, headers },
    );

  try {
    if (
      !(await new Accounts(env.CONTROL_DB, env.AUTH_PEPPER).rateLimit(
        `public-domain:${request.headers.get('cf-connecting-ip') ?? 'local'}`,
        300,
      ))
    )
      return new Response('Too many requests. Try again later.', {
        status: 429,
        headers,
      });
    const directory = new PublicDomainDirectory(env.CONTROL_DB);
    const route = await directory.get(domain);
    // Explicit release bridge only: preserve the old qualified tenant path
    // until its directory row exists. Known holds/tombstones never fall back.
    if (!route && legacy && env.PUBLIC_DOMAIN_DIRECTORY_READY === 'false')
      return null;
    if (!route || route.state === 'tombstone') return unavailable();
    if (route.state === 'hold') return unavailable(409);
    const id = route.workspace_id;
    if (legacy && id !== legacy[1]) return unavailable();
    const admitted = await env.CONTROL_DB.prepare(
      `SELECT 1 FROM workspaces w WHERE w.id=? AND w.enabled=1
      AND NOT EXISTS(SELECT 1 FROM closure_requests c WHERE c.workspace_id=w.id)
      AND NOT EXISTS(SELECT 1 FROM sales_domain_controls s WHERE s.workspace_id=w.id AND s.domain=? AND s.status IN ('lost','recovering'))`,
    )
      .bind(id, domain)
      .first();
    if (!admitted) return unavailable();
    const selected = await workspaceFor(env, id);
    if (!selected) return unavailable(503);
    const probeUrl = new URL(
      '/platform-internal/public-domain',
      env.CANONICAL_ORIGIN,
    );
    probeUrl.searchParams.set('domain', domain);
    const probe = new Request(probeUrl, { signal: AbortSignal.timeout(5000) });
    probe.headers.set(
      PROOF_HEADER,
      await signGatewayRequest(await workspaceKey(env, id), id, null, probe),
    );
    const checked = await workspaceService(env, selected.binding).fetch(probe);
    if (!checked.ok) {
      await checked.body?.cancel();
      return unavailable(503);
    }
    const result = eligibility.parse(await checked.json());
    // A missing eligible revision can reflect expired control awaiting a fresh
    // observation. Deny this request without permanently withdrawing the route.
    if (
      result.revision !== route.revision ||
      result.listing !== route.listing_id
    )
      return unavailable();
    if (formLink)
      return new Response(null, {
        status: 303,
        headers: {
          ...headers,
          Location: '/' + domain + '#inquiry-confirmation',
        },
      });
    await directory.settle(route, result.revision);
    const canonicalPath = `/${domain}${suffix}`;
    if (legacy || incoming.pathname !== canonicalPath)
      return new Response(null, {
        status: 308,
        headers: { ...headers, Location: canonicalPath + incoming.search },
      });

    const workspace = await workspaceFor(env, id);
    if (!workspace) return unavailable(503);
    const url = new URL(incoming);
    url.pathname = `/d/${domain}${suffix}`;
    const forwardedHeaders = new Headers(request.headers);
    for (const name of [...forwardedHeaders.keys()])
      if (
        /^(?:cookie$|authorization$|host$|x-dombot-|x-forwarded-|forwarded$)/i.test(
          name,
        )
      )
        forwardedHeaders.delete(name);
    const forwarded = new Request(new Request(url, request), {
      headers: forwardedHeaders,
      redirect: 'manual',
    });
    forwarded.headers.set(
      PROOF_HEADER,
      await signGatewayRequest(
        await workspaceKey(env, id),
        id,
        null,
        forwarded,
        {
          purpose: 'sales-public',
          ...(request.method === 'POST' &&
          /\/inquiries$/.test(new URL(request.url).pathname)
            ? {
                inquiryRequest:
                  inquiryMetadata ?? captureInquiryRequest(request),
              }
            : {}),
          host: incoming.hostname,
          listing: null,
          epoch: 0,
        },
      ),
    );
    const response = await workspaceService(env, workspace.binding).fetch(
      forwarded,
    );
    const current = await directory.get(domain);
    if (
      !current ||
      current.generation !== route.generation ||
      current.state !== 'active'
    ) {
      await response.body?.cancel();
      return unavailable();
    }
    const outgoing = new Headers(response.headers);
    outgoing.delete('set-cookie');
    outgoing.set('Cache-Control', 'no-store');
    // Only the qualified listing document is discoverable. Keep the policy on
    // receipts, failures, referral variants, and provider handoffs.
    const listingPage =
      !suffix &&
      ['GET', 'HEAD'].includes(request.method) &&
      response.status === 200 &&
      outgoing.get('Content-Type')?.startsWith('text/html') &&
      outgoing.get('X-Domains-Sales-Revision') === route.revision;
    if (
      listingPage &&
      !incoming.searchParams.has('referral') &&
      !noIndexListingDomains(env.PUBLIC_LISTING_NOINDEX_DOMAINS).includes(
        domain,
      )
    )
      outgoing.delete('X-Robots-Tag');
    let body: BodyInit | null = response.body;
    if (request.method === 'HEAD') {
      await response.body?.cancel();
      body = null;
    } else if (listingPage && body) {
      // Qualified tenant listing HTML comes from the bounded listing renderer.
      body = listingSearchSchema(await response.text(), domain);
      outgoing.delete('Content-Length');
    }
    return new Response(body, { status: response.status, headers: outgoing });
  } catch {
    return unavailable(503);
  }
}
