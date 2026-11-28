import { SQLITE_NOW_MS } from './storage/sqlite-clock';
import { z } from 'zod';
import { revisedCertificatePlan } from './lander-certificate-review';
import { toUnicode } from '../shared/domain-name';
import { canonicalDomain } from '../shared/publication';
import { hasSqliteTable } from '../shared/sqlite-schema';
import { emptySale } from '../shared/hosted-sales';
import {
  SalesError,
  matchLanderPublicationReviewItem,
} from '../shared/sales-review';
import { SalesStore, type SaleObserver } from './sales-store';
import {
  canonicalJson,
  landerPlanSchema,
  dnsSnapshotSchema,
  hostingPlanSchema,
  landerDnsProgress,
  type LanderHostingPlan,
  type LanderJobView,
  type LanderSelection,
  type DnsSnapshot,
  type LanderPlan,
} from '../shared/lander-connection';
import {
  type landerItemRefSchema,
  type landerWorkAuthoritySchema,
} from '../shared/lander-work';
import {
  LanderDnsError,
  isDnsAdmissionError,
  expiredDnsLease,
} from '../core/services/lander-dns-connection';
import { D1ReadGuard } from './storage/d1-doc-store';
import { timingSafeEqualStrings } from './keys';
import {
  discoverLanderZone,
  landerDnsProvider,
} from '../core/services/lander-dns-provider';
import {
  observeDnsChange,
  planLanderDns,
  isLanderWebChange,
} from '../core/services/lander-dns-plan';

const payloadSchema = z
  .object({
    domain: z.string(),
    snapshot: dnsSnapshotSchema.optional(),
    preparationHosts: z.array(hostingPlanSchema).length(2).optional(),
    plan: landerPlanSchema.optional(),
    write: z
      .object({
        index: z.number().int(),
        state: z.enum(['intent', 'verified']),
        record: z.record(z.string(), z.unknown()).nullable().optional(),
      })
      .optional(),
    restoreIndex: z.number().int().optional(),
    restoreIntent: z.number().int().optional(),
  })
  .strict();
interface Item {
  job_id: string;
  ordinal: number;
  domain_hash: string;
  listing_id: string | null;
  state: string;
  sealed: string;
  digest: string | null;
  generation: string;
  lease: string | null;
  lease_until: number;
  due_at: number;
  reason: string | null;
}
type ItemRef = z.infer<typeof landerItemRefSchema>;
type WorkItem = Item & { job_state: string };
type ClaimedItem = Item & { lease: string };
type ReviewedItem = { item: Item; plan: LanderPlan; digest: string };
const ownsItem = `job_id=? AND ordinal=? AND generation=? AND lease=? AND lease_until>${SQLITE_NOW_MS}`;
const preparingJob =
  "EXISTS(SELECT 1 FROM lander_jobs j WHERE j.id=lander_items.job_id AND j.state='preparing')";
const scheduledWork =
  "FROM lander_items i JOIN lander_jobs j ON j.id=i.job_id WHERE ((j.state='preparing' AND i.state='preparing') OR (j.state IN ('running','restoring') AND i.state NOT IN ('held','live','cancelled','restored','conflict')))";
const availableWork = `${scheduledWork} AND i.due_at<=${SQLITE_NOW_MS} AND i.lease_until<=${SQLITE_NOW_MS}`;
const workCheckpoint = `job_id=? AND ordinal=? AND generation=? AND state=? AND sealed=? AND listing_id IS ? AND due_at=? AND due_at<=${SQLITE_NOW_MS} AND lease_until<=${SQLITE_NOW_MS} AND EXISTS(SELECT 1 FROM lander_jobs WHERE id=lander_items.job_id AND state=?)`;
const listingRetirementsTable = 'lander_listing_retirements';
const reviewedListingsTable = 'lander_reviewed_listings';
type ItemAlias = 'i' | 'lander_items';
type WorkSchema = { retirementReceipts: boolean; reviewedListings: boolean };

function matchingListing(item: ItemAlias) {
  return `EXISTS(SELECT 1 FROM sale_drafts d WHERE d.id=${item}.listing_id AND d.domain_hash=${item}.domain_hash)`;
}
function recordedRetirement(item: ItemAlias) {
  return `EXISTS(SELECT 1 FROM ${listingRetirementsTable} retired
    WHERE retired.job_id=${item}.job_id AND retired.ordinal=${item}.ordinal AND retired.generation=${item}.generation
    AND (${item}.listing_id IS NULL OR retired.listing_id=${item}.listing_id)
    AND retired.domain_hash=${item}.domain_hash)`;
}
function hasCurrentListing(item: ItemAlias, schema: WorkSchema) {
  return `((${item}.listing_id IS NULL OR ${matchingListing(item)})
    ${schema.retirementReceipts ? 'AND NOT ' + recordedRetirement(item) : ''})`;
}
function reviewedCheckpoint(item: ItemAlias) {
  return `a.job_id=${item}.job_id AND a.ordinal=${item}.ordinal AND a.generation=${item}.generation
    AND a.item_digest=${item}.digest AND a.listing_id=${item}.listing_id`;
}
function completeReviewedCheckpoint(item: ItemAlias) {
  return `(${reviewedCheckpoint(item)} AND (a.publication_review_id IS NULL OR a.private_operational_revision IS NOT NULL))`;
}
function currentPublishedPage(revision: '?' | 'a.publication_revision') {
  return `p.revision=${revision} AND d.availability='available'`;
}
function hasReviewedListing(item: ItemAlias, schema: WorkSchema) {
  if (!schema.reviewedListings) return '0';
  return `EXISTS(SELECT 1 FROM ${reviewedListingsTable} a
    JOIN sale_drafts d ON d.id=a.listing_id AND d.domain_hash=${item}.domain_hash
    LEFT JOIN published_sales p ON p.id=d.id
    WHERE ${reviewedCheckpoint(item)} AND d.revision=a.draft_revision
    AND ((${currentPublishedPage('a.publication_revision')}) OR (p.id IS NULL
    AND d.operational_revision=a.private_operational_revision AND EXISTS(
      SELECT 1 FROM sales_reviews sr WHERE sr.id=a.publication_review_id AND sr.consumed_at IS NULL
    ))))`;
}
function currentWorkListing(item: ItemAlias, schema: WorkSchema) {
  return `EXISTS(SELECT 1 FROM lander_jobs j WHERE j.id=${item}.job_id
    AND (j.state='restoring' OR (${hasCurrentListing(item, schema)}
      AND (j.state='preparing' OR (j.state='running' AND ${hasReviewedListing(item, schema)})))))`;
}
const retiredWorkReason =
  'The Sales listing was removed. Restore the retained connection before continuing.';
const changedListingReason =
  'The listing or public terms changed, or the page is unavailable. Review a fresh connection.';

function workCheckpointValues(item: WorkItem) {
  return [
    item.job_id,
    item.ordinal,
    item.generation,
    item.state,
    item.sealed,
    item.listing_id,
    item.due_at,
    item.job_state,
  ];
}

