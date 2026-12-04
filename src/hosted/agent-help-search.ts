import { readBoundedUtf8 } from '../shared/bounded-utf8';
import { escapeHtml } from '../shared/html-escape';
import { buyerHelpPath, buyerHelpPaths } from './buyer-help';

export const agentHelpSearchPath = '/.well-known/search';
const dailyQueryLimit = 25;
const dayMs = 86_400_000;
const queryBytes = 1024;
// A JSON Unicode escape can use six wire bytes for one decoded ASCII byte.
const jsonBodyBytes = queryBytes * 6 + 128;

export const helpSearchAvailable = (env: HostedEnv, origin: string) =>
  env.AGENT_HELP_SEARCH_ENABLED === 'true' &&
  !!env.AGENT_HELP_SEARCH &&
  origin === env.CANONICAL_ORIGIN;

export function addHelpSearchDiscovery(
  html: string,
  env: HostedEnv,
  origin: string,
) {
  if (!helpSearchAvailable(env, origin)) return html;
  return html.replace(
    '</head>',
    `<meta name="agent:instructions" content="Search public buyer help. For available listings and current asking prices, use domain_search and domain_price in the public MCP catalog or follow /api/agent."><meta name="agent:endpoint" content="${escapeHtml(origin)}${agentHelpSearchPath}?q={query}"><meta name="agent:method" content="GET"><meta name="agent:documentation" content="https://developers.cloudflare.com/ai-search/how-to/search-for-agents/#search-your-content"></head>`,
  );
}

async function readQuery(request: Request, url: URL): Promise<unknown> {
  if (request.method === 'GET') return url.searchParams.get('q');
  const contentType = request.headers
    .get('Content-Type')
    ?.split(';')[0]
    .trim()
    .toLowerCase();
  if (contentType !== 'text/plain' && contentType !== 'application/json')
    return null;
  const body = await readBoundedUtf8(
    request.body,
    contentType === 'application/json' ? jsonBodyBytes : queryBytes,
  );
  return contentType === 'application/json' ? JSON.parse(body)?.q : body;
}

export async function agentHelpSearch(
  request: Request,
  env: HostedEnv,
): Promise<Response> {
  const url = new URL(request.url);
  const headers = new Headers({
    'Content-Type': 'text/markdown; charset=utf-8',
    'Cache-Control': 'no-store',
    'Accept-Query': 'text/plain, application/json',
    'Access-Control-Expose-Headers': 'Accept-Query',
    'Access-Control-Allow-Origin': '*',
  });
  if (
    env.AGENT_HELP_SEARCH_ENABLED !== 'true' ||
    !env.AGENT_HELP_SEARCH ||
    url.origin !== env.CANONICAL_ORIGIN
  )
    return new Response('Help search is unavailable.\n', {
      status: 404,
      headers,
    });
  if (request.method !== 'GET' && request.method !== 'QUERY') {
    headers.set('Allow', 'GET, QUERY');
    return new Response('Use GET or QUERY.\n', { status: 405, headers });
  }

  const input = await readQuery(request, url).catch(() => null);
  const query = typeof input === 'string' ? input.trim() : '';
  if (!query || new TextEncoder().encode(query).length > queryBytes)
    return new Response('Provide a query of up to 1024 UTF-8 bytes.\n', {
      status: 400,
      headers,
    });
  const helpLink = `[Open buyer help](${url.origin}${buyerHelpPath})`;

  try {
    // One atomic account-wide budget for this gateway. The existing scheduled
    // cleanup removes expired rows, and saturated queries do not grow the count.
    const now = Date.now();
    const day = Math.floor(now / dayMs);
    const reset = (day + 1) * dayMs;
    const reservation = await env.CONTROL_DB.prepare(
      'INSERT INTO rate_limits(key,count,expires_at) VALUES(?1,1,?2) ON CONFLICT(key) DO UPDATE SET count=count+1 WHERE count<?3 RETURNING count',
    )
      .bind(`agent-help-search:${day}`, reset, dailyQueryLimit)
      .first<{ count: number }>();
    if (!reservation) {
      headers.set('Retry-After', String(Math.ceil((reset - now) / 1000)));
      return new Response(`Daily help search limit reached.\n\n${helpLink}\n`, {
        status: 429,
        headers,
      });
    }

    const { chunks } = await env.AGENT_HELP_SEARCH.search({
      query,
      ai_search_options: {
        retrieval: { max_num_results: 3, return_on_failure: false },
        query_rewrite: { enabled: false },
      },
    });
    const sources = new Map(
      buyerHelpPaths.map((path) => [url.origin + path, path]),
    );
    const excerpts = new Map<string, string>();
    for (const { item, score, text } of chunks) {
      const source = item.key.startsWith(`${url.host}/`)
        ? `${url.protocol}//${item.key}`
        : item.key;
      if (!sources.has(source))
        throw new Error('Unexpected help search source');
      if (!excerpts.has(source))
        excerpts.set(
          source,
          `## [${sources.get(source)}](${source})\n\nRelevance ${score.toFixed(3)}\n\n${text.trim()}\n`,
        );
    }
    console.info({
      event: 'agent_help_search',
      status: 200,
      sources: excerpts.size,
    });
    return new Response(
      excerpts.size
        ? `# Search results\n\n${[...excerpts.values()].join('\n')}`
        : '# Search results\n\nNo matching buyer help pages.\n',
      { headers },
    );
  } catch {
    console.warn({ event: 'agent_help_search', status: 503 });
    return new Response(
      `Help search is temporarily unavailable.\n\n${helpLink}\n`,
      { status: 503, headers },
    );
  }
}
