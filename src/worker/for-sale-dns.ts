import { z } from 'zod';
import { readSaleSignal } from '../agent-readiness/sale-signal';
import {
  discoverLanderZone,
  landerDnsProvider,
} from '../core/services/lander-dns-provider';
import { LanderDnsError } from '../core/services/lander-dns-connection';
import {
  saleDnsRecord,
  type ForSaleDnsRecordData,
  type SaleDnsStatus,
} from '../shared/for-sale-dns';
import type { DnsSnapshot } from '../shared/lander-connection';
import { SalesError } from '../shared/sales-review';
import { hasSqliteTable } from '../shared/sqlite-schema';
import type { SalesStore, SavedSale } from './sales-store';
import { D1ReadGuard } from './storage/d1-doc-store';

type Attempt = {
  attempt_id: string;
  record_key: string;
  state: 'submitting' | 'accepted' | 'uncertain' | 'observed';
};
type Provider = DnsSnapshot['provider'];
type Setup = { status: SaleDnsStatus; snapshot?: DnsSnapshot; ttl?: number };

const providerSchema = z.enum(['cloudflare', 'dynadot']);
const providerAccessSchema = z.union([
  z.array(providerSchema).max(2),
  z.strictObject({
    provider: providerSchema,
    domain: z.string().min(1).max(253),
    expiresAt: z.number().int().positive(),
  }),
]);

function providerAccess(value?: string): z.infer<typeof providerAccessSchema> {
  try {
    return providerAccessSchema.parse(JSON.parse(value ?? '[]'));
  } catch {
    return [];
  }
}

function nativeTxt(content: string) {
  return content.replace(/^"(.*)"$/u, '$1');
}

function isSaleTxt(content: string) {
  return /^v=FORSALE/i.test(nativeTxt(content));
}

function normalizedOwner(name: string) {
  return name.toLowerCase().replace(/\.$/u, '');
}

export class ForSaleDns {
  private readonly access: ReturnType<typeof providerAccess>;

  constructor(
    private readonly store: SalesStore,
    private readonly publicOrigin: string | undefined,
    providerSetting?: string,
    private readonly fetcher: typeof fetch = fetch,
  ) {
    this.access = providerAccess(providerSetting);
  }

  private providersFor(domain: string): Provider[] {
    if (Array.isArray(this.access)) return this.access;
    const { provider, domain: allowedDomain, expiresAt } = this.access;
    return domain === allowedDomain && expiresAt > Date.now() ? [provider] : [];
  }

  private record(saved: SavedSale) {
    return this.publicOrigin ? saleDnsRecord(saved, this.publicOrigin) : null;
  }

  private async publicStatus(
    record: ForSaleDnsRecordData,
  ): Promise<SaleDnsStatus> {
    const signal = await readSaleSignal(record.domain, this.fetcher);
    const matches = signal.contacts.some(
      (contact) => contact.kind === 'website' && contact.uri === record.url,
    );
    const multiple = signal.contacts.some(
      (contact) => contact.uri !== record.url,
    );

    return {
      state:
        signal.status === 'unavailable'
          ? 'unavailable'
          : matches
            ? multiple
              ? 'multiple'
              : 'verified'
            : signal.status === 'published' ||
                signal.dns.records.some(isSaleTxt)
              ? 'conflict'
              : 'missing',
      record,
      checkedAt: signal.checkedAt,
      evidence: {
        domain: signal.domain,
        status: signal.status,
        contacts: signal.contacts,
        prices: signal.prices,
        checkedAt: signal.checkedAt,
      },
      observedLinks: signal.contacts
        .filter((contact) => contact.kind === 'website')
        .map((contact) => contact.uri),
    };
  }

  private attempt(id: string) {
    return this.store.db
      .prepare(
        'SELECT attempt_id,record_key,state FROM sale_dns_attempts WHERE listing_id=?',
      )
      .bind(id)
      .first<Attempt>();
  }

  private async setAttempt(
    id: string,
    attempt: string,
    state: Attempt['state'],
  ) {
    await this.store.db
      .prepare(
        'UPDATE sale_dns_attempts SET state=? WHERE listing_id=? AND attempt_id=?',
      )
      .bind(state, id, attempt)
      .run();
  }

  private key(record: ForSaleDnsRecordData) {
    return this.store.hash(
      'for-sale-dns-record',
      record.name + '\n' + record.value,
    );
  }