interface Job {
  id: string;
  selection_hash: string;
  state: string;
  total: number;
  digest: string | null;
  expires_at: number;
}
export class LanderJobs {
  constructor(
    readonly store: SalesStore,
    readonly observe: SaleObserver,
    readonly fetcher: typeof fetch = fetch,
    readonly allowedDnsProviders: ReadonlyArray<DnsSnapshot['provider']> = [
      'cloudflare',
    ],
    readonly qualificationFixture?: { domain: string; accountId: string },
  ) {}
  private dnsAllowed(
    snapshot: Pick<DnsSnapshot, 'provider' | 'domain' | 'accountId'>,
  ) {
    const fixture = this.qualificationFixture;
    return (
      this.allowedDnsProviders.includes(snapshot.provider) ||
      (!!fixture &&
        snapshot.provider === 'dynadot' &&
        snapshot.domain === fixture.domain &&
        snapshot.accountId === fixture.accountId)
    );
  }
  private providersFor(domain: string) {
    return this.qualificationFixture?.domain === domain
      ? [...new Set([...this.allowedDnsProviders, 'dynadot' as const])]
      : this.allowedDnsProviders;
  }
  async create(
    selection: LanderSelection,
    id: string,
    inventory: () => Promise<string[]>,
  ) {
    const selectionHash = await this.store.hash(
      'lander-selection',
      canonicalJson(selection),
    );
    const existing = await this.store.db
      .prepare('SELECT selection_hash FROM lander_jobs WHERE id=?')
      .bind(id)
      .first<{ selection_hash: string }>();
    if (existing) {
      if (existing.selection_hash !== selectionHash)
        throw new SalesError(
          'REQUEST_CHANGED',
          'This request key belongs to another selection.',
          409,
        );
      return this.get(id);
    }
    let domains: string[] = [];
    if (selection.kind === 'domains') {
      const authorized = new Set(await inventory());
      domains = [...new Set(selection.domains.map(canonicalDomain))].sort();
      if (domains.some((d) => !authorized.has(d)))
        throw new SalesError(
          'NOT_IN_INVENTORY',
          'Select domains from the current portfolio.',
          403,
        );
    } else if (selection.kind === 'listings') {
      for (const id of [...new Set(selection.ids)])
        domains.push((await this.store.get(id)).draft.domain);
    } else {
      // Resolve every server page once. The resulting immutable rows, never a
      // live filter or browser page, are the authority for this job.
      let cursor: string | null = '';
      const query = selection.q.toLowerCase();
      const matching = (await inventory()).filter(
        (d) => d.includes(query) || toUnicode(d).toLowerCase().includes(query),
      );
      do {
        const page = await this.store.list(cursor, 100, {
          ...selection,
          domains: matching,
        });
        domains.push(...page.items.map((i) => i.draft.domain));
        cursor = page.cursor;
        if (domains.length > 20000)
          throw new SalesError(
            'SELECTION_LIMIT',
            'The explicit manifest limit is 20,000 names. Narrow the selection; nothing was queued.',
          );
      } while (cursor !== null);
    }
    domains = [...new Set(domains)].sort();
    if (!domains.length || domains.length > 20000)
      throw new SalesError(
        'SELECTION_LIMIT',
        'Select 1–20,000 distinct names. Nothing was queued.',
      );
    const now = Date.now();
    // Building is not executable. A failed freeze cannot admit a partial set.
    await this.store.db
      .prepare(
        "INSERT INTO lander_jobs(id,selection_hash,state,total,expires_at,created_at,updated_at) VALUES(?,?,'building',?,?,?,?)",
      )
      .bind(id, selectionHash, domains.length, now + 3600000, now, now)
      .run();
    for (let start = 0; start < domains.length; start += 50) {
      const writes: D1PreparedStatement[] = [];
      for (const [offset, domain] of domains
        .slice(start, start + 50)
        .entries()) {
        const ordinal = start + offset,
          hash = await this.store.hash('domain', domain),
          generation = crypto.randomUUID();
        writes.push(
          this.store.db
            .prepare(
              "INSERT INTO lander_items(job_id,ordinal,domain_hash,state,sealed,generation) VALUES(?,?,?,'preparing',?,?)",
            )
            .bind(
              id,
              ordinal,
              hash,
              await this.store.seal({ domain }),
              generation,
            ),
        );
      }
      await this.store.db.batch(writes);
    }
    const count = await this.store.db
      .prepare('SELECT count(*) AS n FROM lander_items WHERE job_id=?')
      .bind(id)
      .first<{ n: number }>();
    if (count?.n !== domains.length)
      throw new SalesError(
        'MANIFEST_INCOMPLETE',
        'The exact selection was not frozen. Nothing is executable.',
        409,
      );
    await this.store.db
      .prepare(
        "UPDATE lander_jobs SET state='preparing' WHERE id=? AND state='building'",
      )
      .bind(id)
      .run();
    return this.get(id);
  }
  async job(id: string) {
    const r = await this.store.db
      .prepare('SELECT * FROM lander_jobs WHERE id=?')
      .bind(id)
      .first<Job>();
    if (!r) throw new SalesError('MISSING', 'Connection job not found.', 404);
    return r;
  }
  async summaryDomain(id: string): Promise<string | null> {
    const row = await this.store.db
      .prepare(
        'SELECT sealed FROM lander_items WHERE job_id=? ORDER BY ordinal LIMIT 1',
      )
      .bind(id)
      .first<{ sealed: string }>();
    return row
      ? (await this.store.open(row.sealed, payloadSchema)).domain
      : null;
  }
  async get(id: string, cursor = -1): Promise<LanderJobView> {
    const j = await this.job(id),
      counts = await this.store.db
        .prepare(
          'SELECT state,count(*) AS count FROM lander_items WHERE job_id=? GROUP BY state',
        )
        .bind(id)
        .all<{ state: string; count: number }>();
    const rows = await this.store.db
      .prepare(
        'SELECT * FROM lander_items WHERE job_id=? AND ordinal>? ORDER BY ordinal LIMIT 101',
      )
      .bind(id, cursor)
      .all<Item>();
    const items = await Promise.all(
      rows.results.slice(0, 100).map(async (r) => {
        const p = await this.store.open(r.sealed, payloadSchema);
        return {
          ordinal: r.ordinal,
          domain: p.domain,
          state: r.state,
          reason: r.reason,
          ...(p.plan
            ? {
                publication: p.plan.publication,
                publishes: !!p.plan.publicationReview,
                changes: p.plan.changes,
                dnsProgress: landerDnsProgress(
                  p.plan.changes.length,
                  p.write,
                  p.restoreIndex,
                ),
                hosts: p.plan.hosts.map((h) => ({
                  hostname: h.hostname,
                  epoch: h.epoch,
                })),
              }
            : {}),
        };
      }),
    );
    return {
      id,
      state: j.state,
      digest: j.digest,
      total: j.total,
      counts: counts.results,
      expiresAt: j.expires_at,
      items,
      cursor: rows.results.length > 100 ? rows.results[99].ordinal : null,
    };
  }
  private async reviewedListingsReady() {
    return Boolean(
      await this.store.db
        .prepare(
          "SELECT 1 FROM pragma_table_info('lander_reviewed_listings') WHERE name='private_operational_revision'",
        )
        .first(),
    );
  }

