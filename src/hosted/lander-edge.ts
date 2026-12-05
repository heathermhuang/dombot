import {
  agentListingMediaType,
  landerTermsSchema,
} from '../shared/agent-listing';
import { readBoundedUtf8 } from '../shared/bounded-utf8';
import { prefersMarkdown } from './agent-discovery';
import {
  isLanderDiscoveryPath,
  landerDiscovery,
  landerHtml,
  landerLinks,
  landerMarkdown,
} from './lander-discovery';
import {
  previousSalesFormScript,
  previousSalesFormScriptPath,
} from './sales-form-previous';
import { captureInquiryRequest } from '../shared/inquiry-identity';
import {
  preOfferChoiceSalesFormScript,
  preOfferChoiceSalesFormScriptPath,
  salesFormScript,
  salesFormScriptPath,
} from '../shared/sales-form-script';
import { z } from 'zod';
import { canonicalDomain } from '../shared/publication';
import { brandFontPath, brandFontResponse } from '../shared/brand-font';
import {
  PROOF_HEADER,
  signGatewayRequest,
  verifyGatewayRequest,
} from '../shared/gateway-proof';
import { salesPublicPath } from '../shared/sales-admission';
import { workspaceSchema, workspaceService } from './workspaces';
import type { HostBinding } from './sales-hostnames';
import { hostnameClaimsExist, ownsHostname } from './hostname-claims';
import {
  legacySalesFormScript,
  legacySalesFormScriptPath,
} from './sales-form-compat';