  private async setup(
    id: string,
    saved: SavedSale,
    record: ForSaleDnsRecordData,
  ): Promise<Setup> {
    const status = await this.publicStatus(record);
    if (!(await hasSqliteTable(this.store.db, 'sale_dns_attempts')))
      return { status };

    const [key, attempt] = await Promise.all([
      this.key(record),
      this.attempt(id),
    ]);
    if (status.state === 'verified' || status.state === 'multiple') {
      if (attempt?.record_key === key && attempt.state !== 'observed')
        await this.setAttempt(id, attempt.attempt_id, 'observed');
      return { status };
    }
    if (status.state !== 'missing') return { status };
    const providers = this.providersFor(record.domain);
    if (!providers.length)
      return {
        status:
          attempt && attempt.state !== 'observed'
            ? { ...status, state: 'pending' }
            : status,
      };

    let snapshot: DnsSnapshot;
    // Call Workers fetch without the DNS service as its receiver.
    const fetcher = this.fetcher;
    const deadline = AbortSignal.timeout(9000);
    try {
      snapshot = await discoverLanderZone(
        record.domain,
        (input, init) =>
          fetcher(input, {
            ...init,
            signal: init?.signal
              ? AbortSignal.any([deadline, init.signal])
              : deadline,
          }),
        providers,
        'sale-record',
      );
    } catch (error) {
      if (attempt && attempt.state !== 'observed')
        return { status: { ...status, state: 'pending' } };
      return {
        status: {
          ...status,
          state:
            error instanceof LanderDnsError && error.code === 'DNS_ACCOUNT'
              ? 'missing'
              : 'review',
        },
      };
    }

    const atOwner = snapshot.records.filter(
      (row) => normalizedOwner(row.name) === record.name,
    );
    if (
      atOwner.some(
        (row) => row.type === 'TXT' && nativeTxt(row.content) === record.value,
      )
    ) {
      if (attempt?.record_key === key && attempt.state !== 'observed')
        await this.setAttempt(id, attempt.attempt_id, 'observed');
      return { status: { ...status, state: 'pending' } };
    }
    if (atOwner.some((row) => row.type !== 'TXT' || isSaleTxt(row.content)))
      return { status: { ...status, state: 'conflict' } };
    // An unresolved use of this listing may still arrive at the provider.
    if (attempt && attempt.state !== 'observed')
      return { status: { ...status, state: 'pending' } };

    const ttls = new Set(atOwner.map((row) => row.ttl));
    const ttl =
      snapshot.provider === 'dynadot'
        ? Number(snapshot.settings.ttl)
        : (atOwner[0]?.ttl ?? 300);
    if (!Number.isSafeInteger(ttl) || ttl <= 0 || ttls.size > 1)
      return { status: { ...status, state: 'review' } };
    const token = await this.store.hash(
      'for-sale-dns-plan',
      JSON.stringify([
        id,
        saved.published?.revision,
        saved.operationalRevision,
        key,
        snapshot.provider,
        snapshot.accountId,
        snapshot.providerAccountId,
        snapshot.zoneId,
        snapshot.nameservers,
        ttl,
      ]),
    );
    return {
      status: { ...status, plan: { provider: snapshot.provider, token } },
      snapshot,
      ttl,
    };
  }

  async check(id: string): Promise<SaleDnsStatus> {
    const listing = await this.store.get(id);
    const record = this.record(listing);
    return record
      ? (await this.setup(id, listing, record)).status
      : { state: 'ineligible', record: null };
  }

  async add(id: string, token: string): Promise<SaleDnsStatus> {
    const saved = await this.store.get(id);
    const record = this.record(saved);
    if (!record) return { state: 'ineligible', record: null };
    const { status, snapshot, ttl } = await this.setup(id, saved, record);
    if (!snapshot || !ttl) return status;
    if (token !== status.plan?.token)
      throw new SalesError(
        'DNS_PLAN_CHANGED',
        'The listing or DNS provider changed. Check discovery again before adding the link.',
        409,
      );

    const attemptId = crypto.randomUUID();
    const recordKey = await this.key(record);
    const inserted = await this.store.db
      .prepare(
        `INSERT INTO sale_dns_attempts (listing_id,attempt_id,record_key,state)
        VALUES (?,?,?,'submitting')
        ON CONFLICT(listing_id) DO UPDATE SET attempt_id=excluded.attempt_id,
          record_key=excluded.record_key,state=excluded.state
        WHERE sale_dns_attempts.state='observed'
        RETURNING attempt_id`,
      )
      .bind(id, attemptId, recordKey)
      .first<{ attempt_id: string }>();
    if (!inserted) return { ...status, state: 'pending', plan: undefined };

    let admitted = false;
    const { db } = this.store;
    const guard = new D1ReadGuard(
      db,
      () =>
        db
          .prepare(
            `SELECT 1 FROM sale_dns_attempts a
             JOIN sale_drafts d ON d.id=a.listing_id
             JOIN published_sales p ON p.id=a.listing_id
             WHERE a.listing_id=? AND a.attempt_id=? AND a.record_key=?
             AND a.state='submitting' AND d.operational_revision=?
             AND p.revision=? AND p.domain=? AND d.availability='available'
             AND d.control_expires_at>?`,
          )
          .bind(
            id,
            attemptId,
            recordKey,
            saved.operationalRevision,
            saved.published?.revision ?? null,
            record.domain,
            Date.now(),
          ),
      () =>
        this.providersFor(record.domain).includes(snapshot.provider) &&
        this.record(saved)?.value === record.value,
    );
    const provider = landerDnsProvider(
      snapshot,
      this.fetcher,
      Object.assign(guard, {
        onAdmitted: () => {
          admitted = true;
        },
      }),
    );
    try {
      await provider.write(snapshot, {
        before: null,
        after: {
          type: 'TXT',
          name: record.name,
          ttl,
          content:
            snapshot.provider === 'cloudflare'
              ? '"' + record.value + '"'
              : record.value,
        },
      });
    } catch (error) {
      if (
        !admitted ||
        (snapshot.provider === 'cloudflare' &&
          error instanceof LanderDnsError &&
          error.code === 'DNS_ACCESS' &&
          !error.uncertain)
      ) {
        await this.store.db
          .prepare(
            'DELETE FROM sale_dns_attempts WHERE listing_id=? AND attempt_id=?',
          )
          .bind(id, attemptId)
          .run();
        return { ...status, state: 'review', plan: undefined };
      }
      await this.setAttempt(id, attemptId, 'uncertain');
      return {
        ...status,
        state: 'pending',
        attemptedProvider: snapshot.provider,
        plan: undefined,
      };
    }

    // Provider acknowledgement alone is never a public DNS success state.
    await this.setAttempt(id, attemptId, 'accepted');
    const after = await this.publicStatus(record);
    after.attemptedProvider = snapshot.provider;
    if (after.state === 'verified' || after.state === 'multiple')
      await this.setAttempt(id, attemptId, 'observed');
    return after.state === 'missing' || after.state === 'unavailable'
      ? { ...after, state: 'pending' }
      : after;
  }
}
