import {
  expiryReviewRequest,
  type ExpiryResult,
} from '../shared/expiry-review';
import { lookupDomain } from './mobile-registration';
import { sealPlatformKey, openPlatformKey } from './platform-keys';
import { portfolioReader, type Owner } from './mobile-portfolio';
import { Accounts } from './accounts';

type Reader = Pick<
  NonNullable<Awaited<ReturnType<typeof portfolioReader>>>,
  'read'
>;
export async function expiryReview(
  env: HostedEnv,
  owner: Owner,
  raw: unknown,
  reader?: Reader,
) {
  const headers = { 'Cache-Control': 'private, no-store' };
  const fail = (error: string, status = 400) =>
    Response.json({ error }, { status, headers });
  const parsed = expiryReviewRequest.safeParse(raw);
  if (!parsed.success)
    return fail('Select up to eight distinct imported names.');
  const input = parsed.data;
  const accounts = new Accounts(env.CONTROL_DB, env.AUTH_PEPPER);
  if (
    !(await accounts.rateLimit(
      'registry-expiry:' + owner.workspace_id + ':' + input.mode,
      10,
    ))
  )
    return fail('Please wait before checking more dates.', 429);
  const client = reader ?? (await portfolioReader(env, owner));
  if (!client) return fail('Portfolio unavailable.', 503);
  const scope = (domain: string, date: string) =>
    JSON.stringify([
      'expiry-review-v1',
      owner.workspace_id,
      owner.id,
      domain,
      date,
    ]);
  try {
    if (input.mode === 'save') {
      const items = [];
      for (const { domain, date, proof } of input.items) {
        try {
          const record = JSON.parse(
            await openPlatformKey(env.AUTH_PEPPER, scope(domain, date), proof),
          );
          if (!Number.isSafeInteger(record.until) || record.until <= Date.now())
            throw Error();
          items.push({ domain, date, addedAt: record.addedAt });
        } catch {
          return fail('Review expired. Check the dates again.', 409);
        }
      }
      const saved = await client.read<{ saved: number }>(
        '/api/registry-expiries',
        { mode: 'save', items },
      );
      if (saved.saved !== items.length)
        return fail(
          'Refresh the portfolio to confirm which dates were saved.',
          503,
        );
      return Response.json(saved, { headers });
    }
    const { eligible } = await client.read<{
      eligible: { domain: string; addedAt: number }[];
    }>('/api/registry-expiries', input);
    const results: ExpiryResult[] = [];
    const queue = [...input.names];
    const run = async () => {
      for (let domain = queue.shift(); domain; domain = queue.shift()) {
        const match = eligible.find((r) => r.domain === domain);
        if (!match) {
          results.push({
            domain,
            reason: 'Already dated, synced or no longer held',
          });
          continue;
        }
        const response = await lookupDomain(domain);
        const result = await response.json<{
          status: string;
          row?: { domain: string; expirationDate?: string };
          source?: string;
        }>();
        const date = result.row?.expirationDate;
        if (
          result.status !== 'found' ||
          result.row?.domain !== domain ||
          !date ||
          date < new Date().toISOString().slice(0, 10)
        ) {
          results.push({
            domain,
            reason:
              result.status === 'unavailable'
                ? 'Registry unavailable. Try later.'
                : 'No current expiry published',
          });
          continue;
        }
        const proof = await sealPlatformKey(
          env.AUTH_PEPPER,
          scope(domain, date),
          JSON.stringify({
            addedAt: match.addedAt,
            until: Date.now() + 600000,
          }),
        );
        results.push({
          domain,
          date,
          proof,
          source: result.source === 'WHOIS' ? 'WHOIS' : 'RDAP',
        });
      }
    };
    await Promise.all([run(), run(), run(), run()]);
    return Response.json(
      {
        results: results.sort(
          (a, b) =>
            input.names.indexOf(a.domain) - input.names.indexOf(b.domain),
        ),
      },
      { headers },
    );
  } catch (error) {
    if ((error as { status?: number })?.status === 409)
      return fail('The selection changed. Refresh and check again.', 409);
    return fail(
      input.mode === 'save'
        ? 'Save could not be confirmed. Refresh before retrying.'
        : 'Registry checks are temporarily unavailable.',
      503,
    );
  }
}
