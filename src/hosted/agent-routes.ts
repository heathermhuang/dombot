import { scanTarget } from '../agent-readiness/scan-budget';
import { Accounts } from './accounts';
import { landingCountPath } from './landing-counts';
import { agentListingSummary } from '../shared/agent-listing';
import {
  catalogInstructions,
  catalogMcpInfo,
  catalogMcpPath,
} from './agent-discovery';
import { jsonToolResult } from '../shared/mcp-json';
import {
  readSaleSignal,
  saleSignalDomain,
} from '../agent-readiness/sale-signal';
import {
  agentConnectPage,
  agentConnectPath,
  agentCopyScript,
  agentCopyScriptPath,
  agentOpenApiPath,
} from './agent-connect';
import { partnerListings } from './agent-referrals';
import { agentOpenApi } from './agent-openapi';
import { browserCatalog, browserCatalogPath } from './browser-catalog';
import { a2aPath, answerCatalogMessage } from './agent-a2a';
import { readBoundedUtf8 } from '../shared/bounded-utf8';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js';
import {
  buyerDetailsSchema,
  captureInquiryRequest,
} from '../shared/inquiry-identity';
import { saleDomainSchema, saleMoneySchema } from '../shared/hosted-sales';
import { publicDomainRequest } from './public-domain-routes';
import {
  agentAdmission,
  AgentCursorError,
  agentCatalogEnabled,
  agentSource,
  readAgentListing,
  recordAgentEvent,
  searchAgentListings,
  type LiveAgentListing,
} from './agent-catalog';
import {
  agentSearchSchema,
  catalogHeaders,
  type AgentSearch,
} from './agent-projection';

const readHeaders = { ...catalogHeaders, 'Access-Control-Allow-Origin': '*' };
const error = (status: number, message: string) =>
  Response.json({ error: message }, { status, headers: catalogHeaders });

const offerBase = {
  observedRevision: z.string().uuid(),
  idempotencyKey: z.string().uuid(),
  name: z.string().trim().min(1).max(100),
  email: z.string().trim().email().max(254),
  buyerDetails: buyerDetailsSchema.optional(),
  turnstileToken: z.string().min(1).max(2048),
};
const submission = z.discriminatedUnion('intent', [
  z
    .object({
      ...offerBase,
      intent: z.literal('offer'),
      offer: saleMoneySchema,
      message: z.string().trim().max(3800).default(''),
    })
    .strict(),
  z
    .object({
      ...offerBase,
      intent: z.literal('broker'),
      budget: saleMoneySchema,
      message: z.string().trim().min(10).max(3800),
    })
    .strict(),
]);

function track(
  context: {
    readonly executionCtx: { waitUntil(promise: Promise<unknown>): void };
  },
  promise: Promise<unknown>,
) {
  const done = promise.catch(() => {
    console.warn('Agent catalog activity could not be recorded');
  });
  try {
    context.executionCtx.waitUntil(done);
  } catch {
    return done;
  }
}

async function search(
  env: HostedEnv,
  filter: AgentSearch,
  source: string,
  context: {
    readonly executionCtx: { waitUntil(promise: Promise<unknown>): void };
  },
) {
  const result = await searchAgentListings(env, filter);
  await track(
    context,
    recordAgentEvent(env, result.matches, 'query', source, filter.q),
  );
  return {
    listings: result.matches.map((match) => match.listing),
    nextCursor: result.nextCursor,
    partial: result.partial,
  };
}

