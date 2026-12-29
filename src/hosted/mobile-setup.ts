import { z } from 'zod';
import { registrars, type RegistrarName } from '@aoxborrow/registrar-client';
import { REGISTRAR_HELP } from '../shared/registrar-help';
import { readDomain } from '../shared/import-values';
import { lookupDomain } from './mobile-registration';
import { validFirstImport } from './first-import';
import { validFirstConnection } from './on-demand-views';
import { activateWorkspace, pendingWorkspace } from './on-demand';
import { Accounts, type SessionUser } from './accounts';
import { portfolioReader } from './mobile-portfolio';

const row = z
  .object({
    domain: z.string().trim().min(1).max(253),
    createdDate: z.string().max(10).optional(),
    expirationDate: z.string().max(10).optional(),
    registrarLabel: z.string().trim().max(100).optional(),
    autoRenew: z.boolean().optional(),
    amount: z.string().max(19).optional(),
    currency: z.string().length(3).optional(),
  })
  .strict();
export const setupActions = [
  z
    .object({
      action: z.literal('lookupDomain'),
      domain: z.string().trim().min(1).max(253),
    })
    .strict(),
  z.object({ action: z.literal('setupCatalog') }).strict(),
  z
    .object({
      action: z.literal('addDomains'),
      rows: z.array(row).min(1).max(100),
      importId: z.string().uuid(),
      preview: z.boolean(),
    })
    .strict(),
  z
    .object({
      action: z.literal('connectRegistrar'),
      registrar: z.string().max(48),
      label: z.string().trim().max(100),
      credentials: z.record(
        z.string().min(1).max(80),
        z.string().trim().max(4096),
      ),
    })
    .strict(),
] as const;
type Setup = z.infer<(typeof setupActions)[number]>;

function catalog(env: HostedEnv) {
  return Object.entries(registrars)
    .map(([id, Provider]) => {
      const help = REGISTRAR_HELP[id as RegistrarName];
      return {
        id,
        name: Provider.displayName,
        summary: help.summary,
        links: help.links,
        notice: help.hostedNotice,
        fields: Provider.configFields.map((f) => ({
          name: f.name,
          label: f.label,
          required: !!f.required,
          secret: f.type === 'password',
          hint: help.fields[f.name],
          initial:
            id === 'namecheap' && f.name === 'clientIp'
              ? env.DOMBOT_MANAGED_PROXY_IP
              : undefined,
        })),
      };
    })
    .sort((a, b) => a.name.localeCompare(b.name));
}
const fail = (error: string, status = 400) =>
  Response.json({ error }, { status });
const limited = () =>
  fail('Setup request limit reached. Try again later.', 429);

function normalize(input: Extract<Setup, { action: 'addDomains' }>) {
  const seen = new Set<string>();
  const rows = input.rows.map((r, i) => {
    const domain = readDomain(r.domain);
    if (
      !domain ||
      seen.has(domain) ||
      Boolean(r.amount) !== Boolean(r.currency)
    )
      throw Error();
    seen.add(domain);
    const { registrarLabel, createdDate, expirationDate, autoRenew } = r;
    return {
      domain,
      line: i + 1,
      ...(registrarLabel ||
      createdDate ||
      expirationDate ||
      autoRenew !== undefined
        ? {
            registration: {
              registrarLabel,
              createdDate,
              expirationDate,
              autoRenew,
            },
          }
        : {}),
      ...(r.amount
        ? { renewal: { amount: r.amount, currency: r.currency } }
        : {}),
    };
  });
  if (!validFirstImport({ args: [rows, { importId: input.importId }] }))
    throw Error();
  return rows;
}
export async function setupPortfolio(
  env: HostedEnv,
  user: SessionUser,
  input: Setup,
) {
  if (input.action === 'lookupDomain') return lookupDomain(input.domain);
  if (input.action === 'setupCatalog')
    return Response.json({ providers: catalog(env) });
  const accounts = new Accounts(env.CONTROL_DB, env.AUTH_PEPPER);
  const id = user.workspace_id;
  let rows: ReturnType<typeof normalize> | undefined;
  if (input.action === 'addDomains') {
    try {
      rows = normalize(input);
    } catch {
      return fail(
        'Check for duplicate or invalid domains, expiry dates and renewal amounts.',
      );
    }
  } else {
    const provider = catalog(env).find((p) => p.id === input.registrar);
    if (
      !provider ||
      Object.keys(input.credentials).some(
        (k) => !provider.fields.some((f) => f.name === k),
      ) ||
      !validFirstConnection({
        args: [input.registrar, input.credentials, input.label],
      })
    )
      return fail('Check the required fields for this registrar.');
  }
  try {
    if (await pendingWorkspace(env, id)) {
      if (input.action === 'addDomains' && input.preview)
        return Response.json({
          counts: {
            new: input.rows.length,
            unchanged: 0,
            update: 0,
            history: 0,
          },
        });
      if (!(await accounts.rateLimit('provision:' + id, 6))) return limited();
      try {
        await activateWorkspace(
          env,
          user,
          input.action === 'addDomains' ? 'import' : 'registrar',
          crypto.randomUUID(),
          () => new Promise<void>((resolve) => setTimeout(resolve, 30_000)),
        );
      } catch {
        return fail(
          'Your portfolio is still being prepared. Nothing was submitted to the registrar or saved to your portfolio. Please try again in a moment.',
          503,
        );
      }
    }
    const reader = await portfolioReader(env, user);
    if (!reader)
      return fail(
        'Your portfolio is still being prepared. Refresh in a moment.',
        503,
      );
    if (input.action === 'addDomains' && rows) {
      const plan = await reader.previewImport(rows);
      // Mobile setup only adds holdings. Never apply changes to existing records.
      if (plan.counts.history || plan.counts.update)
        return fail(
          'This list would change existing or archived domains. Remove those names before adding new ones.',
          409,
        );
      if (input.preview || plan.counts.new === 0)
        return Response.json({ counts: plan.counts });
      const result = await reader.addDomains(rows, input.importId);
      return Response.json({ counts: result.counts });
    }
    if (input.action === 'connectRegistrar') {
      if (!(await accounts.rateLimit('provider:' + id, 20))) return limited();
      const result = await reader.connectRegistrar(
        input.registrar,
        input.credentials,
        input.label,
      );
      if (result.success === true) {
        // The connection is already saved. Never report a first-sync error as
        // a failed connection or give the app permission to repeat the save.
        const account = result.account;
        const synced =
          account?.id && account.registrar === input.registrar
            ? await reader
                .firstSync(input.registrar, account.id)
                .catch(() => null)
            : null;
        return Response.json({ ok: true, synced });
      }
      if (
        result.success === false &&
        input.registrar === 'dynadot' &&
        result.status === 401
      )
        return Response.json(
          {
            code: 'dynadot_key_rejected',
            error:
              'Dynadot hasn’t accepted the key. Check the key and secret, API access and IP restrictions. New settings can take 10 minutes or more.',
          },
          { status: 422 },
        );
      if (result.status === 401 || result.status === 403)
        return fail(
          'The registrar declined access. Check the key, permissions and allowed IP addresses.',
          422,
        );
      return fail(
        'Could not verify this account. Check the credentials and refresh before trying again.',
        422,
      );
    }
  } catch {
    // Never forward provider exceptions, credential values or raw tenant responses.
    return fail(
      'Could not confirm setup. Refresh your portfolio before retrying.',
      503,
    );
  }
  return fail('Check your setup details.');
}