/** Public-only SaaS origin. No cookies, account routes, owner keys or registrar credentials. */
export default {
  async fetch(incoming, env) {
    const missing = () =>
      new Response('Sales page unavailable', {
        status: 404,
        headers: {
          'X-Domains-Sales-Edge': 'public-v1',
          'Cache-Control': 'no-store',
          'Referrer-Policy': 'no-referrer',
        },
      });
    const url = new URL(incoming.url);
    if (
      [
        salesFormScriptPath,
        preOfferChoiceSalesFormScriptPath,
        previousSalesFormScriptPath,
        legacySalesFormScriptPath,
      ].includes(url.pathname) &&
      incoming.method === 'GET'
    )
      return new Response(
        url.pathname === salesFormScriptPath
          ? salesFormScript
          : url.pathname === preOfferChoiceSalesFormScriptPath
            ? preOfferChoiceSalesFormScript
            : url.pathname === previousSalesFormScriptPath
              ? previousSalesFormScript
              : legacySalesFormScript,
        {
          headers: {
            'Content-Type': 'text/javascript',
            'Cache-Control': 'public,max-age=3600',
          },
        },
      );
    if (url.pathname === brandFontPath && incoming.method === 'GET')
      return brandFontResponse();
    if (
      env.PORTFOLIO_CUSTOM_HOSTS_ENABLED === 'true' &&
      env.PORTFOLIO_GATEWAY
    ) {
      const portfolio = await env.CONTROL_DB.prepare(
        "SELECT 1 FROM portfolio_hostnames WHERE hostname=? AND status!='detached'",
      )
        .bind(url.hostname)
        .first();
      if (portfolio) {
        if (
          !['GET', 'HEAD'].includes(incoming.method) ||
          (url.pathname !== '/sitemap.xml' &&
            !/^\/(?:c\/[a-z0-9-]+\/?)?$/.test(url.pathname))
        )
          return missing();
        const headers = new Headers();
        // The bridge holds no owner or tenant keys and forwards no caller identity.
        return env.PORTFOLIO_GATEWAY.fetch(
          new Request(url, {
            method: incoming.method,
            headers,
            redirect: 'manual',
          }),
        );
      }
    }
    if (env.SALES_CUSTOM_HOSTS_ENABLED !== 'true') return missing();
    let host;
    try {
      host = canonicalDomain(url.hostname);
    } catch {
      return missing();
    }
    const row = await env.CONTROL_DB.prepare(
      "SELECT h.* FROM sales_hostnames h JOIN workspaces w ON w.id=h.workspace_id WHERE h.hostname=? AND h.status IN ('active','checking-page') AND h.control_expires_at>? AND w.enabled=1 AND NOT EXISTS(SELECT 1 FROM closure_requests c WHERE c.workspace_id=w.id) AND NOT EXISTS(SELECT 1 FROM sales_domain_controls d WHERE d.workspace_id=h.workspace_id AND d.listing_id=h.listing_id AND d.status IN ('lost','recovering'))",
    )
      .bind(host, Date.now())
      .first<HostBinding>();
    if (!row) return missing();
    if (await hostnameClaimsExist(env.CONTROL_DB)) {
      if (
        !(await ownsHostname(
          env.CONTROL_DB,
          host,
          'sales',
          `${row.workspace_id}:${row.listing_id}:${row.epoch}`,
        ))
      )
        return missing();
    }
    if (url.protocol !== 'https:') {
      if (!['GET', 'HEAD'].includes(incoming.method))
        return new Response('HTTPS required', { status: 400 });
      url.protocol = 'https:';
      return Response.redirect(url.toString(), 301);
    }
    const configured = workspaceSchema
      .parse(JSON.parse(env.WORKSPACES))
      .find((w) => w.id === row.workspace_id);
    const key = z
      .record(z.string(), z.string().min(32))
      .parse(JSON.parse(env.SALES_EDGE_KEYS ?? '{}'))[row.workspace_id];
    if (!configured || !key) return missing();
    if (row.status === 'checking-page') {
      const proof = await verifyGatewayRequest(key, row.workspace_id, incoming);
      if (
        incoming.method !== 'GET' ||
        url.pathname !== '/' ||
        proof?.owner !== null ||
        proof.sales?.purpose !== 'sales-public' ||
        proof.sales.epoch !== row.epoch ||
        proof.sales.listing !== row.listing_id ||
        proof.sales.host !== host
      )
        return missing();
    }
    const agentDiscovery =
      env.AGENT_CATALOG_ENABLED === 'true' && row.status === 'active';
    const read = ['GET', 'HEAD'].includes(incoming.method);
    const discoveryFile =
      agentDiscovery && read && isLanderDiscoveryPath(url.pathname);
    const listingRoot = read && url.pathname === '/';
    const markdown =
      agentDiscovery &&
      listingRoot &&
      prefersMarkdown(incoming.headers.get('Accept') ?? undefined);
    // The listing may be an apex with an explicitly configured www alias.
    const readTerms =
      incoming.method === 'GET' &&
      (markdown ||
        (discoveryFile &&
          ['/listing.json', '/llms.txt'].includes(url.pathname)));
    const path =
      listingRoot || discoveryFile
        ? `/d/${row.domain}`
        : url.pathname === '/provider'
          ? `/d/${row.domain}/provider`
          : url.pathname === '/inquiries'
            ? `/d/${row.domain}/inquiries`
            : url.pathname;
    // No arbitrary /d, /sales, login, assets or POST forwarding on customer hosts.
    if (
      !listingRoot &&
      !discoveryFile &&
      !(url.pathname === '/inquiries' && incoming.method === 'POST') &&
      !(
        url.pathname === '/provider' &&
        ['GET', 'HEAD'].includes(incoming.method)
      ) &&
      !/^\/(?:i|t)\/[A-Za-z0-9_-]{43}(?:\/(?:confirm|messages|resend))?$/.test(
        url.pathname,
      )
    )
      return missing();
    if (!salesPublicPath(path, incoming.method)) return missing();
    if (
      incoming.method === 'POST' &&
      incoming.headers.get('origin') !== url.origin
    )
      return new Response('Bad origin', { status: 403 });
    const headers = new Headers(incoming.headers);
    for (const name of [...headers.keys()])
      if (
        /^(?:cookie|authorization|host|x-dombot-|x-forwarded-|forwarded)/i.test(
          name,
        )
      )
        headers.delete(name);
    const discoveryRequest = discoveryFile
      ? new Request(url, { method: incoming.method })
      : null;
    url.pathname = path;
    if (discoveryFile) url.search = '';
    if (readTerms) headers.set('Accept', agentListingMediaType);
    else if (headers.get('Accept') === agentListingMediaType)
      headers.delete('Accept');
    const request = new Request(url, {
      method: readTerms
        ? 'GET'
        : discoveryFile || markdown
          ? 'HEAD'
          : incoming.method,
      headers,
      body: ['GET', 'HEAD'].includes(incoming.method)
        ? undefined
        : incoming.body,
      redirect: 'manual',
    });
    request.headers.set(
      PROOF_HEADER,
      await signGatewayRequest(key, row.workspace_id, null, request, {
        purpose: 'sales-public',
        ...(incoming.method === 'POST' &&
        /\/inquiries$/.test(new URL(incoming.url).pathname)
          ? { inquiryRequest: captureInquiryRequest(incoming) }
          : {}),
        host,
        listing: row.listing_id,
        epoch: row.epoch,
      }),
    );
    const response = await workspaceService(env, configured.binding).fetch(
      request,
    );
    const revision = response.headers.get('X-Domains-Sales-Revision');
    const published = response.ok && revision !== null;
    let terms = null;
    if (
      readTerms &&
      published &&
      response.headers.get('Content-Type')?.split(';', 1)[0].trim() ===
        agentListingMediaType
    ) {
      try {
        const parsed = landerTermsSchema.safeParse(
          JSON.parse(await readBoundedUtf8(response.body, 16_384)),
        );
        if (
          parsed.success &&
          parsed.data.domain === row.domain &&
          parsed.data.revision === revision
        )
          terms = parsed.data;
      } catch {
        // A malformed or mixed-version projection cannot supply sale terms.
      }
    } else if (readTerms && published) {
      // Previous tenant versions may still return HTML during rollout.
      await response.body?.cancel().catch(() => {});
    }
    if (discoveryRequest) {
      if (!published) return missing();
      return landerDiscovery(
        discoveryRequest,
        row.domain,
        env.PORTFOLIO_GATEWAY,
        terms,
      );
    }
    const out = new Headers(response.headers);
    out.delete('set-cookie');
    out.set('Cache-Control', 'no-store, no-transform');
    out.set('Referrer-Policy', 'same-origin');
    if (agentDiscovery && listingRoot) out.append('Vary', 'Accept');
    if (agentDiscovery && listingRoot && published) {
      const origin = url.origin;
      out.append('Link', landerLinks(origin));
      out.delete('X-Robots-Tag');
      if (markdown) {
        out.set('Content-Type', 'text/markdown; charset=utf-8');
        out.delete('Content-Length');
        return new Response(
          incoming.method === 'HEAD'
            ? null
            : landerMarkdown(origin, row.domain, terms),
          { headers: out },
        );
      }
      if (
        incoming.method === 'GET' &&
        out.get('Content-Type')?.startsWith('text/html')
      ) {
        out.delete('Content-Length');
        return landerHtml(
          new Response(response.body, {
            status: response.status,
            headers: out,
          }),
          origin,
        );
      }
    }
    return new Response(response.body, {
      status: response.status,
      headers: out,
    });
  },
} satisfies ExportedHandler<HostedEnv>;