const browserHeaders = {
  ...catalogHeaders,
  'Cache-Control': 'no-store, no-transform',
};
export const agentRoutes = new Hono<{ Bindings: HostedEnv }>();
for (const path of [
  '/api/agent',
  '/api/agent/*',
  catalogMcpPath,
  agentConnectPath,
  agentCopyScriptPath,
  browserCatalogPath,
]) {
  agentRoutes.use(path, async (c, next) => {
    const browse = c.req.path === browserCatalogPath;
    if (!agentCatalogEnabled(c.env))
      return browse
        ? c.html(
            browserCatalog({}, undefined, 'The catalog is unavailable.'),
            404,
            browserHeaders,
          )
        : error(404, 'Catalog unavailable.');
    if (new URL(c.req.url).origin !== c.env.CANONICAL_ORIGIN)
      return error(421, 'Use the canonical service origin.');
    if (
      !(await agentAdmission(
        c.env,
        c.req.raw,
        browse
          ? 'browse'
          : c.req.method === 'POST' && c.req.path.endsWith('/inquiries')
            ? 'submit'
            : 'read',
      ))
    )
      return browse
        ? c.html(
            browserCatalog(
              {},
              undefined,
              'Too many searches. Wait and try again.',
            ),
            429,
            browserHeaders,
          )
        : error(429, 'Rate limit reached. Try again later.');
    await next();
  });
}
agentRoutes.onError((problem) =>
  problem instanceof AgentCursorError
    ? error(400, 'Start the search again with the current filters.')
    : error(503, 'The catalog is temporarily unavailable.'),
);

agentRoutes.get(agentConnectPath, (c) =>
  c.html(agentConnectPage(c.env.CANONICAL_ORIGIN!), 200, {
    'Cache-Control': 'no-store, no-transform',
  }),
);
agentRoutes.get(agentCopyScriptPath, (c) =>
  c.body(agentCopyScript, 200, {
    'Content-Type': 'text/javascript; charset=utf-8',
  }),
);
agentRoutes.get(agentOpenApiPath, (c) =>
  c.json(agentOpenApi(c.env.CANONICAL_ORIGIN!), 200, readHeaders),
);

agentRoutes.get(browserCatalogPath + '/', (c) =>
  c.redirect(browserCatalogPath + new URL(c.req.url).search, 308),
);
agentRoutes.get(browserCatalogPath, async (c) => {
  const { q, currency, minPrice, maxPrice, cursor } = c.req.query();
  const parsed = agentSearchSchema.safeParse({
    q,
    currency: currency?.trim() || undefined,
    minPrice: minPrice?.trim() || undefined,
    maxPrice: maxPrice?.trim() || undefined,
    cursor,
  });
  const filters = {
    q: q?.slice(0, 120),
    currency: currency?.slice(0, 3),
    minPrice: minPrice?.slice(0, 17),
    maxPrice: maxPrice?.slice(0, 17),
  };
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    const field = issue.path[0];
    const message =
      field === 'minPrice' || field === 'maxPrice'
        ? 'Enter a price using digits and a decimal point.'
        : field === 'currency'
          ? 'Choose a currency from the list.'
          : field === 'q'
            ? 'Use 120 characters or fewer in your search.'
            : issue.path.length
              ? 'Start the search again with the current filters.'
              : issue.message;
    return c.html(
      browserCatalog(filters, undefined, message),
      400,
      browserHeaders,
    );
  }
  try {
    const { matches, nextCursor, partial } = await searchAgentListings(
      c.env,
      parsed.data,
    );
    return c.html(
      browserCatalog(filters, {
        listings: matches.map((match) => match.listing),
        nextCursor,
        partial,
      }),
      200,
      browserHeaders,
    );
  } catch (error) {
    return error instanceof AgentCursorError
      ? c.html(
          browserCatalog(
            filters,
            undefined,
            'This page link expired or no longer matches your filters. Search again to start at the first page.',
          ),
          400,
          browserHeaders,
        )
      : c.html(
          browserCatalog(
            filters,
            undefined,
            'The catalog is temporarily unavailable. Try again shortly.',
          ),
          503,
          browserHeaders,
        );
  }
});

