import { z } from 'zod';
import { tokenHash } from './crypto';
import { sharedMcpRoutes } from './shared-mcp';
import type { Owner } from './mobile-portfolio';
import { Accounts } from './accounts';

export const filters = z
  .object({
    days: z.number().int().min(1).max(365).optional(),
    autoRenew: z.boolean().optional(),
    tld: z
      .string()
      .regex(/^[a-z0-9-]{2,63}$/)
      .optional(),
    registrar: z
      .string()
      .regex(/^[a-z0-9-]{2,48}$/)
      .optional(),
    nameContains: z.string().trim().min(1).max(120).optional(),
    source: z.enum(['imported', 'registrar']).optional(),
    renewalPriceAge: z.enum(['stale', 'unavailable']).optional(),
    sort: z.enum(['renewalPrice', 'expirationDate', 'domainName']).optional(),
    order: z.enum(['desc', 'asc']).optional(),
    pastReportedExpiry: z.literal(true).optional(),
  })
  .strict();
const examples: Record<string, z.infer<typeof filters>> = {
  'what expires in the next 30 days': { days: 30 },
  'which domains have auto-renew off': { autoRenew: false },
  'which renewal estimates are missing': { renewalPriceAge: 'unavailable' },
  'show my most expensive renewals': { sort: 'renewalPrice', order: 'desc' },
  'which domains are past their reported expiry': { pastReportedExpiry: true },
};

export function queryArgs(input: unknown, now = new Date()) {
  const { days, ...args } = filters.parse(input);
  if (!Object.keys(args).length && !days) throw Error('Unclear question');
  return {
    ...args,
    ...(days
      ? {
          expiresAfter: now.toISOString().slice(0, 10),
          expiresBefore: new Date(now.getTime() + (days + 1) * 86400000)
            .toISOString()
            .slice(0, 10),
        }
      : {}),
    limit: 25,
    ownership: 'owned' as const,
  };
}
export const chatOptions = z
  .object({
    previous: filters.optional(),
    offset: z.number().int().positive().max(1000000).optional(),
  })
  .strict()
  .refine((v) => !v.offset || !!v.previous);

