export const landingWebMcpPath = '/product/webmcp-v1.js';

// Call the same read-only public endpoints as the documented agent catalog.
export const landingWebMcpScript = `(() => {
  const context = document.modelContext ?? navigator.modelContext;
  if (typeof context?.registerTool !== 'function') return;

  const lifetime = new AbortController();
  addEventListener('pagehide', (event) => {
    if (!event.persisted) lifetime.abort();
  });

  async function catalog(path, signal) {
    const response = await fetch(path, {
      credentials: 'omit',
      redirect: 'error',
      signal: signal ? AbortSignal.any([signal, lifetime.signal]) : lifetime.signal,
    });
    if (!response.ok) {
      const message = response.status === 404 ? 'Listing unavailable.' :
        response.status === 429 ? 'Catalog rate limit reached. Try again later.' :
        'The public catalog request could not be completed.';
      throw new Error(message);
    }
    const data = await response.json();
    return { content: [{ type: 'text', text: JSON.stringify(data) }], structuredContent: data };
  }

  const tools = [
    {
      name: 'domain_search',
      title: 'Search published domains',
      description: 'Search seller-approved public domain listings by name or keyword.',
      inputSchema: {
        type: 'object',
        properties: { query: { type: 'string', maxLength: 120 } },
        required: ['query'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      async execute({ query }, options) {
        if (typeof query !== 'string' || query.trim().length === 0 || query.length > 120)
          throw new Error('Provide a search query of 1 to 120 characters.');
        const parameters = new URLSearchParams({ q: query.trim() });
        return catalog('/api/agent/listings?' + parameters, options?.signal);
      },
    },
    {
      name: 'domain_price',
      title: 'Check a domain’s asking price',
      description: 'Check a published domain’s current asking price and seller-approved buyer link.',
      inputSchema: {
        type: 'object',
        properties: { domain: { type: 'string', maxLength: 253 } },
        required: ['domain'],
        additionalProperties: false,
      },
      annotations: { readOnlyHint: true, untrustedContentHint: true },
      async execute({ domain }, options) {
        if (typeof domain !== 'string' || domain.length > 253 ||
            !/^[a-z0-9-]+(?:\\.[a-z0-9-]+)+$/i.test(domain))
          throw new Error('Provide an exact domain name. Use ASCII or Punycode.');
        return catalog('/api/agent/listings/' + encodeURIComponent(domain.toLowerCase()), options?.signal);
      },
    },
  ];

  for (const tool of tools) {
    try {
      Promise.resolve(context.registerTool(tool, { signal: lifetime.signal })).catch((error) => {
        console.warn('Domains.Domains could not register WebMCP tool ' + tool.name, error);
      });
    } catch (error) {
      console.warn('Domains.Domains could not register WebMCP tool ' + tool.name, error);
    }
  }
})();`;