  private async workSchema(): Promise<WorkSchema> {
    const [retirementReceipts, reviewedListings] = await Promise.all([
      hasSqliteTable(this.store.db, listingRetirementsTable),
      this.reviewedListingsReady(),
    ]);
    return { retirementReceipts, reviewedListings };
  }

  private recordReviewedListing(
    item: Pick<Item, 'job_id' | 'ordinal' | 'generation'>,
    plan: LanderPlan,
    sealed: string,
    digest: string,
    privateRevision: string | null,
  ) {
    return this.store.db
      .prepare(
        `INSERT INTO ${reviewedListingsTable}
         (job_id,ordinal,generation,item_digest,listing_id,draft_revision,publication_revision,publication_review_id,private_operational_revision)
         SELECT job_id,ordinal,generation,digest,listing_id,?,?,?,?
         FROM lander_items WHERE job_id=? AND ordinal=? AND generation=? AND listing_id=? AND sealed=? AND digest=?
         ON CONFLICT(job_id,ordinal) DO UPDATE SET generation=excluded.generation,
         item_digest=excluded.item_digest,listing_id=excluded.listing_id,draft_revision=excluded.draft_revision,
         publication_revision=excluded.publication_revision,publication_review_id=excluded.publication_review_id,
         private_operational_revision=excluded.private_operational_revision`,
      )
      .bind(
        plan.revision,
        plan.publication.revision,
        plan.publicationReview,
        privateRevision,
        item.job_id,
        item.ordinal,
        item.generation,
        plan.listing,
        sealed,
        digest,
      );
  }

  private async privateReviewRevisions(plans: LanderPlan[]) {
    const reviews = await this.store.reviews(
      plans.flatMap((plan) =>
        plan.publicationReview ? [plan.publicationReview] : [],
      ),
    );
    return plans.map((plan) => {
      if (!plan.publicationReview) return null;
      return (
        matchLanderPublicationReviewItem(reviews.get(plan.publicationReview), {
          listingId: plan.listing,
          draftRevision: plan.revision,
          publicationRevision: plan.publication.revision,
        })?.operationalRevision ?? null
      );
    });
  }

  private async verifiedReviewedItem(
    item: Item,
    payload: z.infer<typeof payloadSchema>,
  ): Promise<ReviewedItem | null> {
    const plan = payload.plan;
    if (
      !plan ||
      plan.domain !== payload.domain ||
      plan.listing !== item.listing_id ||
      item.digest !==
        (await this.store.hash('lander-item', canonicalJson(plan)))
    )
      return null;
    return { item, plan, digest: item.digest };
  }

  private async recoverReviewedListings(checkpoints: (ReviewedItem | null)[]) {
    const verified = checkpoints.filter((checkpoint) => checkpoint !== null);
    if (!verified.length) return;
    const revisions = await this.privateReviewRevisions(
      verified.map(({ plan }) => plan),
    );
    await this.store.atomic(
      verified.map(({ item, plan, digest }, index) =>
        this.recordReviewedListing(
          item,
          plan,
          item.sealed,
          digest,
          revisions[index],
        ),
      ),
    );
  }

  private async claimItem(
    ref: ItemRef,
    phase: 'discovery' | 'step',
    schema: WorkSchema,
    authorized?: WorkItem,
  ): Promise<ClaimedItem | null> {
    const selection =
      phase === 'discovery'
        ? `state='preparing' AND ${preparingJob}`
        : "state NOT IN ('held','ready','live','cancelled','restored','conflict') AND EXISTS(SELECT 1 FROM lander_jobs j WHERE j.id=job_id AND j.state IN ('preparing','running','restoring'))";
    return this.store.db
      .prepare(
        `UPDATE lander_items SET lease=?,lease_until=${SQLITE_NOW_MS}+? WHERE job_id=? AND ordinal=? AND generation=? AND lease_until<=${SQLITE_NOW_MS} AND ${selection} AND ${currentWorkListing('lander_items', schema)}${authorized ? ` AND ${workCheckpoint}` : ''} RETURNING *`,
      )
      .bind(
        crypto.randomUUID(),
        120000,
        ref.job,
        ref.ordinal,
        ref.generation,
        ...(authorized ? workCheckpointValues(authorized) : []),
      )
      .first<ClaimedItem>();
  }

  private async releaseItem(item: ClaimedItem): Promise<void> {
    await this.store.db
      .prepare(
        'UPDATE lander_items SET lease=NULL,lease_until=0 WHERE job_id=? AND ordinal=? AND lease=?',
      )
      .bind(item.job_id, item.ordinal, item.lease)
      .run();
  }

  private async prepareItem(ref: ItemRef, schema: WorkSchema) {
    const item = await this.claimItem(ref, 'discovery', schema);
    if (!item) return null;
    const itemArgs = [item.job_id, item.ordinal, item.generation, item.lease];
    try {
      const checkpoint = `${ownsItem} AND state='preparing' AND ${preparingJob}
        AND ${hasCurrentListing('lander_items', schema)}`;
      const p = await this.store.open(item.sealed, payloadSchema);
      let sealed = item.sealed;
      let listing = item.listing_id;
      if (!listing) {
        const saved = await this.store.db
          .prepare('SELECT id FROM sale_drafts WHERE domain_hash=?')
          .bind(item.domain_hash)
          .first<{ id: string }>();
        if (saved) listing = saved.id;
        else {
          const draft = emptySale(p.domain, 'unreviewed');
          draft.priceSource = null;
          try {
            await this.store.save(
              draft,
              null,
              this.store.guard(
                `EXISTS(SELECT 1 FROM lander_items WHERE ${checkpoint} AND listing_id IS NULL)`,
                itemArgs,
              ),
            );
          } catch (error) {
            if (
              error instanceof SalesError &&
              error.code === 'REVISION_CHANGED'
            )
              return null;
            throw error;
          }
          listing = draft.id;
        }
        const attached = await this.store.db
          .prepare(`UPDATE lander_items SET listing_id=? WHERE ${checkpoint}`)
          .bind(listing, ...itemArgs)
          .run();
        if (attached.meta.changes !== 1) return null;
      }
      if (!p.snapshot) {
        try {
          const saved = await this.store.get(listing);
          const observation = await this.observe(saved.draft);
          if (
            !observation.available ||
            observation.transactionState ||
            observation.controlExpiresAt <= Date.now() ||
            ['sold', 'sale-pending', 'control-lost'].includes(
              saved.availability,
            )
          )
            throw new SalesError(
              'CONTROL_UNCERTAIN',
              observation.reason ??
                'Refresh exact domain ownership before preparing hosting.',
              409,
            );
          p.snapshot = await discoverLanderZone(
            p.domain,
            this.fetcher,
            this.providersFor(p.domain),
          );
          sealed = await this.store.seal(p);
          const savedSnapshot = await this.store.db
            .prepare(`UPDATE lander_items SET sealed=? WHERE ${checkpoint}`)
            .bind(sealed, ...itemArgs)
            .run();
          if (savedSnapshot.meta.changes !== 1) return null;
        } catch (error) {
          const held = await this.store.db
            .prepare(
              `UPDATE lander_items SET state='held',reason=? WHERE ${checkpoint}`,
            )
            .bind(
              error instanceof SalesError || error instanceof LanderDnsError
                ? error.message
                : 'The DNS account or provider could not be qualified.',
              ...itemArgs,
            )
            .run();
          if (held.meta.changes === 1) await this.finalize(item.job_id);
          return null;
        }
      }
      return { listing, payload: p, sealed };
    } finally {
      await this.releaseItem(item);
    }
  }