agentRoutes.get('/api/agent', (c) =>
  c.json(
    {
      search: {
        method: 'GET',
        path: '/api/agent/listings',
        parameters: {
          q: 'Business type or keywords. Optional.',
          currency: 'ISO currency. Required for price filters.',
          minPrice: 'Minimum asking amount as a decimal string.',
          maxPrice: 'Maximum asking amount as a decimal string.',
          cursor:
            'Pass nextCursor from the preceding search with the same filters.',
          limit: 'Between 1 and 20. Default 10.',
        },
      },
      listing: { method: 'GET', path: '/api/agent/listings/{domain}' },
      saleSignal: {
        method: 'GET',
        url: 'https://scan.domains.domains/api/for-sale',
        parameters: { domain: 'One exact public domain name.' },
        source: 'Public DNS. Published amounts are indicative.',
      },
      mcp: { transport: 'streamable-http', path: catalogMcpPath },
      connect: agentConnectPath,
      openapi: agentOpenApiPath,
      inquiry: {
        method: 'POST',
        path: '/api/agent/listings/{domain}/inquiries',
        contentType: 'application/json',
        commonFields: {
          observedRevision: 'Current listing revision UUID',
          idempotencyKey: 'UUID for retrying the same submission',
          name: 'Buyer name',
          email: 'Buyer email for confirmation',
          buyerDetails:
            'Optional company, companyWebsite, profileUrl, inquiryRole',
          turnstileToken:
            'Token from a buyer-completed security check on the listing',
        },
        variants: {
          offer: {
            intent: 'offer',
            offer: '{ amount, currency }',
            message: 'Optional',
          },
          broker: {
            intent: 'broker',
            budget: '{ amount, currency }',
            message: 'Qualified buyer brief',
          },
        },
        handoff:
          'Use the published browserUrl for human-assisted submission. A submission starts email verification and seller review.',
      },
      activity:
        'Listing recipients can see bounded search terms, timestamps and client-reported product names for the last 30 days.',
      freshness:
        'lastVerified records the seller-approved publication time. Prices are withheld after 30 days or earlier source expiry.',
    },
    200,
    readHeaders,
  ),
);

agentRoutes.get('/api/agent/referrals', (c) =>
  partnerListings(c.env, c.req.raw),
);

// Reuse live publication checks without recording homepage visits as buyer searches.
// Cache only anonymous, complete pages so repeated visitors share the tenant reads.
agentRoutes.get(landingCountPath, async (c) => {
  const cursor = c.req.query('cursor') ?? '';
  const filter = agentSearchSchema.safeParse({ cursor, limit: 20 });
  if (!filter.success) return error(400, 'Invalid catalog cursor.');
  const key = new URL(landingCountPath, c.env.CANONICAL_ORIGIN);
  if (cursor) key.searchParams.set('cursor', cursor);
  const cache = typeof caches === 'undefined' ? undefined : caches.default;
  const cached = await cache?.match(key.href);
  if (cached) return cached;
  const page = await searchAgentListings(c.env, filter.data);
  if (page.partial)
    return error(503, 'Published count temporarily unavailable.');
  const response = Response.json(
    { count: page.matches.length, nextCursor: page.nextCursor },
    {
      headers: { 'Cache-Control': 'public, max-age=60' },
    },
  );
  if (cache) await cache.put(key.href, response.clone());
  return response;
});

