import { z } from 'zod';
import { Accounts } from './accounts';
import { MobileReadError, type portfolioReader } from './mobile-portfolio';
import {
  consumeMobileChange,
  prepareMobileChange,
  type MobileOwner,
} from './mobile-approval';
import { domainKey } from '../shared/account-key';
import { normalizeNameservers, toAscii } from '../shared/domain-name';
import { unsupportedReason } from '../shared/domain-ops';
import { transactionPolicy } from '../shared/transaction-policy';
import { livePortfolioInventory } from '../shared/portfolio-inventory';
import {
  saleDomainSchema,
  saleModeSchema,
  saleMoneySchema,
  type SaleDraft,
} from '../shared/hosted-sales';
import { dnsPriceDisagrees, type SaleDnsStatus } from '../shared/for-sale-dns';
import { readSaleSignal } from '../agent-readiness/sale-signal';
import { agentCatalogEnabled } from './agent-catalog';
import { mobileReadinessCheck } from './readiness-routes';
import type {
  CachedSnapshot,
  Domain,
  DomainEvent,
  DomainOpResult,
  DomainPurchase,
  FoldersSnapshot,
  RegistrarMeta,
} from '../shared/ipc';
import type { ImportedDomain } from '../shared/imported-domains';
import type {
  SalesListing,
  SalesListingDetail,
  SalesPage,
} from '../shared/sales-api';
import type { SalesReview } from '../shared/sales-review';
import { hasSqliteTable } from '../shared/sqlite-schema';

const uuid = z.uuid(),
  code = z.string().regex(/^[a-f0-9]{64}$/);
const host = z
  .string()
  .trim()
  .max(253)
  .regex(
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.?$/i,
  );
const nameservers = z.array(host).min(1).max(13);
const registrarOp = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('autoRenew'), enabled: z.boolean() }).strict(),
  z.object({ kind: z.literal('privacy'), enabled: z.boolean() }).strict(),
  z.object({ kind: z.literal('lock'), locked: z.boolean() }).strict(),
  z.object({ kind: z.literal('nameservers'), nameservers }).strict(),
]);
type RegistrarOp = z.infer<typeof registrarOp>;
const values = z.union([z.boolean(), nameservers]);
type Setting = z.infer<typeof values>;
const sensitive = z.discriminatedUnion('kind', [
  z
    .object({
      kind: z.literal('registrar'),
      operation: registrarOp,
      before: values,
    })
    .strict(),
  z.object({ kind: z.literal('publish'), id: uuid, review: uuid }).strict(),
  z
    .object({
      kind: z.literal('dnsAppend'),
      id: uuid,
      plan: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
    })
    .strict(),
]);
const day = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable();
const command = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('load') }).strict(),
  z.object({ kind: z.literal('activity') }).strict(),
  z.object({ kind: z.literal('registrarRead') }).strict(),
  z.object({ kind: z.literal('listingRead'), id: uuid.optional() }).strict(),
  z.object({ kind: z.literal('listingCreate') }).strict(),
  z
    .object({
      kind: z.literal('listingSave'),
      id: uuid,
      revision: uuid,
      patch: z
        .object({
          mode: saleModeSchema,
          price: saleMoneySchema.nullable().optional(),
          minimumOffer: saleMoneySchema.nullable(),
          description: z.string().max(400),
          allowQuestions: z.boolean(),
          includeInShop: z.boolean(),
          destinationId: uuid.nullable(),
        })
        .strict(),
    })
    .strict(),
  z
    .object({ kind: z.literal('listingReview'), id: uuid, revision: uuid })
    .strict(),
  z.object({ kind: z.literal('unpublish'), id: uuid, revision: uuid }).strict(),
  z
    .object({ kind: z.literal('readiness'), recheck: z.boolean().optional() })
    .strict(),
  z.object({ kind: z.literal('dnsCheck'), id: uuid.optional() }).strict(),
  z.object({ kind: z.literal('notes'), value: z.string().max(4000) }).strict(),
  z
    .object({
      kind: z.literal('folder'),
      value: z.string().max(100).nullable(),
    })
    .strict(),
  z
    .object({
      kind: z.literal('imported'),
      fields: z
        .object({
          registrar: z.string().max(40).nullable(),
          registrarLabel: z.string().max(100).nullable(),
          createdDate: day,
          expirationDate: day,
          autoRenew: z.boolean().nullable(),
        })
        .strict(),
    })
    .strict(),
  z.object({ kind: z.literal('prepare'), change: sensitive }).strict(),
  z
    .object({ kind: z.literal('execute'), change: sensitive, approval: code })
    .strict(),
]);
export const mobileManageAction = z
  .object({
    action: z.literal('manage'),
    key: z.string().min(1).max(420),
    name: saleDomainSchema,
    command,
  })
  .strict();