  private workAuthority(item: WorkItem) {
    return this.store.hash(
      'lander-work',
      canonicalJson(workCheckpointValues(item)),
    );
  }

  private async authorizedWork(
    ref: ItemRef,
    authority: string,
    schema: WorkSchema,
  ) {
    const item = await this.store.db
      .prepare(
        `SELECT i.*,j.state AS job_state ${availableWork} AND i.job_id=? AND i.ordinal=? AND i.generation=? AND ${currentWorkListing('i', schema)}`,
      )
      .bind(ref.job, ref.ordinal, ref.generation)
      .first<WorkItem>();
    if (
      !item?.listing_id ||
      !(await timingSafeEqualStrings(await this.workAuthority(item), authority))
    )
      return null;
    return item;
  }

  private currentWork(item: WorkItem, schema: WorkSchema) {
    return this.store.db
      .prepare(
        `SELECT 1 FROM lander_items WHERE ${workCheckpoint} AND ${currentWorkListing('lander_items', schema)}`,
      )
      .bind(...workCheckpointValues(item))
      .first();
  }

  async isWorkCurrent(ref: z.infer<typeof landerWorkAuthoritySchema>) {
    const schema = await this.workSchema();
    const item = await this.authorizedWork(ref, ref.authority, schema);
    return item !== null && (await this.currentWork(item, schema)) !== null;
  }