agentRoutes.get('/api/agent/listings', async (c) => {
  const parsed = agentSearchSchema.safeParse(c.req.query());
  if (!parsed.success) return error(400, parsed.error.issues[0].message);
  return c.json(
    await search(c.env, parsed.data, agentSource(c.req.raw, 'API'), c),
    200,
    readHeaders,
  );
});
agentRoutes.get('/api/agent/listings/:domain', async (c) => {
  const domain = saleDomainSchema.safeParse(c.req.param('domain'));
  if (!domain.success) return error(404, 'Listing unavailable.');
  const live = await readAgentListing(c.env, domain.data);
  if (!live) return error(404, 'Listing unavailable.');
  if (c.req.method === 'GET')
    await track(
      c,
      recordAgentEvent(c.env, [live], 'price', agentSource(c.req.raw, 'API')),
    );
  return c.json(live.listing, 200, readHeaders);
});
// A link preview or browser GET must never spend the buyer submission quota.
agentRoutes.get('/api/agent/listings/:domain/inquiries', async (c) => {
  const domain = saleDomainSchema.safeParse(c.req.param('domain'));
  if (!domain.success) return error(404, 'Listing unavailable.');
  const live = await readAgentListing(c.env, domain.data);
  const route = live?.listing.route;
  if (!route || route.type === 'provider-handoff')
    return error(404, 'Listing unavailable.');
  if (c.req.header('Accept')?.includes('text/html'))
    return new Response(null, {
      status: 303,
      headers: {
        ...readHeaders,
        Location: route.browserUrl + '#inquiry-confirmation',
        'Referrer-Policy': 'no-referrer',
      },
    });
  return c.json(
    {
      browserUrl: route.browserUrl,
      method: 'POST',
      buyerVerificationRequired: true,
    },
    200,
    readHeaders,
  );
});
agentRoutes.get('/api/agent/listings/:domain/provider', async (c) => {
  const domain = saleDomainSchema.safeParse(c.req.param('domain'));
  if (!domain.success) return error(404, 'Listing unavailable.');
  const live = await readAgentListing(c.env, domain.data);
  if (live?.listing.route?.type !== 'provider-handoff')
    return error(404, 'Provider handoff unavailable.');
  if (c.req.method === 'GET')
    await track(
      c,
      recordAgentEvent(
        c.env,
        [live],
        'provider',
        agentSource(c.req.raw, 'API'),
      ),
    );
  return new Response(null, {
    status: 303,
    headers: {
      ...catalogHeaders,
      Location: live.listing.urls.listing,
    },
  });
});

agentRoutes.post(
  '/api/agent/listings/:domain/inquiries',
  bodyLimit({ maxSize: 16384 }),
  async (c) => {
    const request = c.req.raw;
    const origin = new URL(request.url).origin;
    if (request.headers.get('Origin') !== origin)
      return error(403, 'Use the published browser handoff.');
    if (
      !/^application\/json(?:;|$)/i.test(
        request.headers.get('Content-Type') ?? '',
      )
    )
      return error(415, 'Send application/json.');
    const domain = saleDomainSchema.safeParse(c.req.param('domain'));
    if (!domain.success) return error(404, 'Listing unavailable.');
    const parsed = submission.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success)
      return error(400, 'Check the buyer details, terms and security token.');
    const input = parsed.data;
    const live = await readAgentListing(c.env, domain.data);
    const route = live?.listing.route;
    if (
      !live ||
      route?.type !== (input.intent === 'offer' ? 'offer' : 'broker-brief')
    )
      return error(404, 'This submission route is unavailable.');
    if (live.listing.revision !== input.observedRevision)
      return error(409, 'Read and review the latest terms before submitting.');
    const {
      observedRevision,
      idempotencyKey,
      name,
      email,
      buyerDetails,
      turnstileToken,
    } = input;
    const headers = new Headers(request.headers);
    for (const name of ['Content-Length', 'Cookie', 'Authorization'])
      headers.delete(name);
    const forwarded = new Request(
      new URL('/' + domain.data + '/inquiries', origin),
      {
        method: 'POST',
        headers,
        body: JSON.stringify({
          observedRevision,
          idempotencyKey,
          name,
          email,
          buyerDetails,
          turnstileToken,
          website: '',
          offer: input.intent === 'offer' ? input.offer : null,
          message:
            input.intent === 'broker'
              ? `Buyer budget: ${input.budget.amount} ${input.budget.currency}\n\n${input.message}`
              : input.message,
        }),
      },
    );
    const response = await publicDomainRequest(
      forwarded,
      c.env,
      captureInquiryRequest(request),
    );
    if (!response) return error(503, 'Inquiry intake unavailable.');
    if (response.status === 409) {
      await response.body?.cancel();
      return error(409, 'Read and review the latest terms before submitting.');
    }
    if (response.status === 202) {
      const receipt = z.object({ id: z.string().uuid() }).safeParse(
        await response
          .clone()
          .json()
          .catch(() => null),
      );
      if (receipt.success)
        await track(
          c,
          recordAgentEvent(
            c.env,
            [live],
            input.intent,
            agentSource(request, 'API'),
            '',
            receipt.data.id,
          ),
        );
    }
    return response;
  },
);