type Reader = NonNullable<Awaited<ReturnType<typeof portfolioReader>>>;
const settingLabels = {
  autoRenew: 'Auto-renew',
  lock: 'Transfer lock',
  privacy: 'WHOIS privacy',
  nameservers: 'Nameservers',
};
const probes: RegistrarOp[] = [
  { kind: 'autoRenew', enabled: true },
  { kind: 'privacy', enabled: true },
  { kind: 'lock', locked: true },
  { kind: 'nameservers', nameservers: [] },
];
function desired(op: RegistrarOp): Setting {
  if (op.kind === 'nameservers')
    return normalizeNameservers(op.nameservers).sort();
  return op.kind === 'lock' ? op.locked : op.enabled;
}
function setting(
  detail: Partial<Domain>,
  kind: RegistrarOp['kind'],
): Setting | null {
  if (kind === 'nameservers')
    return detail.nameservers?.length
      ? normalizeNameservers(detail.nameservers).sort()
      : null;
  if (kind === 'autoRenew' && detail.autoRenewUnknown) return null;
  return detail[kind === 'lock' ? 'locked' : kind] ?? null;
}
const same = (a: unknown, b: unknown) =>
  JSON.stringify(a) === JSON.stringify(b);
const shown = (value: Setting) =>
  typeof value === 'boolean' ? (value ? 'On' : 'Off') : value.join(', ');

