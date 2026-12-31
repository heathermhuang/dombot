import { managedCountLabel } from './landing-counts';
import { registrarLogos } from './registrar-logos';
import { a2aCardPath, catalogAgentCard } from './agent-a2a';
import { agentConnectPath, agentOpenApiPath } from './agent-connect';
import { agentHelpSearchPath, helpSearchAvailable } from './agent-help-search';

export const catalogMcpPath = '/mcp/catalog';
export const catalogMcpInfo = {
  name: 'domains-domains-public-catalog',
  version: '1.0.0',
};
export const catalogInstructions =
  'Search seller-approved domain listings and read fresh asking prices. For an exact domain, domain_sale_signal can also read its public DNS advertisement. DNS prices are indicative. Give the buyer the published destination to review.';

const apiCatalogPath = '/.well-known/api-catalog';
const mcpCardPath = catalogMcpPath + '/server-card';
const legacyMcpCardPath = '/.well-known/mcp/server-card.json';
const skillsIndexPath = '/.well-known/agent-skills/index.json';
const skillName = 'domain-buyer-catalog';
const skillDescription =
  'Find seller-approved domain listings, confirm current asking prices, and give buyers the published next step.';
const skillPath = '/.well-known/agent-skills/' + skillName + '/SKILL.md';
const poppyPath = '/.well-known/poppy.json';
const poppyCurrentPath = '/.well-known/poppy-1.0.json';
const ardPath = '/.well-known/ai-catalog.json';

const skill = `---
name: ${skillName}
description: ${skillDescription}
---

# Search the Domains.Domains buyer catalog

1. [Connect your agent](../../../connect-agent) to the public MCP catalog at ${catalogMcpPath}, or use the [OpenAPI contract](../../../api/agent/openapi.json).
2. Use \`domain_search\` with a name, keyword or business type. If asked for a price range, supply its currency. Keep the search filters when following a cursor.
3. Use \`domain_price\` with the exact domain to confirm its current asking price, currency and publication terms. If the catalog withholds a price or the listing is unavailable, say so.
4. Give the buyer the URL in \`urls.listing\` and describe the published next step. The buyer can open the listing to inquire, make an offer or follow the seller’s selected provider.

For an exact domain, use the domain_sale_signal tool or the [public DNS lookup](https://scan.domains.domains/). Label those prices as DNS advertisements and give the buyer the published contact destination to review.

See [Buyer help](../../../help) for examples.
`;

export const discoveryLinks = [
  `<${apiCatalogPath}>; rel="api-catalog"; type="application/linkset+json"`,
  `<${agentOpenApiPath}>; rel="service-desc"; type="application/json"`,
  `<${agentConnectPath}>; rel="service-doc"; type="text/html"`,
  `<${ardPath}>; rel="describedby"; type="application/json"`,
].join(', ');

export const discoveryPaths = [
  apiCatalogPath,
  a2aCardPath,
  poppyPath,
  poppyCurrentPath,
  mcpCardPath,
  legacyMcpCardPath,
  skillsIndexPath,
  skillPath,
  ardPath,
];

