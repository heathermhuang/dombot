import { z } from 'zod';
import {
  agentSearchSchema,
  catalogHeaders,
  type AgentSearch,
} from './agent-projection';

export const a2aPath = '/api/agent/a2a';
export const a2aCardPath = '/.well-known/agent-card.json';

export function catalogAgentCard(origin: string) {
  return {
    name: 'Domains.Domains public catalog',
    description:
      'Search seller-approved domain listings by domain name or keywords.',
    version: '1.0.0',
    supportedInterfaces: [
      {
        url: origin + a2aPath,
        protocolBinding: 'JSONRPC',
        protocolVersion: '1.0',
      },
    ],
    capabilities: { streaming: false },
    defaultInputModes: ['text/plain'],
    defaultOutputModes: ['text/plain', 'application/json'],
    skills: [
      {
        id: 'domain_search',
        name: 'Search public listings',
        description:
          'Send a domain name or a short keyword query to find published listings and their asking terms.',
        tags: ['domains', 'catalog', 'search'],
        examples: ['short names for a studio', 'design studio'],
      },
    ],
  };
}

const envelope = z.object({
  jsonrpc: z.literal('2.0'),
  id: z.union([z.string(), z.number(), z.null()]),
  method: z.string(),
  params: z.unknown(),
});
const inputMessage = z.object({
  message: z.object({
    messageId: z.string().min(1).max(256),
    role: z.literal('ROLE_USER'),
    parts: z
      .array(z.object({ text: z.string().max(120) }))
      .min(1)
      .max(8),
  }),
});

export async function answerCatalogMessage(
  request: Request,
  search: (query: AgentSearch) => Promise<{ listings: unknown[] }>,
) {
  const origin = new URL(request.url).origin;
  const input = await request.json().catch(() => undefined);
  const parsed = envelope.safeParse(input);
  const id = parsed.success ? parsed.data.id : null;
  const reply = (payload: object) =>
    Response.json(
      { jsonrpc: '2.0', id, ...payload },
      { headers: catalogHeaders },
    );
  const error = (code: number, message: string) =>
    reply({ error: { code, message } });
  if (input === undefined) return error(-32700, 'Parse error');
  if (!parsed.success) return error(-32600, 'Invalid request');
  if (parsed.data.method !== 'SendMessage')
    return error(-32601, 'Method not found');
  const version = request.headers.get('A2A-Version');
  if (version !== '1.0') return error(-32009, 'A2A version 1.0 is supported');
  const message = inputMessage.safeParse(parsed.data.params);
  const query = message.success
    ? message.data.message.parts
        .map((part) => part.text)
        .join(' ')
        .trim()
    : '';
  const filter = agentSearchSchema.safeParse({ q: query, limit: 5 });
  if (!query || !filter.success)
    return error(
      -32602,
      'Send a domain name or keywords, up to 120 characters',
    );
  try {
    const matches = await search(filter.data);
    const text = matches.listings.length
      ? 'Open a listing to see the seller’s current asking terms and contact options.'
      : `No matching listing was found. See ${origin}/help/find-a-domain for search options.`;
    return reply({
      result: {
        message: {
          messageId: crypto.randomUUID(),
          role: 'ROLE_AGENT',
          parts: [{ text }, { data: matches }],
        },
      },
    });
  } catch {
    return error(-32603, 'The catalog is temporarily unavailable');
  }
}