agentRoutes.post(a2aPath, bodyLimit({ maxSize: 16384 }), (c) =>
  answerCatalogMessage(c.req.raw, (query) =>
    search(c.env, query, agentSource(c.req.raw, 'API'), c),
  ),
);

agentRoutes.post(catalogMcpPath, bodyLimit({ maxSize: 16384 }), async (c) => {
  if (
    c.req.header('Origin') &&
    c.req.header('Origin') !== new URL(c.req.url).origin
  )
    return error(403, 'Origin is unavailable.');
  const payload: unknown = await c.req.json().catch(() => null);
  if (!payload || Array.isArray(payload) || typeof payload !== 'object')
    return Response.json(
      {
        jsonrpc: '2.0',
        id: null,
        error: { code: -32600, message: 'Invalid Request' },
      },
      { status: 400, headers: catalogHeaders },
    );
  const source = agentSource(c.req.raw, 'MCP');
  const server = new McpServer(catalogMcpInfo, {
    instructions: catalogInstructions,
  });
  const readOnly = {
    readOnlyHint: true,
    destructiveHint: false,
    openWorldHint: true,
  };
  server.registerTool(
    'domain_search',
    {
      description:
        'Find currently eligible published domains by business type, keywords or currency and asking price.',
      inputSchema: {
        query: z.string().max(120).optional(),
        currency: z.string().optional(),
        minPrice: z.string().optional(),
        maxPrice: z.string().optional(),
        cursor: z.string().optional(),
        limit: z.number().int().optional(),
      },
      annotations: readOnly,
    },
    async ({ query, ...fields }) => {
      const parsed = agentSearchSchema.safeParse({ ...fields, q: query });
      if (!parsed.success)
        return {
          ...jsonToolResult({ error: parsed.error.issues[0].message }, 0),
          isError: true,
        };
      return jsonToolResult(await search(c.env, parsed.data, source, c), 0);
    },
  );
  server.registerTool(
    'domain_price',
    {
      description:
        'Check a published domain’s latest asking price, terms, confirmation time and buyer handoff route.',
      inputSchema: { domain: saleDomainSchema },
      annotations: readOnly,
    },
    async ({ domain }) => {
      const live = await readAgentListing(c.env, domain);
      if (!live)
        return {
          ...jsonToolResult({ error: 'Listing unavailable.' }, 0),
          isError: true,
        };
      await track(c, recordAgentEvent(c.env, [live], 'price', source));
      return jsonToolResult(live.listing, 0);
    },
  );
  server.registerTool(
    'domain_sale_signal',
    {
      description:
        'Look up public DNS sale intent for one exact domain. Results include observed contact routes and indicative prices from DNS.',
      inputSchema: { domain: z.string().trim().min(1).max(253) },
      annotations: readOnly,
    },
    async ({ domain }) => {
      let canonical: string;
      try {
        canonical = saleSignalDomain(domain);
      } catch {
        return {
          ...jsonToolResult({ error: 'Enter a public domain name.' }, 0),
          isError: true,
        };
      }
      // The public catalog has its own control database and performs one
      // DNS request per call. Bound new keys before reserving the target.
      const limits = new Accounts(c.env.CONTROL_DB, c.env.AUTH_PEPPER);
      if (
        !(await limits.rateLimit('agent-catalog:dns:global', 600)) ||
        !(await limits.rateLimit(
          'agent-catalog:dns:target:' + scanTarget(canonical),
          12,
        ))
      ) {
        return {
          ...jsonToolResult(
            { error: 'DNS lookup limit reached. Try again later.' },
            0,
          ),
          isError: true,
        };
      }
      const { dns, ...result } = await readSaleSignal(canonical);
      return jsonToolResult(
        {
          ...result,
          dns: {
            name: dns.name,
            dnssecAuthenticated: dns.dnssecAuthenticated,
            ttl: dns.ttl,
            ignoredContent: dns.ignoredContent,
          },
        },
        0,
      );
    },
  );
  const transport = new WebStandardStreamableHTTPServerTransport({
    enableJsonResponse: true,
  });
  await server.connect(transport);
  try {
    const response = await transport.handleRequest(c.req.raw, {
      parsedBody: payload,
    });
    response.headers.set('Cache-Control', 'no-store');
    return response;
  } finally {
    await server.close();
  }
});
agentRoutes.get(
  catalogMcpPath,
  () =>
    new Response(null, {
      status: 405,
      headers: { ...catalogHeaders, Allow: 'POST' },
    }),
);
agentRoutes.delete(
  catalogMcpPath,
  () =>
    new Response(null, {
      status: 405,
      headers: { ...catalogHeaders, Allow: 'POST' },
    }),
);