export async function discoveryDocument(
  path: string,
  origin: string,
): Promise<Response> {
  const href = (relative: string) => new URL(relative, origin).href;
  const headers = { 'Access-Control-Allow-Origin': '*' };
  const organization = {
    name: 'Domains.Domains',
    domain: new URL(origin).hostname,
  };
  switch (path) {
    case a2aCardPath:
      return Response.json(catalogAgentCard(origin), { headers });
    case poppyPath:
      return Response.json(
        {
          protocol_version: '0.1',
          supported_versions: { '1.0': href(poppyCurrentPath) },
          organization,
          web: {},
        },
        { headers },
      );
    case poppyCurrentPath:
      return Response.json(
        {
          protocol_version: '1.0',
          organization,
          auth: { issuer: origin, disabled: true },
          web: {},
          apis: [
            {
              type: 'mcp',
              url: href(catalogMcpPath),
              description: catalogInstructions,
            },
          ],
        },
        { headers },
      );
    case apiCatalogPath:
      return Response.json(
        {
          linkset: [
            {
              anchor: href('/api/agent'),
              'service-desc': [
                { href: href(agentOpenApiPath), type: 'application/json' },
              ],
              'service-doc': [
                { href: href(agentConnectPath), type: 'text/html' },
              ],
              status: [{ href: href('/health'), type: 'application/json' }],
            },
          ],
        },
        { headers: { ...headers, 'Content-Type': 'application/linkset+json' } },
      );
    case mcpCardPath:
      return Response.json(
        {
          $schema:
            'https://static.modelcontextprotocol.io/schemas/v1/server-card.schema.json',
          name: 'domains.domains/public-catalog',
          title: 'Domains.Domains public catalog',
          version: catalogMcpInfo.version,
          description: catalogInstructions,
          remotes: [{ type: 'streamable-http', url: href(catalogMcpPath) }],
        },
        {
          headers: {
            ...headers,
            'Content-Type': 'application/mcp-server-card+json',
          },
        },
      );
    case legacyMcpCardPath:
      return Response.json(
        {
          serverInfo: {
            ...catalogMcpInfo,
            title: 'Domains.Domains public catalog',
          },
          description: catalogInstructions,
          transport: {
            type: 'streamable-http',
            endpoint: href(catalogMcpPath),
          },
          capabilities: { tools: {} },
        },
        { headers },
      );
    case skillsIndexPath: {
      const bytes = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(skill),
      );
      const hex = Array.from(new Uint8Array(bytes), (byte) =>
        byte.toString(16).padStart(2, '0'),
      ).join('');
      return Response.json(
        {
          $schema: 'https://schemas.agentskills.io/discovery/0.2.0/schema.json',
          skills: [
            {
              name: skillName,
              type: 'skill-md',
              description: skillDescription,
              url: href(skillPath),
              digest: 'sha256:' + hex,
            },
          ],
        },
        { headers },
      );
    }
    case skillPath:
      return new Response(skill, {
        headers: { ...headers, 'Content-Type': 'text/markdown; charset=utf-8' },
      });
    case ardPath: {
      const domain = new URL(origin).hostname;
      return Response.json(
        {
          specVersion: '1.0',
          host: {
            displayName: 'Domains.Domains',
            identifier: new URL(origin).origin,
          },
          entries: [
            {
              identifier: `urn:air:${domain}:server:public-catalog`,
              displayName: 'Domains.Domains public MCP catalog',
              type: 'application/mcp-server-card+json',
              url: href(mcpCardPath),
              representativeQueries: [
                'Find a published domain for a design studio',
                'Confirm the asking price and listing link for a domain',
              ],
            },
            {
              identifier: `urn:air:${domain}:api:public-catalog`,
              displayName: 'Domains.Domains catalog OpenAPI description',
              type: 'application/json',
              url: href(agentOpenApiPath),
              representativeQueries: [
                'Search published domain listings under a budget in USD',
                'Find the seller’s current terms and handoff link for a domain',
              ],
            },
          ],
        },
        { headers },
      );
    }
    default:
      return new Response(null, { status: 404 });
  }
}

export function prefersMarkdown(accept: string | undefined) {
  let markdown = 0;
  let html = 0;
  for (const range of accept?.toLowerCase().split(',') ?? []) {
    const [type, ...parameters] = range.split(';').map((part) => part.trim());
    const quality = parameters.find((parameter) => parameter.startsWith('q='));
    const weight = quality === undefined ? 1 : Number(quality.slice(2));
    if (!Number.isFinite(weight) || weight < 0 || weight > 1) continue;
    if (type === 'text/markdown') markdown = Math.max(markdown, weight);
    if (type === 'text/html') html = Math.max(html, weight);
  }
  return markdown > 0 && markdown >= html;
}

export function homepageMarkdown(
  env: HostedEnv,
  origin: string,
  registrationOpen: boolean,
  catalog: boolean,
  hasPortfolio: boolean,
  managed: number | null = null,
) {
  const help = helpSearchAvailable(env, origin);
  return `${
    help
      ? `---
agent:
  instructions: Search public buyer help. Use the public catalog for listings and current asking prices.
  endpoint: "${origin}${agentHelpSearchPath}?q={query}"
  method: GET
---
`
      : ''
  }# Ask your AI about your domain portfolio.

Bring your domains together across registrars. Check upcoming renewals, compare marketplace listings, and choose which names to publish.

- [${registrationOpen ? 'Create your portfolio' : 'Request access'}](/signup) · ${registrarLogos.length} supported registrars${managedCountLabel(managed)}
- [See an example](/#mcp)
- [Sign in](/login)
- [Open the live demo](https://demo.dombot.ai/)
- [Set up your AI to read your own portfolio](/#readiness)
- [Check a public listing](https://scan.domains.domains/listing-check)

## From inventory to inquiry

- Connect registrar accounts or import a CSV to build one inventory.
- Review upcoming expiries, available renewal costs and auto-renew settings across registrars.
- Prepare a description, choose a price or invite inquiries, then review and publish.

Can AI agents find your domains? [Check your domain’s AI readiness](https://scan.domains.domains/) or [inspect your public listing and for-sale DNS](https://scan.domains.domains/listing-check).

MCP access is scoped and revocable. Paid registrations, renewals and transfers stay off during early access.

[Explore security](/security). Each portfolio has its own database, and registrar credentials are encrypted at rest.
${
  catalog
    ? `
## Public catalog

- [Browse domains in a browser](/catalog)
- [Connect your agent](${agentConnectPath}) to search seller-approved listings and check current asking prices.
- [Buyer help](/help)
- [API catalog](${apiCatalogPath})
- [MCP server card](${mcpCardPath})
- [Agent skills](${skillsIndexPath})
- [Capability manifest](${ardPath})
`
    : ''
}${hasPortfolio ? '\n[Founder’s public portfolio](/domains)\n' : ''}`;
}