  async work() {
    const schema = await this.workSchema();
    const indexed = schema.reviewedListings
      ? `EXISTS(SELECT 1 FROM ${reviewedListingsTable} a WHERE ${completeReviewedCheckpoint('i')})`
      : '0';
    const r = await this.store.db
      .prepare(
        `SELECT i.*,j.state AS job_state,${hasCurrentListing('i', schema)} AS listing_exists,
         ${currentWorkListing('i', schema)} AS listing_current,${indexed} AS reviewed_indexed
         ${availableWork} ${schema.reviewedListings ? '' : "AND j.state!='running'"}
         ORDER BY i.due_at,j.created_at,i.ordinal LIMIT 1`,
      )
      .first<
        WorkItem & {
          listing_exists: number;
          listing_current: number;
          reviewed_indexed: number;
        }
      >();
    if (!r) return null;
    let payload: z.infer<typeof payloadSchema> | undefined;
    let current = r.listing_current !== 0;
    if (
      !current &&
      r.job_state === 'running' &&
      r.listing_exists &&
      !r.reviewed_indexed
    ) {
      payload = await this.store.open(r.sealed, payloadSchema);
      await this.recoverReviewedListings([
        await this.verifiedReviewedItem(r, payload),
      ]);
      current = (await this.currentWork(r, schema)) !== null;
    }
    if (!current) {
      const held = await this.store.db
        .prepare(
          `UPDATE lander_items SET state='held',reason=? WHERE ${workCheckpoint}
         AND NOT ${currentWorkListing('lander_items', schema)}`,
        )
        .bind(
          r.listing_exists ? changedListingReason : retiredWorkReason,
          ...workCheckpointValues(r),
        )
        .run();
      if (held.meta.changes === 1) await this.finalize(r.job_id);
      return null;
    }
    let p = payload ?? (await this.store.open(r.sealed, payloadSchema));
    let listing = r.listing_id;
    let sealed = r.sealed;
    const ref = { job: r.job_id, ordinal: r.ordinal, generation: r.generation };
    if (r.job_state === 'preparing' && (!listing || !p.snapshot)) {
      const prepared = await this.prepareItem(ref, schema);
      if (!prepared) return null;
      ({ listing, payload: p, sealed } = prepared);
    }
    if (!listing) return null;
    const item = { ...r, sealed, listing_id: listing };
    const snapshot = p.plan?.snapshot ?? p.snapshot;
    if (r.job_state !== 'restoring' && snapshot && !this.dnsAllowed(snapshot)) {
      const held = await this.store.db
        .prepare(
          `UPDATE lander_items SET state='held',reason=? WHERE ${workCheckpoint}`,
        )
        .bind(
          'This DNS provider is not qualified for automatic connections on this portfolio.',
          ...workCheckpointValues(item),
        )
        .run();
      if (held.meta.changes === 1) await this.finalize(r.job_id);
      return null;
    }
    const authority = await this.workAuthority(item);
    if (!(await this.currentWork(item, schema))) return null;
    return {
      ...ref,
      authority,
      domain: p.domain,
      listing,
      state: r.state,
      hosts: p.plan?.hosts ?? p.preparationHosts ?? null,
      publication: p.plan?.publication ?? null,
    };
  }
  async finalize(id: string) {
    const j = await this.job(id);
    if (j.state === 'preparing') {
      const pending = await this.store.db
        .prepare(
          "SELECT 1 FROM lander_items WHERE job_id=? AND state='preparing' LIMIT 1",
        )
        .bind(id)
        .first();
      if (pending) return;
      // Parent binds every internal item, including holds and the exact count.
      const digest = await this.manifestDigest(j);
      await this.store.db
        .prepare(
          "UPDATE lander_jobs SET state='awaiting-review',digest=?,expires_at=?,updated_at=? WHERE id=? AND state='preparing'",
        )
        .bind(digest, Date.now() + 900000, Date.now(), id)
        .run();
    } else if (['running', 'restoring'].includes(j.state)) {
      const pending = await this.store.db
        .prepare(
          "SELECT 1 FROM lander_items WHERE job_id=? AND state NOT IN ('held','live','cancelled','restored','conflict') LIMIT 1",
        )
        .bind(id)
        .first();
      if (!pending)
        await this.store.db
          .prepare(
            "UPDATE lander_jobs SET state='finished',updated_at=? WHERE id=? AND state IN ('running','restoring')",
          )
          .bind(Date.now(), id)
          .run();
    }
  }
  async manifestDigest(j: Job) {
    const parts: string[] = [];
    let cursor = -1;
    for (;;) {
      const rows = await this.store.db
        .prepare(
          'SELECT ordinal,digest,domain_hash FROM lander_items WHERE job_id=? AND ordinal>? ORDER BY ordinal LIMIT 100',
        )
        .bind(j.id, cursor)
        .all<{ ordinal: number; digest: string | null; domain_hash: string }>();
      if (!rows.results.length) break;
      parts.push(...rows.results.map((r) => canonicalJson(r)));
      cursor = rows.results.at(-1)!.ordinal;
    }
    if (parts.length !== j.total)
      throw new SalesError(
        'MANIFEST_CHANGED',
        'The exact manifest count changed.',
        409,
      );
    return this.store.hash(
      'lander-manifest',
      canonicalJson([j.id, j.total, parts]),
    );
  }
  async approve(id: string, digest: string) {
    const j = await this.job(id);
    if (j.digest !== digest)
      throw new SalesError(
        'MANIFEST_CHANGED',
        'Review the complete exact manifest again.',
        409,
      );
    if ((await this.manifestDigest(j)) !== digest)
      throw new SalesError(
        'MANIFEST_CHANGED',
        'The complete parent manifest changed.',
        409,
      );
    if (['running', 'finished'].includes(j.state)) return this.get(id);
    if (j.state !== 'awaiting-review' || j.expires_at <= Date.now())
      throw new SalesError(
        'REVIEW_EXPIRED',
        'This confirmation expired. Prepare a fresh selection.',
        409,
      );
    const schema = await this.workSchema();
    if (!schema.reviewedListings)
      throw new SalesError(
        'SCHEMA_UNAVAILABLE',
        'Apply the Lander database migration before approving a connection.',
        503,
      );
    // Recover missing lookup data from sealed plans and their exact Sales
    // reviews, then check current Sales state in the approval transaction.
    let after = -1;
    for (;;) {
      const { results } = await this.store.db
        .prepare(
          `SELECT i.* FROM lander_items i WHERE i.job_id=? AND i.state='ready' AND i.ordinal>?
           AND NOT EXISTS(SELECT 1 FROM ${reviewedListingsTable} a WHERE ${completeReviewedCheckpoint('i')})
           ORDER BY i.ordinal LIMIT 50`,
        )
        .bind(id, after)
        .all<Item>();
      if (!results.length) break;
      await this.recoverReviewedListings(
        await Promise.all(
          results.map(async (item) =>
            this.verifiedReviewedItem(
              item,
              await this.store.open(item.sealed, payloadSchema),
            ),
          ),
        ),
      );
      after = results[results.length - 1].ordinal;
    }
    await this.store.atomic([
      ...this.store.guard(
        `EXISTS(SELECT 1 FROM lander_jobs WHERE id=? AND digest=? AND state='awaiting-review' AND expires_at>${SQLITE_NOW_MS})
         AND NOT EXISTS(SELECT 1 FROM lander_items i WHERE i.job_id=? AND i.state='ready'
           AND (NOT ${hasCurrentListing('i', schema)} OR NOT ${hasReviewedListing('i', schema)}))`,
        [id, digest, id],
      ),
      this.store.db
        .prepare(
          "UPDATE lander_items SET state='queued' WHERE job_id=? AND state='ready'",
        )
        .bind(id),
      this.store.db
        .prepare(
          "UPDATE lander_jobs SET state='running',updated_at=? WHERE id=?",
        )
        .bind(Date.now(), id),
    ]);
    await this.finalize(id);
    return this.get(id);
  }
  async cancel(id: string) {
    await this.job(id);
    await this.store.db.batch([
      this.store.db
        .prepare(
          "UPDATE lander_jobs SET state='cancelled',updated_at=? WHERE id=? AND state!='finished'",
        )
        .bind(Date.now(), id),
      this.store.db
        .prepare(
          "UPDATE lander_items SET state='cancelled',reason='Cancelled. Submitted writes may still need reconciliation; use restore to inspect them.' WHERE job_id=? AND state NOT IN ('live','restored','conflict')",
        )
        .bind(id),
    ]);
    return this.get(id);
  }
  async restore(id: string) {
    const job = await this.job(id);
    if (job.state === 'restoring') return this.get(id);
    if (
      ![
        'finished',
        'cancelled',
        'running',
        'preparing',
        'awaiting-review',
      ].includes(job.state)
    )
      throw new SalesError(
        'RECOVERY_STATE',
        'Cancel incomplete selection preparation before starting recovery.',
        409,
      );
    // Keep generations and locks: unknown writes must reconcile before cutback.
    await this.store.db.batch([
      this.store.db
        .prepare(
          "UPDATE lander_jobs SET state='restoring',updated_at=? WHERE id=? AND state IN ('finished','cancelled','running','preparing','awaiting-review')",
        )
        .bind(Date.now(), id),
      this.store.db
        .prepare(
          "UPDATE lander_items SET state=CASE WHEN digest IS NULL AND listing_id IS NULL THEN 'restored' WHEN digest IS NULL THEN 'cleanup' ELSE 'restore' END,due_at=0 WHERE job_id=?",
        )
        .bind(id),
    ]);
    await this.finalize(id);
    return this.get(id);
  }
  async step(
    ref: ItemRef,
    hosts?: LanderHostingPlan[],
    hostingState?: string,
    authority?: string,
  ) {
    const schema = await this.workSchema();
    const authorized = authority
      ? await this.authorizedWork(ref, authority, schema)
      : undefined;
    if (authorized === null) return;
    const r = await this.claimItem(ref, 'step', schema, authorized);
    if (!r) return;
    const lease = r.lease;
    const p = await this.store.open(r.sealed, payloadSchema),
      j = await this.job(r.job_id);
    const leaseQuery = `SELECT 1 FROM lander_items i JOIN lander_jobs j ON j.id=i.job_id JOIN lander_domain_locks l ON l.domain_hash=i.domain_hash AND l.job_id=i.job_id AND l.ordinal=i.ordinal AND l.generation=i.generation WHERE i.job_id=? AND i.ordinal=? AND i.generation=? AND i.lease=? AND i.lease_until>${SQLITE_NOW_MS} AND j.state IN ('preparing','running','restoring') AND j.state=?`;
    const leaseArgs = [r.job_id, r.ordinal, r.generation, lease, j.state];
    const readLease = () =>
      this.store.db.prepare(leaseQuery).bind(...leaseArgs);
    const leaseIsLive = () => r.lease_until > Date.now();
    const leaseGuard = new D1ReadGuard(this.store.db, readLease, leaseIsLive);
    const itemArgs = [r.job_id, r.ordinal, r.generation, lease];
    const samePhase =
      'EXISTS(SELECT 1 FROM lander_jobs WHERE id=lander_items.job_id AND state=?)';
    const save = async (
      state: string,
      reason: string | null = null,
      due = 0,
      digest: string | null = null,
    ) => {
      const sealed = await this.store.seal(p);
      const update = this.store.db
        .prepare(
          `UPDATE lander_items SET state=?,sealed=?,reason=?,due_at=?,digest=COALESCE(?,digest),lease=NULL,lease_until=0 WHERE ${ownsItem} AND ${samePhase}`,
        )
        .bind(state, sealed, reason, due, digest, ...itemArgs, j.state);
      if (digest && p.plan && schema.reviewedListings) {
        await this.store.atomic([
          update,
          this.recordReviewedListing(
            r,
            p.plan,
            sealed,
            digest,
            p.plan.publicationReview ? p.plan.operationalRevision : null,
          ),
        ]);
      } else {
        await update.run();
      }
    };
    const staleGeneration = () =>
      new SalesError(
        'STALE_GENERATION',
        'Connection generation or approval changed.',
        409,
      );
    const fence = async () => {
      if (!(await leaseGuard.isCurrent())) throw staleGeneration();
    };
    const persistDnsIntent = async () => {
      const intent = await this.store.seal(p);
      const saved = await this.store.db
        .prepare(
          `UPDATE lander_items SET sealed=? WHERE ${ownsItem} AND ${samePhase}`,
        )
        .bind(intent, ...itemArgs, j.state)
        .run();
      if (saved.meta.changes !== 1) throw staleGeneration();
      return intent;
    };
    let confirmedDnsWrite = false;
    const submitDns = async (
      intent: string,
      send: () => Promise<void>,
      clearUnsentIntent: () => void,
    ) => {
      try {
        await send();
        confirmedDnsWrite = true;
      } catch (error) {
        if (isDnsAdmissionError(error)) {
          clearUnsentIntent();
          // A newer phase owns the step state. Clear only this unsent intent
          // while the original lease and exact checkpoint still match.
          await this.store.db
            .prepare(
              `UPDATE lander_items SET sealed=? WHERE ${ownsItem} AND sealed=? AND EXISTS(SELECT 1 FROM lander_jobs WHERE id=lander_items.job_id AND state<>?)`,
            )
            .bind(await this.store.seal(p), ...itemArgs, intent, j.state)
            .run();
        }
        throw error;
      }
    };
    try {
      // A retained lock serializes review, execution and recovery for a domain.
      await this.store.db
        .prepare(
          'INSERT INTO lander_domain_locks(domain_hash,job_id,ordinal,generation) VALUES(?,?,?,?) ON CONFLICT DO NOTHING',
        )
        .bind(r.domain_hash, r.job_id, r.ordinal, r.generation)
        .run();
      await fence();
      if (r.state === 'cleanup') {
        if (p.plan || p.write)
          throw new SalesError(
            'RECOVERY_CHANGED',
            'An executable connection needs DNS restoration before cleanup.',
            409,
          );
        if (hostingState === 'detached') {
          await save(
            'restored',
            'Preparation cleaned up. No connection DNS writes were admitted.',
          );
          await this.store.db
            .prepare(
              'DELETE FROM lander_domain_locks WHERE domain_hash=? AND job_id=? AND ordinal=? AND generation=?',
            )
            .bind(r.domain_hash, r.job_id, r.ordinal, r.generation)
            .run();
        } else
          await save(
            'cleanup',
            'Finishing preparation cleanup before releasing the domain.',
            Date.now() + 120000,
          );
        return;
      }
      if (r.state === 'restored-dns') {
        if (hostingState === 'detached') {
          await save('restored');
          await this.store.db
            .prepare(
              'DELETE FROM lander_domain_locks WHERE domain_hash=? AND job_id=? AND ordinal=? AND generation=?',
            )
            .bind(r.domain_hash, r.job_id, r.ordinal, r.generation)
            .run();
        } else
          await save(
            'restored-dns',
            'Previous DNS is restored; finishing hostname cleanup.',
            Date.now() + 120000,
          );
        return;
      }
      if (j.state === 'preparing') {
        if (p.snapshot && !this.dnsAllowed(p.snapshot))
          throw new SalesError(
            'DNS_PROVIDER_UNQUALIFIED',
            'This DNS provider is not qualified for automatic connections on this portfolio.',
            409,
          );
        if (!hosts)
          throw new SalesError(
            'HOSTING_UNQUALIFIED',
            hostingState ??
              'Root and www hosting are not qualified for this controlled rollout.',
            409,
          );
        p.preparationHosts = hosts;
        const saved = await this.store.get(r.listing_id!),
          o = await this.observe(saved.draft);
        if (
          !o.available ||
          o.transactionState ||
          ['sold', 'sale-pending', 'control-lost'].includes(saved.availability)
        )
          throw new SalesError(
            'CONTROL_UNCERTAIN',
            o.reason ?? 'Refresh current domain ownership before connecting.',
            409,
          );
        if (!p.snapshot)
          throw new SalesError(
            'DNS_AUTHORITY',
            'Provider preflight is required before hosting preparation.',
            409,
          );
        const snapshot = await landerDnsProvider(
            p.snapshot,
            this.fetcher,
          ).snapshot(p.domain, p.snapshot.zoneId),
          changes = planLanderDns(snapshot, hosts, r.generation);
        let publication = saved.published,
          review: string | null = null,
          operationalRevision = saved.operationalRevision;
        if (!publication) {
          if (saved.draft.includeInShop)
            throw new SalesError(
              'SHOP_REVIEW',
              'This draft includes shop publication. Review that control separately before connecting.',
              409,
            );
          const v = await this.store.prepare(
            [{ id: saved.draft.id, revision: saved.revision }],
            this.observe,
          );
          publication = v.items[0].after;
          operationalRevision = v.items[0].operationalRevision;
          review = v.id;
        }
        p.plan = landerPlanSchema.parse({
          domain: p.domain,
          listing: saved.draft.id,
          revision: saved.revision,
          operationalRevision,
          publicationReview: review,
          publication,
          snapshot,
          changes,
          hosts,
          expiresAt: Date.now() + 900000,
        });
        delete p.snapshot;
        delete p.preparationHosts;
        const digest = await this.store.hash(
          'lander-item',
          canonicalJson(p.plan),
        );
        await save('ready', null, 0, digest);
      } else {
        const plan = p.plan;
        if (
          !plan ||
          r.digest !==
            (await this.store.hash('lander-item', canonicalJson(plan))) ||
          j.digest !== (await this.manifestDigest(j))
        )
          throw new SalesError(
            'MANIFEST_CHANGED',
            'The approved parent or internal batch changed.',
            409,
          );
        const receiptQuery = `SELECT 1 FROM lander_items i
          WHERE i.job_id=? AND i.ordinal=? AND i.generation=? AND ${recordedRetirement('i')}`;
        const receiptsEnabled =
          j.state === 'restoring' &&
          (await hasSqliteTable(this.store.db, listingRetirementsTable));
        const retired =
          receiptsEnabled &&
          !!(await this.store.db
            .prepare(receiptQuery)
            .bind(r.job_id, r.ordinal, r.generation)
            .first());
        let saved = retired ? null : await this.store.get(plan.listing);
        const o = saved ? await this.observe(saved.draft) : null;
        if (
          o &&
          (!o.available ||
            o.transactionState ||
            o.controlExpiresAt <= Date.now())
        )
          throw new SalesError(
            'CONTROL_LOST',
            'Current ownership is unavailable. No new DNS writes are allowed.',
            409,
          );
        let restoreGuard = leaseGuard;
        if (j.state === 'restoring') {
          const missing = () =>
            new SalesError(
              'MISSING',
              'The Sales listing has no current recovery authorization.',
              409,
            );
          if (r.listing_id !== plan.listing || p.domain !== plan.domain)
            throw missing();
          const listing = retired
            ? 'NOT EXISTS(SELECT 1 FROM sale_drafts d WHERE d.id=i.listing_id OR d.domain_hash=i.domain_hash)'
            : matchingListing('i');
          const receipt = receiptsEnabled
            ? `AND ${retired ? '' : 'NOT '}${recordedRetirement('i')}`
            : '';
          const recoveryQuery = `${leaseQuery} AND i.listing_id=? AND i.digest=? AND j.digest=?
            AND ${listing} ${receipt}`;
          restoreGuard = Object.assign(
            new D1ReadGuard(
              this.store.db,
              () =>
                this.store.db
                  .prepare(recoveryQuery)
                  .bind(...leaseArgs, plan.listing, r.digest, j.digest),
              () =>
                leaseIsLive() &&
                (o === null || o.controlExpiresAt > Date.now()),
            ),
            {
              rejection: async () =>
                new LanderDnsError(
                  'DNS_LEASE',
                  'The listing recovery authority changed. No DNS request was sent.',
                ),
            },
          );
          if (!(await restoreGuard.isCurrent())) throw missing();
        }
        if (retired) {
          const ownership = await this.observe({
            ...emptySale(plan.domain, ''),
            id: plan.listing,
            priceSource: null,
          });
          if (ownership.transactionState)
            throw new SalesError(
              'CONTROL_LOST',
              'A current transaction prevents DNS recovery.',
              409,
            );
        }
        if (
          j.state !== 'restoring' &&
          saved &&
          (saved.revision !== plan.revision ||
            (saved.published &&
              saved.published.revision !== plan.publication.revision))
        )
          throw new SalesError(
            'PUBLICATION_CHANGED',
            changedListingReason,
            409,
          );
        const approvedPublication: { operationalRevision?: string } = {};
        const publicationChanged = () =>
          new LanderDnsError('DNS_PUBLICATION', changedListingReason);
        const forwardGuard = Object.assign(
          new D1ReadGuard(
            this.store.db,
            () => [
              readLease(),
              this.store.db
                .prepare(
                  `SELECT 1 FROM sale_drafts d JOIN published_sales p ON p.id=d.id
                   WHERE d.id=? AND d.revision=? AND d.operational_revision=? AND ${currentPublishedPage('?')}`,
                )
                .bind(
                  plan.listing,
                  plan.revision,
                  approvedPublication.operationalRevision ?? '',
                  plan.publication.revision,
                ),
            ],
            () =>
              approvedPublication.operationalRevision !== undefined &&
              leaseIsLive() &&
              o !== null &&
              o.controlExpiresAt > Date.now(),
          ),
          {
            rejection: async () =>
              (await leaseGuard.isCurrent().catch(() => false))
                ? publicationChanged()
                : expiredDnsLease(),
          },
        );
        const provider = landerDnsProvider(
          plan.snapshot,
          this.fetcher,
          j.state === 'restoring' ? restoreGuard : forwardGuard,
        );
        if (j.state !== 'restoring' && !this.dnsAllowed(plan.snapshot))
          throw new SalesError(
            'DNS_PROVIDER_UNQUALIFIED',
            'This DNS provider is not qualified for new DNS writes on this portfolio.',
            409,
          );
        // Re-validate authority, account, complete records and routing on every
        // external step. Credentials never travel in the durable payload.
        const current = await provider.snapshot(
          plan.domain,
          plan.snapshot.zoneId,
        );
        if (
          current.providerAccountId !== plan.snapshot.providerAccountId ||
          (!saved &&
            (current.accountId !== plan.snapshot.accountId ||
              current.zoneId !== plan.snapshot.zoneId ||
              current.domain !== plan.snapshot.domain ||
              canonicalJson(current.nameservers) !==
                canonicalJson(plan.snapshot.nameservers)))
        )
          throw new SalesError(
            'DNS_ACCOUNT_CHANGED',
            'The saved DNS account identity changed.',
            409,
          );
        if (j.state === 'running' && hostingState === 'certificate-review') {
          if (!hosts || p.write?.state === 'intent')
            throw new SalesError(
              'CERTIFICATE_REVIEW',
              'Reconcile submitted DNS before updating this review.',
              409,
            );
          const through = p.write?.index ?? -1;
          for (let previous = 0; previous <= through; previous++)
            if (
              observeDnsChange(current.records, plan.changes[previous])
                .state !== 'after'
            )
              throw new SalesError(
                'DNS_CONFLICT',
                'Previously verified DNS changed. Later edits were preserved.',
                409,
              );
          const revisedPlan = revisedCertificatePlan(
            plan,
            hosts,
            r.generation,
            through,
          );
          const digest = await this.store.hash(
            'lander-item',
            canonicalJson(revisedPlan),
          );
          const sealed = await this.store.seal({ ...p, plan: revisedPlan });
          const [privateRevision] = await this.privateReviewRevisions([
            revisedPlan,
          ]);
          await fence();
          await this.store.atomic([
            ...this.store.guard(
              `EXISTS(SELECT 1 FROM lander_jobs WHERE id=? AND state='running' AND digest=?)
               AND EXISTS(SELECT 1 FROM lander_items WHERE ${ownsItem} AND ${currentWorkListing('lander_items', schema)})`,
              [r.job_id, j.digest, ...itemArgs],
            ),
            this.store.db
              .prepare(
                "UPDATE lander_items SET state='ready',sealed=?,digest=?,reason=?,due_at=0,lease=NULL,lease_until=0 WHERE job_id=? AND ordinal=? AND generation=? AND lease=?",
              )
              .bind(
                sealed,
                digest,
                'Certificate validation changed. Review the updated DNS records before continuing.',
                r.job_id,
                r.ordinal,
                r.generation,
                lease,
              ),
            this.recordReviewedListing(
              r,
              revisedPlan,
              sealed,
              digest,
              privateRevision,
            ),
            this.store.db
              .prepare(
                "UPDATE lander_jobs SET state='preparing',digest=NULL,updated_at=? WHERE id=? AND state='running'",
              )
              .bind(Date.now(), r.job_id),
          ]);
          return;
        }
        if (j.state === 'restoring') {
          if (p.write?.state === 'intent') {
            const submitted = observeDnsChange(
              current.records,
              plan.changes[p.write.index],
            );
            if (submitted.state !== 'after') {
              await save(
                submitted.state === 'conflict' ? 'conflict' : 'held',
                submitted.state === 'conflict'
                  ? 'A submitted DNS write conflicts with current records. Later edits were preserved.'
                  : 'A submitted DNS write is still unobserved. Restore is held because that write may arrive later; reconcile the provider outcome before cutback.',
              );
              return;
            }
            p.write = {
              index: p.write.index,
              state: 'verified',
              record: submitted.record,
            };
          }
          // Only submitted forward steps belong to this recovery. Later
          // delete/create pairs still describe the untouched original routing.
          const submittedThrough = p.write?.index ?? -1;
          let index = Math.min(
            p.restoreIndex ?? submittedThrough,
            submittedThrough,
          );
          if (index < 0) {
            await save('restored-dns');
            return;
          }
          const change = plan.changes[index],
            seen = observeDnsChange(current.records, change);
          if (seen.state === 'conflict') {
            await save(
              'conflict',
              'Newer DNS edits conflict with restore. They were preserved.',
            );
            return;
          }
          if (seen.state === 'after') {
            // One reverse operation per scheduled step. Unknown reverse writes
            // are reconciled from the same immutable before/after pair.
            if (p.restoreIntent === index) {
              await save(
                'held',
                'A submitted restore has an unknown outcome. It was not replayed. Check the provider before retrying.',
              );
              return;
            }
            p.restoreIntent = index;
            const intent = await persistDnsIntent();
            await submitDns(
              intent,
              () =>
                provider.write(current, {
                  before: seen.record,
                  after: change.before,
                }),
              () => {
                delete p.restoreIntent;
              },
            );
            const verified = observeDnsChange(
              (await provider.snapshot(plan.domain, current.zoneId)).records,
              change,
            );
            if (verified.state !== 'before')
              throw new LanderDnsError(
                'DNS_RESTORE_UNKNOWN',
                'Restore requires reconciliation.',
                true,
              );
          }
          delete p.restoreIntent;
          p.restoreIndex = --index;
          await save(
            index < 0 ? 'restored-dns' : 'restore',
            null,
            Date.now() + 1000,
          );
          return;
        }
        if (!saved)
          throw new SalesError('MISSING', 'Sales listing not found.', 404);
        if (plan.publicationReview && !saved.published) {
          // Check the active parent and item approval in the Sales transaction.
          const approvalQuery =
            leaseQuery +
            ` AND i.listing_id=? AND i.digest=? AND j.digest=? AND ${hasReviewedListing('i', schema)}`;
          const approvalArgs = [...leaseArgs, plan.listing, r.digest, j.digest];
          const approval = new D1ReadGuard(
            this.store.db,
            () => this.store.db.prepare(approvalQuery).bind(...approvalArgs),
            leaseIsLive,
          );
          await this.store.publish(plan.publicationReview, this.observe, {
            kind: 'lander',
            approval: {
              listingId: plan.listing,
              draftRevision: plan.revision,
              publicationRevision: plan.publication.revision,
              read: approval,
              guard: () =>
                this.store.guard(`EXISTS(${approvalQuery})`, approvalArgs),
            },
          });
          saved = await this.store.get(plan.listing);
        }
        if (
          saved.revision !== plan.revision ||
          saved.published?.revision !== plan.publication.revision
        )
          throw publicationChanged();
        if (saved.availability !== 'available')
          throw new SalesError(
            'PUBLICATION_PAUSED',
            'This page is paused or withdrawn. Review again.',
            409,
          );
        approvedPublication.operationalRevision = saved.operationalRevision;
        let index = p.write?.index ?? 0;
        if (p.write?.state === 'verified') index++;
        for (let previous = 0; previous < index; previous++)
          if (
            observeDnsChange(current.records, plan.changes[previous]).state !==
            'after'
          ) {
            await save(
              'conflict',
              'A previously verified DNS record changed. Later edits were preserved.',
            );
            return;
          }
        if (index < plan.changes.length) {
          const change = plan.changes[index],
            seen = observeDnsChange(current.records, change);
          if (
            isLanderWebChange(change) &&
            !['tls-ready', 'live'].includes(hostingState ?? '')
          ) {
            await save(
              'pending-tls',
              'Preparing HTTPS before changing web routing.',
              Date.now() + 120000,
            );
            return;
          }
          if (isLanderWebChange(change))
            planLanderDns(current, plan.hosts, r.generation);
          if (seen.state === 'conflict') {
            await save(
              'conflict',
              'DNS changed after confirmation. Later edits were preserved.',
            );
            return;
          }
          if (seen.state === 'before') {
            if (p.write?.index === index && p.write.state === 'intent') {
              await save(
                'held',
                'A submitted DNS write has an unknown outcome. It was not replayed. Reconcile or restore after checking the provider.',
              );
              return;
            }
            const previousWrite = p.write;
            p.write = { index, state: 'intent' };
            // Persist intent before submission, retaining the finite claim.
            const intent = await persistDnsIntent();
            await submitDns(
              intent,
              () => provider.write(current, change),
              () => {
                p.write = previousWrite;
              },
            );
          }
          const checked = observeDnsChange(
            (await provider.snapshot(plan.domain, current.zoneId)).records,
            change,
          );
          if (checked.state !== 'after')
            throw new LanderDnsError(
              'DNS_UNKNOWN',
              'The DNS write could not be verified.',
              true,
            );
          p.write = { index, state: 'verified', record: checked.record };
          await save('dns', null, Date.now() + 1000);
        } else
          await save(
            hostingState === 'live' ? 'live' : 'hosting',
            hostingState === 'live'
              ? null
              : 'Waiting for DNS, certificates and the exact public page.',
            Date.now() + 120000,
          );
      }
    } catch (error) {
      const uncertain =
        error instanceof LanderDnsError &&
        (error.uncertain || (confirmedDnsWrite && isDnsAdmissionError(error)));
      const retry =
        error instanceof LanderDnsError &&
        ['DNS_UNAVAILABLE', 'DNS_RATE_LIMIT'].includes(error.code);
      await save(
        uncertain ? 'reconciling' : retry ? r.state : 'held',
        error instanceof SalesError || error instanceof LanderDnsError
          ? error.message
          : 'Connection could not be qualified. Check provider permissions, publication and hosting configuration.',
        retry || uncertain ? Date.now() + 120000 : 0,
      );
    } finally {
      await this.releaseItem(r);
      await this.finalize(r.job_id);
    }
  }
  async due() {
    const reviewedListings = await this.reviewedListingsReady();
    const r = await this.store.db
      .prepare(
        `SELECT min(max(i.due_at,i.lease_until)) AS due ${scheduledWork}
         ${reviewedListings ? '' : "AND j.state!='running'"}`,
      )
      .first<{ due: number | null }>();
    return r?.due ?? null;
  }
}