export function agentListingMarkdown(listing: LiveAgentListing['listing']) {
  return [
    '# ' + listing.domain,
    '',
    '> Public domain listing with seller-approved terms.',
    '',
    agentListingSummary(listing, listing.urls.listing),
    '## Discovery',
    '- [Current listing JSON](' + listing.urls.detail + ')',
    '- [Buyer page](' + listing.urls.listing + ')',
    '- [Public MCP catalog](' + listing.urls.mcp + ')',
    '',
  ].join('\n');
}

export async function agentDiscovery(
  request: Request,
  env: HostedEnv,
  domain: string,
) {
  const parsed = saleDomainSchema.safeParse(domain);
  if (
    !agentCatalogEnabled(env) ||
    !parsed.success ||
    new URL(request.url).origin !== env.CANONICAL_ORIGIN
  )
    return error(404, 'Listing unavailable.');
  if (!(await agentAdmission(env, request, 'read')))
    return error(429, 'Rate limit reached.');
  const live = await readAgentListing(env, parsed.data);
  if (!live) return error(404, 'Listing unavailable.');
  const { listing } = live;
  return new Response(
    request.method === 'HEAD' ? null : agentListingMarkdown(listing),
    {
      headers: { ...readHeaders, 'Content-Type': 'text/plain; charset=utf-8' },
    },
  );
}

/** Link the human-assisted offer to the Sales receipt without storing form values. */
export async function trackBrowserOffer(
  env: HostedEnv,
  request: Request,
  response: Response,
) {
  const url = new URL(request.url);
  const domain = saleDomainSchema.safeParse(url.pathname.split('/')[1]);
  if (!domain.success || response.status !== 202) return;
  const [form, body] = await Promise.all([
    request.formData(),
    readBoundedUtf8(response.body, 65536),
  ]);
  const revision = form.get('observedRevision');
  if (form.get('intent') !== 'offer' || typeof revision !== 'string') return;
  const receipt = body.match(
    /<p class="receipt">Inquiry reference: ([a-f0-9-]{36})<\/p>/i,
  )?.[1];
  const id = z.string().uuid().safeParse(receipt);
  if (!id.success) return;
  const live = await readAgentListing(env, domain.data);
  if (
    !live ||
    live.listing.revision !== revision ||
    live.listing.terms !== 'make-offer'
  )
    return;
  await recordAgentEvent(env, [live], 'offer', 'Browser handoff', '', id.data);
}