export async function manageMobile(
  env: HostedEnv,
  owner: MobileOwner,
  reader: Reader,
  input: z.infer<typeof mobileManageAction>,
) {
  const { name, key, command: cmd } = input;
  const { rpc, read } = reader;
  const workspace = owner.workspace_id,
    db = env.CONTROL_DB;
  const limiter = new Accounts(db, env.AUTH_PEPPER);
  const budget = async () => {
    if (!(await limiter.rateLimit('provider:' + workspace, 20)))
      throw new MobileReadError(
        429,
        'Provider refresh limit reached. Try again later.',
      );
  };
  const dnsBudget = async () => {
    if (!(await limiter.rateLimit('sales-host:' + workspace, 10)))
      throw new MobileReadError(
        429,
        'DNS request limit reached. Try again later.',
      );
  };
  const snapshot = await rpc<CachedSnapshot>('hydrateFromCache');
  const imports =
    await rpc<Record<string, ImportedDomain>>('getImportedDomains');
  const { live } = livePortfolioInventory(
    snapshot.portfolio?.domains ?? [],
    imports,
  );
  const row = live.find(
    (d) => domainKey(d) === key && toAscii(d.domainName) === name,
  );
  if (cmd.kind === 'activity') {
    const events = await rpc<DomainEvent[]>('getDomainEvents');
    const account = row && (row.accountId ?? row.registrar);
    return {
      events: events
        .filter(
          (e) =>
            toAscii(e.domain) === name &&
            (row?.source !== 'registrar' ||
              !e.accountId ||
              e.accountId === account ||
              e.fromAccountId === account ||
              e.toAccountId === account),
        )
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, 50)
        .map(({ id, type, source, date, createdAt, setting }) => ({
          id,
          type,
          source,
          date,
          createdAt,
          setting,
        })),
    };
  }
  if (!row)
    throw new MobileReadError(
      404,
      'This holding has changed. Refresh the portfolio.',
    );
  const imported = row.source === 'imported' ? imports[name] : undefined;
  const accountId = row.accountId ?? row.registrar;
  const listingPath = '/sales/listings/';
  const listing = async (id: string) => {
    const saved = await read<SalesListingDetail>(listingPath + id);
    if (saved.draft.domain !== name)
      throw new MobileReadError(404, 'Listing unavailable for this holding.');
    return saved;
  };
  const controls = async () => {
    const accounts = await rpc<RegistrarMeta[]>('getRegistrarMetadata');
    const account = accounts.find(
      (a) =>
        a.name === row.registrar &&
        (a.accountId ?? a.name) === accountId &&
        a.enabled &&
        a.configured,
    );
    if (!account || row.source !== 'registrar' || row.parkio || row.departed)
      throw new MobileReadError(
        403,
        'This holding has no connected registrar controls.',
      );
    return account;
  };
  const current = async (account: RegistrarMeta) => {
    const detail = await rpc<Partial<Domain> | null>('readRegistrarSettings', [
      { registrar: account.name, domainName: name, accountId },
    ]);
    if (!detail)
      throw new MobileReadError(503, 'Registrar settings could not be read.');
    return detail;
  };
  const pending = (kind: string) =>
    db
      .prepare(
        'SELECT attempt,expected FROM mobile_registrar_pending WHERE workspace_id=? AND holding=? AND kind=?',
      )
      .bind(workspace, key, kind)
      .first<{ attempt: string; expected: string }>();
  const clear = (kind: string, attempt: string) =>
    db
      .prepare(
        'DELETE FROM mobile_registrar_pending WHERE workspace_id=? AND holding=? AND kind=? AND attempt=?',
      )
      .bind(workspace, key, kind, attempt)
      .run();
  const observe = async (kind: RegistrarOp['kind'], value: Setting | null) => {
    const attempt = await pending(kind);
    if (!attempt) return false;
    if (!same(value, JSON.parse(attempt.expected))) return true;
    await clear(kind, attempt.attempt);
    return false;
  };
  if (cmd.kind === 'load') {
    const folders = await rpc<FoldersSnapshot>('getFolders');
    const purchases = await rpc<Record<string, DomainPurchase>>('getPurchases');
    return {
      imported: imported
        ? {
            registrar: imported.registrar,
            registrarLabel: imported.registrarLabel ?? null,
            createdDate: imported.createdDate ?? null,
            expirationDate: imported.expirationDate ?? null,
            autoRenew: imported.autoRenew ?? null,
          }
        : null,
      notes: purchases[name]?.notes ?? '',
      folder: folders.assignments[name] ?? null,
      folders: folders.folders.map(({ id, name: title }) => ({ id, title })),
    };
  }
  if (cmd.kind === 'notes')
    return (await rpc('setNotes', [name, cmd.value])) ?? { ok: true };
  if (cmd.kind === 'folder') {
    const folders = await rpc<FoldersSnapshot>('getFolders');
    if (cmd.value && !folders.folders.some((f) => f.id === cmd.value))
      throw new MobileReadError(
        409,
        'This folder changed. Refresh the holding.',
      );
    await rpc('assignFolder', [name, cmd.value]);
    return { ok: true };
  }
  if (cmd.kind === 'imported') {
    if (!imported || row.parkio)
      throw new MobileReadError(
        409,
        'This holding is no longer a manual import.',
      );
    await rpc('updateImportedDomain', [name, cmd.fields]);
    return { ok: true };
  }
  if (cmd.kind === 'registrarRead') {
    const account = await controls();
    const available = probes.some(
      (op) => !unsupportedReason(account.name, account.features, op),
    );
    if (available) await budget();
    const detail = available ? await current(account) : {};
    const result = [];
    for (const probe of probes) {
      const kind = probe.kind;
      const value = setting(detail, kind);
      const op =
        kind === 'autoRenew' || kind === 'privacy'
          ? { kind, enabled: value !== true }
          : kind === 'lock'
            ? { kind, locked: value !== true }
            : probe;
      result.push({
        kind,
        value,
        pending: await observe(kind, value),
        unavailable: unsupportedReason(account.name, account.features, op),
      });
    }
    return { settings: result };
  }
  if (cmd.kind === 'listingRead') {
    if (cmd.id) return await listing(cmd.id);
    const page = await read<SalesPage<SalesListing>>(
      '/sales/listings?q=' + encodeURIComponent(name),
    );
    const found = page.items.find((item) => item.draft.domain === name);
    if (!found && page.cursor)
      throw new MobileReadError(
        503,
        'Listing search was incomplete. Open Sales on web.',
      );
    return found ? await listing(found.draft.id) : { draft: null };
  }
  if (cmd.kind === 'listingCreate') {
    const saved = await read<SalesPage<SalesListing>>('/sales/listings', {
      domains: [name],
    });
    return await listing(saved.items[0].draft.id);
  }
  if (cmd.kind === 'listingSave') {
    const saved = await listing(cmd.id);
    const { price, ...patch } = cmd.patch;
    const draft: SaleDraft = {
      ...saved.draft,
      ...patch,
      ...(price === undefined
        ? {}
        : {
            priceSource: price
              ? { kind: 'override', price, reason: 'Owner set asking price' }
              : null,
          }),
    };
    await read(listingPath + cmd.id, { draft, revision: cmd.revision }, 'PUT');
    return await listing(cmd.id);
  }
  if (cmd.kind === 'listingReview') {
    await listing(cmd.id);
    return await read<SalesReview>(
      '/sales/reviews',
      { items: [{ id: cmd.id, revision: cmd.revision }] },
      'POST',
      await reader.canReply(owner.email),
    );
  }
  if (cmd.kind === 'unpublish') {
    await listing(cmd.id);
    await read(listingPath + cmd.id + '/unpublish', { revision: cmd.revision });
    return await listing(cmd.id);
  }
  if (cmd.kind === 'dnsCheck') {
    await dnsBudget();
    if (cmd.id) {
      const saved = await listing(cmd.id);
      const status = await read<SaleDnsStatus>(
        listingPath + cmd.id + '/for-sale-dns',
      );
      if (status.state !== 'ineligible')
        return {
          ...status,
          priceConflict: dnsPriceDisagrees(
            status.evidence?.prices ?? [],
            saved.published?.publicPrice ?? null,
          ),
        };
    }
    await budget();
    const signal = await readSaleSignal(name);
    return {
      state: signal.status,
      record: null,
      evidence: signal,
      observedLinks: signal.contacts
        .filter((c) => c.kind === 'website')
        .map((c) => c.uri),
    };
  }
  if (cmd.kind === 'readiness') {
    if (
      !agentCatalogEnabled(env) ||
      !(await hasSqliteTable(db, 'readiness_results'))
    )
      return { results: [] };
    if (cmd.recheck) {
      const status = await mobileReadinessCheck(env, owner, name);
      if (status !== 200)
        throw new MobileReadError(
          status,
          'Could not check readiness. Try again shortly.',
        );
    }
    const rows = await db
      .prepare(
        'SELECT goal,outcome,checked_at FROM readiness_results WHERE workspace_id=? AND domain=? ORDER BY checked_at DESC',
      )
      .bind(workspace, name)
      .all<{ goal: string; outcome: string; checked_at: number }>();
    return { results: rows.results };
  }

  const change = cmd.change;
  const scope = { key, name, change };
  let summary = '';
  const consume = async () => {
    if (cmd.kind !== 'execute') return;
    if (!(await consumeMobileChange(db, owner, cmd.approval, scope)))
      throw new MobileReadError(
        428,
        'Approval expired or the change differs. Review and confirm again.',
      );
  };
  if (change.kind === 'registrar') {
    const { operation: op, before } = change;
    const account = await controls();
    const reason = unsupportedReason(account.name, account.features, op);
    if (reason) throw new MobileReadError(403, reason);
    const after = desired(op);
    if (typeof before !== typeof after || same(before, after))
      throw new MobileReadError(400, 'Choose a different value.');
    if (await pending(op.kind))
      throw new MobileReadError(
        409,
        'Recheck the provider before making another change.',
      );
    summary =
      settingLabels[op.kind] +
      ' · ' +
      name +
      '\n' +
      account.displayName +
      ' · ' +
      (account.accountLabel || accountId) +
      '\nFrom ' +
      shown(before) +
      '\nTo ' +
      shown(after) +
      (op.kind === 'privacy' && !op.enabled
        ? '\nTurning privacy off can expose your WHOIS contact details.'
        : '') +
      (op.kind === 'lock' && !op.locked
        ? '\nUnlocking allows this domain to transfer.'
        : '');
    if (cmd.kind === 'execute') {
      await consume();
      await budget();
      const observed = setting(await current(account), op.kind);
      if (!same(observed, before))
        throw new MobileReadError(
          409,
          'Registrar settings changed. Read the current values again.',
        );
      const target = { registrar: account.name, accountId, domainName: name };
      const args = [target, op];
      const policy = transactionPolicy('applyDomainOp', args);
      if (policy !== 'approve' && policy !== 'routine')
        throw new MobileReadError(403);
      const attempt = crypto.randomUUID();
      const claimed = await db
        .prepare(
          'INSERT INTO mobile_registrar_pending(workspace_id,holding,kind,attempt,expected,started) VALUES (?,?,?,?,?,?) ON CONFLICT DO NOTHING RETURNING attempt',
        )
        .bind(
          workspace,
          key,
          op.kind,
          attempt,
          JSON.stringify(after),
          Date.now(),
        )
        .first();
      if (!claimed)
        throw new MobileReadError(
          409,
          'A registrar update is already pending.',
        );
      try {
        const result =
          policy === 'routine'
            ? await rpc<DomainOpResult>('applyDomainOp', args)
            : (
                await read<{ result: DomainOpResult }>(
                  '/api/owner-transaction',
                  { method: 'applyDomainOp', args },
                )
              ).result;
        if (result.status !== 'unknown' && result.status !== 'ok') {
          await clear(op.kind, attempt);
          return { status: result.status, message: result.message };
        }
        const value = setting(await current(account), op.kind);
        if (same(value, after)) {
          await clear(op.kind, attempt);
          return { status: 'ok', value };
        }
      } catch {
        // Keep the pending row across process, connection and device loss.
      }
      return {
        status: 'unknown',
        message:
          'Submission needs provider readback. Recheck before another change.',
      };
    }
  } else if (change.kind === 'publish') {
    const saved = await listing(change.id);
    const review = await read<SalesReview>('/sales/reviews/' + change.review);
    const item = review.items.length === 1 ? review.items[0] : null;
    if (
      !item ||
      item.id !== change.id ||
      item.after.domain !== name ||
      item.revision !== saved.revision ||
      item.operationalRevision !== saved.operationalRevision ||
      review.expiresAt <= Date.now()
    )
      throw new MobileReadError(
        409,
        'Publication review expired or the listing changed.',
      );
    const price = item.after.publicPrice;
    summary =
      'Publish ' +
      name +
      '\n' +
      item.after.mode +
      ' · ' +
      (price ? price.currency + ' ' + price.amount : 'No public asking price') +
      (item.after.publicMinimumOffer
        ? '\nMinimum offer ' +
          item.after.publicMinimumOffer.currency +
          ' ' +
          item.after.publicMinimumOffer.amount
        : '') +
      (item.after.destination
        ? '\nBuyer destination ' + item.after.destination.url
        : '') +
      (item.includeInShop ? '\nInclude in Sales shop' : '') +
      (item.after.allowQuestions ? '\nBuyer questions enabled' : '');
    if (cmd.kind === 'execute') {
      await consume();
      await read(
        '/sales/publications',
        { reviewId: review.id },
        'POST',
        await reader.canReply(owner.email),
      );
      return await listing(change.id);
    }
  } else {
    await dnsBudget();
    await listing(change.id);
    if (cmd.kind === 'prepare') {
      // The tenant reissues a plan for the exact currently qualified zone.
      // Prepare returns the matching plan and the approval binds that token.
      const status = await read<SaleDnsStatus>(
        listingPath + change.id + '/for-sale-dns',
      );
      if (!status.plan || !status.record || status.plan.token !== change.plan)
        throw new MobileReadError(
          409,
          'DNS changed. Recheck before adding a record.',
        );
      summary =
        'Append TXT at ' +
        status.record.name +
        '\n' +
        status.record.value +
        '\nProvider ' +
        status.plan.provider;
      return prepareMobileChange(db, owner, scope, summary);
    }
    await consume();
    return await read(
      listingPath + change.id + '/for-sale-dns',
      { token: change.plan },
      'POST',
      false,
      true,
    );
  }
  return prepareMobileChange(db, owner, scope, summary);
}