type Criteria = z.infer<typeof filters>;
async function plan(
  env: HostedEnv,
  question: string,
  previous?: Criteria,
): Promise<Criteria | null> {
  const normalized = question
    .toLowerCase()
    .replace(/[?.!]+$/, '')
    .trim();
  if (Object.hasOwn(examples, normalized)) return examples[normalized];
  if (
    /^(?:how many domains do i (?:have|own)|show (?:all )?my domains)$/.test(
      normalized,
    )
  )
    return { sort: 'domainName' };
  const days =
    /^(?:what|which domains) expires? (?:in|within) (?:the next )?(\d{1,3}) days?( with auto-renew off)?$/.exec(
      normalized,
    );
  if (days)
    return filters.parse({
      days: Number(days[1]),
      ...(days[2] ? { autoRenew: false } : {}),
    });
  const tld = /^show (?:my |all )?\.([a-z0-9-]+) domains$/.exec(normalized);
  if (tld) return filters.parse({ tld: tld[1] });
  if (previous) {
    const period =
      /^(?:and |what about |how about )?(?:the next )?(\d{1,3}) days?$/.exec(
        normalized,
      );
    if (period) return filters.parse({ ...previous, days: Number(period[1]) });
    const extension =
      /^(?:and )?(?:only |just )?\.([a-z0-9-]+)(?: domains)?$/.exec(normalized);
    if (extension) return filters.parse({ ...previous, tld: extension[1] });
    const auto =
      /^(?:and )?(?:show )?(?:only |just )?(?:(?:the )?(?:ones|those) with )?auto[- ]?renew(?: is)? (on|off)$/.exec(
        normalized,
      );
    if (auto) return { ...previous, autoRenew: auto[1] === 'on' };
    if (
      /^(?:how much (?:would|do|will) (?:they|those|these) cost(?: to renew)?|what.s the total|show renewal costs)$/.test(
        normalized,
      )
    )
      return previous;
  }
  if (env.MOBILE_ASK_AI !== 'true' || !env.SALES_COPY_AI) return null;
  // The model sees the question and optional prior search criteria. It cannot select a tool or supply an answer.
  if (
    !(await new Accounts(env.CONTROL_DB, env.AUTH_PEPPER).rateLimit(
      'mobile-ai-global',
      100,
    ))
  )
    return null;
  const result = await env.SALES_COPY_AI.run(
    '@cf/meta/llama-3.3-70b-instruct-fp8-fast',
    {
      messages: [
        {
          role: 'system',
          content:
            'Translate a read-only domain portfolio question into a single JSON filter object. For a follow-up, retain all relevant previous filters and apply the refinement. Start fresh on independent questions. For renewal cost of the previous selection, repeat its filters. Use sort domainName for the whole portfolio. Supported fields only: days (1-365 days until expiry), tld (no dot), registrar (lowercase ID), autoRenew (boolean), source (imported or registrar), nameContains, pastReportedExpiry (true), renewalPriceAge (stale or unavailable), sort (expirationDate, renewalPrice or domainName), order (asc or desc). Return {} for actions, unsupported criteria, price thresholds, comparisons between currencies, advice, or ambiguous requests. No markdown.',
        },
        { role: 'user', content: JSON.stringify({ previous, question }) },
      ],
      max_tokens: 120,
      temperature: 0,
    },
  );
  // Workers AI may decode a JSON answer before handing it to the binding.
  // Validate every representation against the same closed filter schema.
  const output = z
    .object({
      response: z.unknown().optional(),
      choices: z
        .array(z.object({ message: z.object({ content: z.unknown() }) }))
        .optional(),
    })
    .parse(result);
  const value = output.response ?? output.choices?.[0]?.message.content;
  return filters.parse(typeof value === 'string' ? JSON.parse(value) : value);
}
const resultSchema = z.object({
  total: z.number().int().nonnegative(),
  stale: z.boolean(),
  errors: z.array(z.unknown()),
  rows: z
    .array(
      z.object({
        domainName: z.string(),
        registrar: z.string().nullable(),
        accountId: z.string().nullable(),
        autoRenew: z.boolean().nullable(),
        expirationDate: z.string().nullable(),
        renewalPrice: z
          .object({
            amount: z.number(),
            currency: z.string(),
            priceAge: z.string().optional(),
          })
          .nullable(),
      }),
    )
    .max(100),
});
const mcp = sharedMcpRoutes();
export async function askPortfolio(
  env: HostedEnv,
  owner: Owner,
  input: {
    question: string;
    grant: string;
    chat?: z.infer<typeof chatOptions>;
  },
  ip?: string,
) {
  const endpoint = env.CANONICAL_ORIGIN + '/mcp';
  const reconnect = () =>
    Response.json(
      { error: 'Connect read-only portfolio access for Ask.' },
      { status: 403 },
    );
  const match = await env.CONTROL_DB.prepare(
    "SELECT id FROM mcp_grants WHERE token_hash=? AND user_id=? AND workspace_id=? AND resource=? AND scope='portfolio:read' AND expires_at>? AND revoked_at IS NULL",
  )
    .bind(
      await tokenHash(input.grant),
      owner.id,
      owner.workspace_id,
      endpoint,
      Date.now(),
    )
    .first();
  if (!match) return reconnect();
  const chat = input.chat;
  const criteria = chat?.offset
    ? chat.previous
    : await plan(env, input.question, chat?.previous).catch(() => null);
  const args =
    criteria && Object.keys(criteria).length
      ? {
          ...queryArgs(criteria),
          ...(chat ? { limit: 100, offset: chat.offset ?? 0 } : {}),
        }
      : null;
  if (!args)
    return Response.json(
      {
        error:
          'Try an expiry window, a domain extension or an auto-renew question.',
      },
      { status: 422 },
    );
  async function call(method: string, params: unknown, id?: number) {
    const request = new Request(endpoint, {
      method: 'POST',
      headers: {
        Authorization: 'Bearer ' + input.grant,
        'Content-Type': 'application/json',
        Accept: 'application/json, text/event-stream',
        'MCP-Protocol-Version': '2025-06-18',
        ...(ip ? { 'cf-connecting-ip': ip } : {}),
      },
      body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
    });
    const response = await mcp.fetch(request, env);
    if (!response.ok) {
      await response.body?.cancel();
      throw new Error(String(response.status));
    }
    if (!id) {
      await response.body?.cancel();
      return;
    }
    const rpc = await response.json<{ id: number; result?: unknown }>();
    if (rpc.id !== id || !rpc.result) throw Error('MCP unavailable');
    return rpc.result;
  }
  try {
    await call(
      'initialize',
      {
        protocolVersion: '2025-06-18',
        capabilities: {},
        clientInfo: { name: 'Domains', version: '0.1.0' },
      },
      1,
    );
    await call('notifications/initialized', {});
    const result = await call(
      'tools/call',
      { name: 'portfolio_query', arguments: args },
      2,
    );
    const tool = z
      .object({
        isError: z.literal(false).optional(),
        content: z
          .array(z.object({ type: z.literal('text'), text: z.string() }))
          .min(1),
      })
      .parse(result);
    const data = resultSchema.parse(JSON.parse(tool.content[0].text));
    return Response.json({
      tool: 'portfolio_query',
      filters: args,
      ...(chat ? { criteria } : {}),
      total: data.total,
      rows: data.rows,
      incomplete: data.stale || data.errors.length > 0,
    });
  } catch (error) {
    if (error instanceof Error && ['401', '403'].includes(error.message))
      return reconnect();
    return Response.json(
      { error: 'Ask could not read your portfolio. Try again shortly.' },
      { status: 503 },
    );
  }
}
