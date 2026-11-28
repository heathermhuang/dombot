import { SQLITE_NOW_MS } from './storage/sqlite-clock';
import {
  SALES_RATE_LIMIT_RETRY_MS,
  salesRecoverableOutcomeSchema,
  type SalesClaimOutcome,
} from '../shared/sales-delivery-outcome';
import { encodeHex } from '../shared/hex';
import {
  buyerDetailsSchema,
  inquiryRequestSchema,
  type InquiryRequest,
} from '../shared/inquiry-identity';
import { recordJourney } from './sales-journey';
import {
  resolveSaleEvidence,
  saleEvidenceChoices,
} from './sales-outcome-evidence';
import { z } from 'zod';
import {
  inquirySchema,
  salesCaseSnapshotSchema,
  unlistedInquirySchema,
  conversationStatusSchema,
  saleMoneySchema,
  saleMinorUnits,
  messageSchema,
  type SaleInquiry,
  type PublishedSale,
  type UnlistedInquiry,
  type SalesCaseSnapshot,
  type DeliveryState,
} from '../shared/hosted-sales';
import { conflict, SalesError } from '../shared/sales-review';
import { saleOutcomeSchema, SALE_RETENTION } from '../shared/sales-events';
import { SalesStore } from './sales-store';
import { PUBLIC_SALE_AVAILABILITY_SQL } from '../shared/read-public-sale';
import { sha256 } from '../shared/sha256';
import { decodeBase64Url, encodeBase64Url } from '../shared/base64.mjs';
import { salesEmailContextSchema } from '../shared/sales-email';
import {
  type EmailRelayGrant,
  type RelayMessage,
  redactRelaySecrets,
} from '../shared/sales-relay';

export const leadPayloadSchema = z
  .object({
    name: z.string().min(1).max(100),
    email: z.string().email().max(254),
    message: z.string().max(4000),
    offer: saleMoneySchema.nullable(),
    snapshot: salesCaseSnapshotSchema,
    buyerDetails: buyerDetailsSchema.optional(),
    requestMetadata: inquiryRequestSchema.optional(),
  })
  .strict();
export const bodySchema = z
  .object({
    body: z.string().min(1).max(4000),
    recipient: z.string().email().nullable(),
  })
  .strict();
const mailSchema = z
  .object({
    recipient: z.string().email().nullable(),
    subject: z.string().max(200),
    url: z.string().url(),
    reference: z.string().uuid(),
  })
  .strict();
export type SalesMail = z.infer<typeof mailSchema>;
export const tokenHash = async (s: string) => encodeBase64Url(await sha256(s));
const token = () => encodeBase64Url(crypto.getRandomValues(new Uint8Array(32)));
const confirmationThreadGrant = 'confirmation-thread';
type LeadRow = {
  id: string;
  listing_id: string | null;
  revision: string;
  verification: string;
  status: string;
  created_at: number;
  updated_at: number;
  follow_up_at: number | null;
  sealed: string;
};
type InquiryInput = SaleInquiry | UnlistedInquiry;
const inquiryScope = (input: InquiryInput, listing: string | null) =>
  listing ?? ('domain' in input ? 'unlisted-domain' : '');
const liveOutboxLease = `sales_outbox.id=? AND sales_outbox.state='leased' AND sales_outbox.lease_token=? AND sales_outbox.lease_expires_at>${SQLITE_NOW_MS}`;
const claimedOutboxAttempt =
  'id=? AND lease_token=? AND claimed_at IS NOT NULL';
const salesAttemptLimit = 5;
const recordOutboxClaim = `claimed_at=${SQLITE_NOW_MS},updated_at=${SQLITE_NOW_MS},
  attempts=attempts+CASE WHEN claim_attempt_lease=lease_token THEN 1 ELSE 0 END`;
const releaseUnclaimedReservation =
  'CASE WHEN claimed_at IS NULL AND claim_attempt_lease IS NOT lease_token THEN MAX(attempts-1,0) ELSE attempts END';
const salesOutboxSendAuthorization = `EXISTS(
    SELECT 1 FROM sales_leads l WHERE l.id=sales_outbox.lead_id AND l.status!='spam'
      AND ((sales_outbox.kind='verification' AND l.verification IN ('pending','expired'))
        OR (sales_outbox.kind IN ('seller-alert','buyer-reply') AND l.verification='verified')))
  AND NOT EXISTS(SELECT 1 FROM sales_suppression WHERE email_hash=? AND expires_at>${SQLITE_NOW_MS})
  AND (sales_outbox.kind='seller-alert' OR EXISTS(
    SELECT 1 FROM sales_tokens t WHERE t.token_hash=? AND t.lead_id=sales_outbox.lead_id
      AND t.purpose=CASE WHEN sales_outbox.kind='verification' THEN 'verify' ELSE 'thread' END
      AND t.revoked_at IS NULL AND t.consumed_at IS NULL AND t.expires_at>${SQLITE_NOW_MS}+?))`;
export class SalesInquiryStore {
  constructor(
    readonly sales: SalesStore,
    readonly publicBase: string,
  ) {}
  get db() {
    return this.sales.db;
  }
  async suppressed(email: string): Promise<boolean> {
    return !!(await this.db
      .prepare(
        'SELECT 1 FROM sales_suppression WHERE email_hash=? AND expires_at>?',
      )
      .bind(await this.sales.hash('suppression-email', email), Date.now())
      .first());
  }
  async reserve(
    bucket: string,
    limit: number,
    duration: number,
  ): Promise<void> {
    const now = Date.now(),
      time = Math.floor(now / duration);
    const hash = await this.sales.hash('abuse', `${bucket}:${time}`);
    const r = await this.db
      .prepare(
        'INSERT INTO sales_abuse(bucket,count,expires_at) VALUES(?,1,?) ON CONFLICT(bucket) DO UPDATE SET count=count+1 RETURNING count',
      )
      .bind(hash, (time + 1) * duration)
      .first<{ count: number }>();
    if (!r || r.count > limit)
      throw new SalesError(
        'RATE_LIMIT',
        'Please wait before trying again. Your message is still here.',
        429,
      );
  }
  async receipt(
    input: InquiryInput,
    listing: string | null,
  ): Promise<{ id: string; status: 'verification-pending' } | null> {
    const request = await this.sales.hash(
      'request',
      `${inquiryScope(input, listing)}:${input.idempotencyKey}`,
    );
    const r = await this.db
      .prepare('SELECT id,payload_hash FROM sales_leads WHERE request_hash=?')
      .bind(request)
      .first<{ id: string; payload_hash: string }>();
    if (!r) return null;
    if (r.payload_hash !== (await this.payloadHash(input)))
      throw conflict(
        'This request key was already used for different content.',
      );
    return { id: r.id, status: 'verification-pending' };
  }
  payloadHash(v: InquiryInput) {
    return this.sales.hash(
      'payload',
      JSON.stringify([
        'domain' in v ? v.domain : v.observedRevision,
        v.name,
        v.email,
        'offer' in v ? v.offer : null,
        v.message,
        ...(v.buyerDetails ? [v.buyerDetails] : []),
      ]),
    );
  }
  async outbox(
    id: string,
    lead: string,
    kind: string,
    mail: SalesMail,
    message: string | null = null,
  ): Promise<D1PreparedStatement> {
    return this.db
      .prepare(
        'INSERT INTO sales_outbox(id,dedupe_key,lead_id,message_id,kind,due_at,sealed,updated_at) VALUES(?,?,?,?,?,?,?,?)',
      )
      .bind(
        id,
        id,
        lead,
        message,
        kind,
        Date.now(),
        await this.sales.seal(mailSchema.parse(mail)),
        Date.now(),
      );
  }
  tokenWrite(
    raw: string,
    purpose: 'verify' | 'thread',
    lead: string,
    days: number,
    grantId: string | null = null,
  ): Promise<D1PreparedStatement> {
    return tokenHash(raw).then((hash) =>
      this.db
        .prepare(
          'INSERT INTO sales_tokens(token_hash,purpose,lead_id,expires_at,grant_id) VALUES(?,?,?,?,?)',
        )
        .bind(hash, purpose, lead, Date.now() + days * 86400_000, grantId),
    );
  }
  async intake(
    value: SaleInquiry,
    snapshot: PublishedSale,
    requestMetadata?: InquiryRequest,
  ): Promise<{ id: string; status: 'verification-pending' }> {
    const input = inquirySchema.parse(value),
      previous = await this.receipt(input, snapshot.id);
    if (previous) return previous;
    if (snapshot.revision !== input.observedRevision)
      throw new SalesError(
        'PUBLIC_REVISION_CHANGED',
        'The public terms changed. Review the latest price before sending.',
        409,
      );
    if (input.offer) {
      const currency =
        snapshot.publicPrice?.currency ??
        snapshot.publicMinimumOffer?.currency ??
        'USD';
      if (
        snapshot.mode !== 'offer' ||
        (currency && input.offer.currency !== currency)
      )
        throw new SalesError(
          'OFFER_INVALID',
          'Check the offer currency and sale mode.',
        );
      if (
        snapshot.publicMinimumOffer &&
        saleMinorUnits(input.offer) <
          saleMinorUnits(snapshot.publicMinimumOffer)
      )
        throw new SalesError(
          'OFFER_BELOW_MINIMUM',
          'This offer is below the public minimum. You can still ask a question.',
        );
    } else if (!snapshot.allowQuestions && snapshot.mode !== 'inquiry')
      throw new SalesError(
        'QUESTIONS_DISABLED',
        'Questions are currently unavailable for this listing.',
      );
    return this.saveInquiry(input, snapshot, requestMetadata);
  }
  async intakeUnlisted(
    value: UnlistedInquiry,
    requestMetadata?: InquiryRequest,
  ) {
    const input = unlistedInquirySchema.parse(value);
    return this.saveInquiry(
      input,
      { kind: 'unlisted-domain', domain: input.domain },
      requestMetadata,
    );
  }
  private async saveInquiry(
    input: InquiryInput,
    snapshot: SalesCaseSnapshot,
    requestMetadata?: InquiryRequest,
  ): Promise<{ id: string; status: 'verification-pending' }> {
    const listing = 'id' in snapshot ? snapshot.id : null;
    const previous = await this.receipt(input, listing);
    if (previous) return previous;
    const offer = 'offer' in input ? input.offer : null;
    await this.reserve(`recipient:${input.email}`, 10, 86400_000);
    await this.reserve('workspace-intake', 100, 86400_000);
    const emailHash = await this.sales.hash('email', input.email);
    if (
      await this.db
        .prepare(
          'SELECT 1 FROM sales_suppression WHERE email_hash=? AND expires_at>?',
        )
        .bind(
          await this.sales.hash('suppression-email', input.email),
          Date.now(),
        )
        .first()
    )
      throw new SalesError(
        'SUPPRESSED',
        'Email sending is unavailable for this address.',
        503,
      );
    const id = crypto.randomUUID(),
      raw = token(),
      now = Date.now();
    const mail = await this.outbox(crypto.randomUUID(), id, 'verification', {
      recipient: input.email,
      subject: 'Confirm your domain inquiry',
      url: `${this.publicBase}/i/${raw}`,
      reference: id,
    });
    try {
      await this.sales.atomic([
        ...('observedRevision' in input
          ? this.sales.guard(
              `EXISTS(
                SELECT 1 FROM published_sales p JOIN sale_drafts d ON d.id=p.id
                WHERE p.id=? AND p.revision=? AND d.availability IN (${PUBLIC_SALE_AVAILABILITY_SQL})
                  AND d.control_expires_at>${SQLITE_NOW_MS}
                  AND (?=0 OR (d.availability='available' AND COALESCE(json_extract(p.payload,'$.sourceValidUntil'),9223372036854775807)>${SQLITE_NOW_MS}))
              )`,
              [listing, input.observedRevision, offer ? 1 : 0],
            )
          : []),
        this.db
          .prepare(
            "INSERT INTO sales_leads(id,listing_id,request_hash,payload_hash,email_hash,revision,verification,created_at,updated_at,sealed) VALUES(?,?,?,?,?,?,'pending',?,?,?)",
          )
          .bind(
            id,
            listing,
            await this.sales.hash(
              'request',
              `${inquiryScope(input, listing)}:${input.idempotencyKey}`,
            ),
            await this.payloadHash(input),
            emailHash,
            crypto.randomUUID(),
            now,
            now,
            await this.sales.seal({
              name: input.name,
              email: input.email,
              message: input.message,
              offer,
              snapshot,
              ...(input.buyerDetails
                ? { buyerDetails: input.buyerDetails }
                : {}),
              ...(requestMetadata
                ? {
                    requestMetadata:
                      inquiryRequestSchema.parse(requestMetadata),
                  }
                : {}),
            }),
          ),
        await this.tokenWrite(raw, 'verify', id, 1),
        mail,
      ]);
    } catch (e) {
      const raced = await this.receipt(input, listing);
      if (raced) return raced;
      throw e;
    }
    return { id, status: 'verification-pending' };
  }
  async token(raw: string, purpose: 'verify' | 'thread', allowExpired = false) {
    if (!/^[A-Za-z0-9_-]{43}$/.test(raw)) return null;
    return this.db
      .prepare(
        `SELECT t.*,l.verification,l.status FROM sales_tokens t JOIN sales_leads l ON l.id=t.lead_id WHERE t.token_hash=? AND t.purpose=? ${allowExpired ? '' : 'AND t.revoked_at IS NULL AND t.expires_at>?'} LIMIT 1`,
      )
      .bind(
        ...(allowExpired
          ? [await tokenHash(raw), purpose]
          : [await tokenHash(raw), purpose, Date.now()]),
      )
      .first<{
        lead_id: string;
        consumed_at: number | null;
        revoked_at: number | null;
        expires_at: number;
        verification: string;
        status: string;
      }>();
  }
  async confirm(raw: string): Promise<string | null> {
    const expired = () =>
      new SalesError(
        'LINK_EXPIRED',
        'This confirmation link expired or was revoked.',
        403,
      );
    const grant = await this.token(raw, 'verify');
    if (!grant || grant.status === 'spam') throw expired();

    // Derive the same scoped capability on retry without storing a plaintext token.
    const thread = await this.sales.hash(
      'confirmed-thread',
      `${grant.lead_id}:${raw}`,
    );
    if (!grant.consumed_at) {
      const now = Date.now();
      const hash = await tokenHash(raw);
      try {
        await this.sales.atomic([
          ...this.sales.guard(
            `EXISTS(SELECT 1 FROM sales_tokens t JOIN sales_leads l ON l.id=t.lead_id WHERE t.token_hash=? AND t.purpose='verify' AND t.consumed_at IS NULL AND t.revoked_at IS NULL AND t.expires_at>${SQLITE_NOW_MS} AND l.verification='pending' AND l.status!='spam')`,
            [hash],
          ),
          this.db
            .prepare(
              'UPDATE sales_tokens SET consumed_at=?,grant_id=? WHERE token_hash=?',
            )
            .bind(now, crypto.randomUUID(), hash),
          this.db
            .prepare(
              "UPDATE sales_leads SET verification='verified',revision=?,updated_at=? WHERE id=?",
            )
            .bind(crypto.randomUUID(), now, grant.lead_id),
          await this.tokenWrite(
            thread,
            'thread',
            grant.lead_id,
            7,
            confirmationThreadGrant,
          ),
          await this.outbox(grant.lead_id, grant.lead_id, 'seller-alert', {
            recipient: null,
            subject: 'A domain inquiry is confirmed',
            url: `${this.publicBase}/#/sales/inbox/${grant.lead_id}`,
            reference: grant.lead_id,
          }),
        ]);
      } catch (problem) {
        const current = await this.token(raw, 'verify');
        if (!current || current.status === 'spam') throw expired();
        if (!current.consumed_at) throw problem;
      }
    }
    const lead = await this.lead(grant.lead_id);
    if (lead.listing_id)
      await recordJourney(
        this.db,
        lead.listing_id,
        'inquiry-verified',
        grant.lead_id,
      );
    const active = await this.token(thread, 'thread');
    return active?.lead_id === lead.id &&
      active.verification === 'verified' &&
      active.status !== 'spam'
      ? thread
      : null;
  }
  async lead(id: string) {
    const row = await this.db
      .prepare('SELECT * FROM sales_leads WHERE id=?')
      .bind(id)
      .first<LeadRow>();
    if (!row) throw new SalesError('MISSING', 'Inquiry not found.', 404);
    return {
      ...row,
      payload: await this.sales.open(row.sealed, leadPayloadSchema),
    };
  }
  async list(cursor = '', status = '', verification = '') {
    let position: [number, string] = [Number.MAX_SAFE_INTEGER, ''];
    if (cursor) {
      try {
        position = z
          .tuple([z.number().int().nonnegative(), z.string().uuid()])
          .parse(JSON.parse(new TextDecoder().decode(decodeBase64Url(cursor))));
      } catch {
        throw new SalesError('CURSOR_INVALID', 'Invalid inbox cursor.');
      }
    }
    const rows = await this.db
      .prepare(
        "SELECT id FROM sales_leads WHERE (updated_at<? OR (updated_at=? AND id>?)) AND (?='' OR status=?) AND (?='' OR verification=?) ORDER BY updated_at DESC,id LIMIT 101",
      )
      .bind(
        position[0],
        position[0],
        position[1],
        status,
        status,
        verification,
        verification,
      )
      .all<{ id: string }>();
    const page = await Promise.all(
      rows.results.slice(0, 100).map(async (r) => {
        const l = await this.lead(r.id);
        return {
          id: l.id,
          domain: l.payload.snapshot.domain,
          ...(!l.listing_id ? { kind: 'unlisted-domain' as const } : {}),
          name: l.payload.name,
          offer: l.payload.offer,
          revision: l.revision,
          verification: l.verification,
          status: l.status,
          updatedAt: l.updated_at,
          followUpAt: l.follow_up_at,
        };
      }),
    );
    return {
      items: page,
      cursor:
        rows.results.length > 100
          ? encodeBase64Url(
              new TextEncoder().encode(
                JSON.stringify([page.at(-1)!.updatedAt, page.at(-1)!.id]),
              ),
            )
          : null,
    };
  }
  async thread(id: string, buyer = false, cursor = '') {
    const l = await this.lead(id);
    let before = 0;
    if (cursor) {
      try {
        const position = await this.sales.open(
          cursor.replaceAll('-', '+').replaceAll('_', '/'),
          z
            .object({
              lead: z.string().uuid(),
              buyer: z.boolean(),
              before: z.number().int().positive(),
            })
            .strict(),
        );
        if (position.lead !== id || position.buyer !== buyer)
          throw new Error('scope');
        before = position.before;
      } catch {
        throw new SalesError(
          'CURSOR_INVALID',
          'This message cursor is invalid or expired.',
        );
      }
    }
    const rows = await this.db
      .prepare(
        `SELECT id,direction,created_at,sealed,sequence FROM sales_messages WHERE lead_id=? AND (?=0 OR sequence<?) ${buyer ? "AND direction IN ('reply','buyer')" : ''} ORDER BY sequence DESC LIMIT 101`,
      )
      .bind(id, before, before)
      .all<{
        id: string;
        direction: string;
        created_at: number;
        sealed: string;
        sequence: number;
      }>();
    const messages = await Promise.all(
      rows.results
        .slice(0, 100)
        .reverse()
        .map(async (r) => ({
          id: r.id,
          direction: r.direction,
          createdAt: r.created_at,
          body: (await this.sales.open(r.sealed, bodySchema)).body,
        })),
    );
    const common = {
      id,
      original: {
        name: l.payload.name,
        message: l.payload.message,
        offer: l.payload.offer,
        snapshot: l.payload.snapshot,
      },
      messages,
      cursor:
        rows.results.length > 100
          ? (
              await this.sales.seal({
                lead: id,
                buyer,
                before: rows.results[99].sequence,
              })
            )
              .replaceAll('+', '-')
              .replaceAll('/', '_')
          : null,
    };
    if (buyer) {
      const reply = await this.db
        .prepare(
          "SELECT 1 FROM sales_messages WHERE lead_id=? AND direction='reply' LIMIT 1",
        )
        .bind(id)
        .first();
      return {
        ...common,
        original: {
          message: l.payload.message,
          offer: l.payload.offer,
          snapshot: { domain: l.payload.snapshot.domain },
        },
        buyerStatus: reply
          ? ('seller-replied' as const)
          : ('awaiting-seller-review' as const),
      };
    }
    const deliveries = await this.db
      .prepare(
        'SELECT id,message_id,kind,state,attempts,updated_at FROM sales_outbox WHERE lead_id=? ORDER BY updated_at DESC LIMIT 100',
      )
      .bind(id)
      .all();
    const events = await this.db
      .prepare(
        "SELECT id,sealed,created_at FROM sales_events WHERE lead_id=? AND kind='outcome' ORDER BY created_at,id LIMIT 100",
      )
      .bind(id)
      .all<{ id: string; sealed: string; created_at: number }>();
    const outcomes = await Promise.all(
      events.results.map(async (r) => {
        const outcome = await this.sales.open(r.sealed, saleOutcomeSchema);
        let coreEvidence:
          | ReturnType<typeof resolveSaleEvidence>
          | { status: string }
          | undefined;
        if (outcome.coreSale) {
          try {
            coreEvidence = resolveSaleEvidence(
              l.payload.snapshot.domain,
              outcome.coreSale,
            );
          } catch {
            coreEvidence = { status: 'unknown-or-unavailable' };
          }
        }
        return {
          id: r.id,
          createdAt: r.created_at,
          ...outcome,
          ...(coreEvidence ? { coreEvidence } : {}),
        };
      }),
    );
    return {
      ...common,
      email: l.payload.email,
      buyerDetails: l.payload.buyerDetails ?? null,
      requestMetadata: l.payload.requestMetadata ?? null,
      receivedAt: l.created_at,
      revision: l.revision,
      verification: l.verification,
      status: l.status,
      followUpAt: l.follow_up_at,
      deliveries: deliveries.results,
      outcomes,
      saleEvidence: l.listing_id
        ? saleEvidenceChoices(l.payload.snapshot.domain)
        : [],
    };
  }
  async message(
    id: string,
    value: z.infer<typeof messageSchema>,
    buyer = false,
    emailGrant?: {
      tokenHash: string;
      participantHash: string;
      purpose: string;
    },
  ): Promise<{ id: string }> {
    const input = messageSchema.parse(value),
      l = await this.lead(id);
    const direction = buyer ? 'buyer' : input.direction;
    if (direction === 'reply' && (await this.suppressed(l.payload.email)))
      throw new SalesError('BLOCKED', 'This recipient is blocked.', 403);
    const hash = await this.sales.hash(
      'message-request',
      `${id}:${input.idempotencyKey}`,
    );
    const digest = await this.sales.hash(
      'message-payload',
      JSON.stringify([direction, input.body]),
    );
    const old = await this.db
      .prepare(
        'SELECT id,payload_hash FROM sales_messages WHERE request_hash=?',
      )
      .bind(hash)
      .first<{ id: string; payload_hash: string }>();
    if (old) {
      if (old.payload_hash !== digest) throw conflict();
      return { id: old.id };
    }
    if (l.revision !== input.revision) throw conflict();
    if (
      direction !== 'private-note' &&
      (l.verification !== 'verified' || l.status === 'spam')
    )
      throw new SalesError(
        'NOT_VERIFIED',
        'Only verified, unblocked inquiries can receive replies.',
        403,
      );
    const message = crypto.randomUUID(),
      raw = token(),
      now = Date.now();
    const statements = [
      ...(emailGrant
        ? this.sales.guard(
            `EXISTS(SELECT 1 FROM sales_tokens WHERE token_hash=? AND lead_id=? AND purpose=? AND grant_id=? AND revoked_at IS NULL AND expires_at>${SQLITE_NOW_MS}) AND EXISTS(SELECT 1 FROM sales_leads WHERE id=? AND verification='verified' AND status!='spam') AND NOT EXISTS(SELECT 1 FROM sales_suppression WHERE email_hash=? AND expires_at>${SQLITE_NOW_MS})`,
            [
              emailGrant.tokenHash,
              id,
              emailGrant.purpose,
              emailGrant.participantHash,
              id,
              await this.sales.hash('suppression-email', l.payload.email),
            ],
          )
        : []),
      ...this.sales.guard(
        'EXISTS(SELECT 1 FROM sales_leads WHERE id=? AND revision=?)',
        [id, input.revision],
      ),
      this.db
        .prepare(
          'INSERT INTO sales_messages(id,lead_id,request_hash,payload_hash,direction,created_at,sealed,sequence) SELECT ?,?,?,?,?,?,?,COALESCE(MAX(sequence),0)+1 FROM sales_messages WHERE lead_id=?',
        )
        .bind(
          message,
          id,
          hash,
          digest,
          direction,
          now,
          await this.sales.seal({
            body: input.body,
            recipient: direction === 'reply' ? l.payload.email : null,
          }),
          id,
        ),
      this.db
        .prepare('UPDATE sales_leads SET revision=?,updated_at=? WHERE id=?')
        .bind(crypto.randomUUID(), now, id),
    ];
    if (direction === 'reply')
      statements.push(
        this.db
          .prepare(
            "UPDATE sales_tokens SET revoked_at=? WHERE lead_id=? AND purpose='thread' AND revoked_at IS NULL AND grant_id IS NOT ?",
          )
          .bind(now, id, confirmationThreadGrant),
        await this.tokenWrite(raw, 'thread', id, 7),
        await this.outbox(
          message,
          id,
          'buyer-reply',
          {
            recipient: l.payload.email,
            subject: 'A reply to your domain inquiry',
            url: `${this.publicBase}/t/${raw}`,
            reference: id,
          },
          message,
        ),
      );
    if (direction === 'buyer')
      statements.push(
        await this.outbox(
          message,
          id,
          'seller-alert',
          {
            recipient: null,
            subject: 'New message about a domain',
            url: `${this.publicBase}/#/sales/inbox/${id}`,
            reference: id,
          },
          message,
        ),
      );
    await this.sales.atomic(statements);
    return { id: message };
  }
  async update(
    id: string,
    revision: string,
    status: z.infer<typeof conversationStatusSchema>,
    followUpAt: number | null,
    outcome?: z.infer<typeof saleOutcomeSchema>,
  ): Promise<void> {
    status = conversationStatusSchema.parse(status);
    const l = await this.lead(id),
      statements = [
        ...this.sales.guard(
          'EXISTS(SELECT 1 FROM sales_leads WHERE id=? AND revision=?)',
          [id, revision],
        ),
      ];
    statements.push(
      this.db
        .prepare(
          'UPDATE sales_leads SET status=?,follow_up_at=?,revision=?,updated_at=? WHERE id=?',
        )
        .bind(status, followUpAt, crypto.randomUUID(), Date.now(), id),
    );
    if (status === 'spam')
      statements.push(
        this.db
          .prepare(
            'INSERT INTO sales_suppression(email_hash,expires_at,sealed) VALUES(?,?,?) ON CONFLICT(email_hash) DO UPDATE SET expires_at=excluded.expires_at,sealed=excluded.sealed',
          )
          .bind(
            await this.sales.hash('suppression-email', l.payload.email),
            Date.now() + SALE_RETENTION.suppressionMs,
            await this.sales.seal({ email: l.payload.email }),
          ),
        this.db
          .prepare('UPDATE sales_tokens SET revoked_at=? WHERE lead_id=?')
          .bind(Date.now(), id),
        this.db
          .prepare(
            "UPDATE sales_outbox SET state='suppressed',updated_at=? WHERE lead_id=? AND (state IN ('queued','retryable') OR (state='leased' AND claimed_at IS NULL))",
          )
          .bind(Date.now(), id),
      );
    if (status !== 'spam' && l.status === 'spam')
      statements.push(
        this.db
          .prepare('DELETE FROM sales_suppression WHERE email_hash=?')
          .bind(await this.sales.hash('suppression-email', l.payload.email)),
      );
    if (!l.listing_id && (outcome || status === 'agreed'))
      throw new SalesError(
        'UNLISTED_INQUIRY',
        'This inquiry has no sale listing.',
      );
    if (outcome) {
      outcome = saleOutcomeSchema.parse(outcome);
      if (outcome.coreSale)
        resolveSaleEvidence(
          l.payload.snapshot.domain,
          outcome.coreSale,
          outcome.price,
        );
      statements.push(
        this.db
          .prepare(
            'INSERT INTO sales_events(id,listing_id,lead_id,kind,created_at,sealed) VALUES(?,?,?,?,?,?)',
          )
          .bind(
            crypto.randomUUID(),
            l.listing_id,
            id,
            'outcome',
            Date.now(),
            await this.sales.seal(outcome),
          ),
      );
      if (
        ['payment-reported', 'transfer-reported', 'completed'].includes(
          outcome.state,
        )
      )
        statements.push(
          this.db
            .prepare(
              'UPDATE sale_drafts SET availability=?,operational_revision=? WHERE id=?',
            )
            .bind(
              outcome.state === 'completed' ? 'sold' : 'sale-pending',
              crypto.randomUUID(),
              l.listing_id,
            ),
        );
      if (outcome.state === 'canceled')
        statements.push(
          this.db
            .prepare(
              `UPDATE sale_drafts SET availability='paused',operational_revision=? WHERE id=? AND availability IN ('sale-pending','sold',${PUBLIC_SALE_AVAILABILITY_SQL})`,
            )
            .bind(crypto.randomUUID(), l.listing_id),
        );
    }
    if (status === 'agreed')
      statements.push(
        this.db
          .prepare(
            `UPDATE sale_drafts SET availability='sale-pending',operational_revision=? WHERE id=? AND availability IN (${PUBLIC_SALE_AVAILABILITY_SQL})`,
          )
          .bind(crypto.randomUUID(), l.listing_id),
      );
    await this.sales.atomic(statements);
  }
  async resend(raw: string, purpose: 'thread' | 'verify'): Promise<void> {
    const old = await this.token(raw, purpose, true);
    if (
      !old ||
      old.revoked_at ||
      old.status === 'spam' ||
      old.expires_at < Date.now() - 30 * 86400_000
    )
      return;
    if (purpose === 'verify' && old.verification !== 'pending') return;
    await this.reserve(`resend-hour:${old.lead_id}`, 3, 3600_000);
    await this.reserve(`resend-day:${old.lead_id}`, 5, 86400_000);
    const l = await this.lead(old.lead_id),
      next = token();
    await this.sales.atomic([
      ...this.sales.guard(
        'EXISTS(SELECT 1 FROM sales_tokens WHERE token_hash=? AND revoked_at IS NULL)',
        [await tokenHash(raw)],
      ),
      this.db
        .prepare(
          'UPDATE sales_tokens SET revoked_at=? WHERE lead_id=? AND purpose=?',
        )
        .bind(Date.now(), l.id, purpose),
      this.obsoleteLinkMail(l.id, purpose),
      this.db
        .prepare(
          "UPDATE sales_tokens SET revoked_at=? WHERE lead_id=? AND purpose IN ('email-owner','email-buyer') AND revoked_at IS NULL",
        )
        .bind(Date.now(), l.id),
      await this.tokenWrite(next, purpose, l.id, purpose === 'thread' ? 7 : 1),
      await this.outbox(
        crypto.randomUUID(),
        l.id,
        purpose === 'thread' ? 'buyer-reply' : 'verification',
        {
          recipient: l.payload.email,
          subject:
            purpose === 'thread'
              ? 'Your inquiry conversation link'
              : 'Confirm your domain inquiry',
          url: `${this.publicBase}/${purpose === 'thread' ? 't' : 'i'}/${next}`,
          reference: l.id,
        },
      ),
    ]);
  }
  private obsoleteLinkMail(lead: string, purpose: 'verify' | 'thread') {
    return this.db
      .prepare(
        "UPDATE sales_outbox SET state='suppressed',lease_token=NULL,lease_expires_at=NULL,updated_at=? WHERE lead_id=? AND kind=? AND (state IN ('queued','retryable') OR (state='leased' AND claimed_at IS NULL))",
      )
      .bind(
        Date.now(),
        lead,
        purpose === 'thread' ? 'buyer-reply' : 'verification',
      );
  }
  async freshLink(id: string): Promise<void> {
    const l = await this.lead(id),
      purpose = l.verification === 'verified' ? 'thread' : 'verify';
    if (l.status === 'spam')
      throw new SalesError('BLOCKED', 'This inquiry is blocked.', 403);
    if (await this.suppressed(l.payload.email))
      throw new SalesError(
        'BLOCKED',
        'This recipient is blocked. Reopen the spam conversation to unblock it.',
        403,
      );
    await this.reserve(`resend-hour:${id}`, 3, 3600_000);
    await this.reserve(`resend-day:${id}`, 5, 86400_000);
    await this.reserve(`recipient:${l.payload.email}`, 10, 86400_000);
    const raw = token();
    await this.sales.atomic([
      ...this.sales.guard(
        'EXISTS(SELECT 1 FROM sales_leads WHERE id=? AND revision=?)',
        [id, l.revision],
      ),
      this.db
        .prepare(
          "UPDATE sales_tokens SET revoked_at=? WHERE lead_id=? AND purpose IN ('email-owner','email-buyer') AND revoked_at IS NULL",
        )
        .bind(Date.now(), id),
      this.db
        .prepare(
          'UPDATE sales_tokens SET revoked_at=? WHERE lead_id=? AND purpose=?',
        )
        .bind(Date.now(), id, purpose),
      this.obsoleteLinkMail(id, purpose),
      await this.tokenWrite(raw, purpose, id, purpose === 'thread' ? 7 : 1),
      await this.outbox(
        crypto.randomUUID(),
        id,
        purpose === 'thread' ? 'buyer-reply' : 'verification',
        {
          recipient: l.payload.email,
          subject:
            purpose === 'thread'
              ? 'Your inquiry conversation link'
              : 'Confirm your domain inquiry',
          url: `${this.publicBase}/${purpose === 'thread' ? 't' : 'i'}/${raw}`,
          reference: id,
        },
      ),
    ]);
  }
  private expireOutboxLeases() {
    // Provider dispatch requires a claim. Only a claimed expiry has an unknown outcome.
    return this.db.prepare(
      `UPDATE sales_outbox SET state=CASE WHEN claimed_at IS NULL THEN 'retryable' ELSE 'unknown' END,
         attempts=${releaseUnclaimedReservation},claim_attempt_lease=NULL,
         lease_token=CASE WHEN claimed_at IS NULL THEN NULL ELSE lease_token END,
         lease_expires_at=CASE WHEN claimed_at IS NULL THEN NULL ELSE lease_expires_at END,
         updated_at=${SQLITE_NOW_MS}
       WHERE state='leased' AND lease_expires_at<=${SQLITE_NOW_MS}`,
    );
  }
  async lease(limit = 10) {
    await this.expireOutboxLeases().run();
    const lease = crypto.randomUUID();
    const r = await this.db
      .prepare(
        `UPDATE sales_outbox SET state='leased',lease_token=?,claim_attempt_lease=?,lease_expires_at=${SQLITE_NOW_MS}+?,
           claimed_at=NULL,updated_at=${SQLITE_NOW_MS}
         WHERE id IN (SELECT id FROM sales_outbox WHERE state IN ('queued','retryable') AND due_at<=${SQLITE_NOW_MS} ORDER BY due_at,id LIMIT ?)
           AND state IN ('queued','retryable') RETURNING id,kind,sealed,attempts,lead_id,message_id`,
      )
      .bind(lease, lease, 60_000, Math.min(limit, 10))
      .all<{
        id: string;
        kind: string;
        sealed: string;
        attempts: number;
        lead_id: string;
        message_id: string | null;
      }>();
    const items = await Promise.all(
      r.results.map(async (r) => ({
        id: r.id,
        kind: r.kind,
        leadId: r.lead_id,
        lease,
        attempts: r.attempts,
        mail: {
          ...(await this.sales.open(r.sealed, mailSchema)),
          context: await this.emailContext(r.lead_id, r.message_id),
        },
      })),
    );
    const allowed = [];
    for (const item of items) {
      if (item.mail.recipient && (await this.suppressed(item.mail.recipient)))
        await this.ack(item.id, item.lease, 'suppressed', null);
      else allowed.push(item);
    }
    return allowed;
  }
  async emailContext(id: string, messageId: string | null) {
    const lead = await this.lead(id);
    const latest = messageId
      ? await this.db
          .prepare(
            "SELECT direction,created_at,sealed FROM sales_messages WHERE id=? AND lead_id=? AND direction IN ('reply','buyer')",
          )
          .bind(messageId, id)
          .first<{ direction: string; created_at: number; sealed: string }>()
      : null;
    return salesEmailContextSchema.parse({
      name: lead.payload.name,
      email: lead.payload.email,
      message: lead.payload.message,
      offer: lead.payload.offer,
      snapshot: lead.payload.snapshot,
      receivedAt: lead.created_at,
      latest: latest
        ? {
            direction: latest.direction,
            createdAt: latest.created_at,
            body: (await this.sales.open(latest.sealed, bodySchema)).body,
          }
        : null,
    });
  }
  private async outboxSendIdentity(sealed: string) {
    const mail = await this.sales.open(sealed, mailSchema);
    const rawLink = new URL(mail.url).pathname.match(
      /\/(?:i|t)\/([A-Za-z0-9_-]{43})$/,
    )?.[1];
    const recipientHash = mail.recipient
      ? await this.sales.hash('suppression-email', mail.recipient)
      : '';
    return {
      recipientHash,
      linkHash: rawLink ? await tokenHash(rawLink) : null,
    };
  }

  /** A cached lease is not permission to send. Claim once at the send boundary. */
  async claim(
    id: string,
    lease: string,
    emailRelay?: EmailRelayGrant,
  ): Promise<boolean> {
    const row = await this.db
      .prepare(
        `SELECT sealed,lead_id,kind FROM sales_outbox WHERE ${liveOutboxLease} AND claimed_at IS NULL`,
      )
      .bind(id, lease)
      .first<{ sealed: string; lead_id: string; kind: string }>();
    if (!row) return false;
    const { recipientHash, linkHash } = await this.outboxSendIdentity(
      row.sealed,
    );
    if (emailRelay) {
      const expectedKind =
        emailRelay.purpose === 'email-owner' ? 'seller-alert' : 'buyer-reply';
      const lead = await this.lead(row.lead_id);
      if (
        row.kind !== expectedKind ||
        (emailRelay.purpose === 'email-buyer' &&
          emailRelay.participant.toLowerCase() !==
            lead.payload.email.toLowerCase())
      )
        return false;
      try {
        await this.sales.atomic([
          ...this.sales.guard(
            `EXISTS(SELECT 1 FROM sales_outbox WHERE ${liveOutboxLease} AND sales_outbox.claimed_at IS NULL
               AND ${salesOutboxSendAuthorization})
             AND ?>${SQLITE_NOW_MS}`,
            [
              id,
              lease,
              await this.sales.hash('suppression-email', lead.payload.email),
              linkHash,
              0,
              emailRelay.expiresAt,
            ],
          ),
          this.db
            .prepare(`UPDATE sales_outbox SET ${recordOutboxClaim} WHERE id=?`)
            .bind(id),
          this.db
            .prepare(
              `INSERT INTO sales_tokens(token_hash,purpose,lead_id,expires_at,grant_id) VALUES(?,?,?,MIN(?,${SQLITE_NOW_MS}+?),?)`,
            )
            .bind(
              emailRelay.tokenHash,
              emailRelay.purpose,
              row.lead_id,
              emailRelay.expiresAt,
              7 * 86400_000,
              await this.sales.hash(
                'email-relay-participant',
                emailRelay.participant.toLowerCase(),
              ),
            ),
        ]);
        return true;
      } catch (e) {
        if (e instanceof SalesError && e.code === 'REVISION_CHANGED')
          return false;
        throw e;
      }
    }
    const granted = await this.db
      .prepare(
        `UPDATE sales_outbox SET ${recordOutboxClaim}
         WHERE ${liveOutboxLease} AND claimed_at IS NULL
           AND ${salesOutboxSendAuthorization}
         RETURNING id`,
      )
      .bind(id, lease, recipientHash, linkHash, 0)
      .first();
    return !!granted;
  }
  async relayAdmission(input: {
    token: string;
    from: string;
    ownerEmail: string;
  }) {
    const hash = await tokenHash(input.token);
    const grant = await this.db
      .prepare(
        "SELECT token_hash,lead_id,purpose,grant_id FROM sales_tokens WHERE token_hash=? AND purpose IN ('email-owner','email-buyer') AND revoked_at IS NULL AND expires_at>?",
      )
      .bind(hash, Date.now())
      .first<{
        token_hash: string;
        lead_id: string;
        purpose: string;
        grant_id: string;
      }>();
    if (!grant)
      throw new SalesError(
        'REPLY_UNAVAILABLE',
        'This reply address expired or was revoked. Open the conversation link.',
        403,
      );
    const lead = await this.lead(grant.lead_id);
    const expected =
      grant.purpose === 'email-owner' ? input.ownerEmail : lead.payload.email;
    const participantHash = await this.sales.hash(
      'email-relay-participant',
      input.from.toLowerCase(),
    );
    if (
      input.from.toLowerCase() !== expected.toLowerCase() ||
      participantHash !== grant.grant_id ||
      lead.verification !== 'verified' ||
      lead.status === 'spam' ||
      (await this.suppressed(lead.payload.email))
    )
      throw new SalesError(
        'REPLY_UNAVAILABLE',
        'This reply address is unavailable.',
        403,
      );
    return { grant, lead, participantHash };
  }
  async checkRelay(input: { token: string; from: string; ownerEmail: string }) {
    const { grant } = await this.relayAdmission(input);
    await this.reserve(`email-relay-grant:${grant.token_hash}`, 20, 3600_000);
    await this.reserve(`email-relay-lead:${grant.lead_id}`, 20, 3600_000);
  }
  async relayMessage(input: RelayMessage) {
    input = { ...input, body: redactRelaySecrets(input.body).trim() };
    for (let attempt = 0; attempt < 3; attempt++) {
      const { grant, lead, participantHash } = await this.relayAdmission(input);
      const digest = encodeHex(
        await sha256(
          `${lead.id}:${grant.purpose}:${input.from.toLowerCase()}:${input.messageId}`,
        ),
      );
      const key = `${digest.slice(0, 8)}-${digest.slice(8, 12)}-5${digest.slice(13, 16)}-a${digest.slice(17, 20)}-${digest.slice(20, 32)}`;
      const buyer = grant.purpose === 'email-buyer';
      try {
        return await this.message(
          lead.id,
          {
            direction: 'reply',
            body: input.body,
            revision: lead.revision,
            idempotencyKey: key,
          },
          buyer,
          {
            tokenHash: grant.token_hash,
            purpose: grant.purpose,
            participantHash,
          },
        );
      } catch (e) {
        if (!(e instanceof SalesError) || e.code !== 'REVISION_CHANGED')
          throw e;
        // A competing delivery may already have committed this Message-ID.
        const old = await this.db
          .prepare(
            'SELECT id,payload_hash FROM sales_messages WHERE request_hash=?',
          )
          .bind(await this.sales.hash('message-request', `${lead.id}:${key}`))
          .first<{ id: string; payload_hash: string }>();
        if (old) {
          const payloadHash = await this.sales.hash(
            'message-payload',
            JSON.stringify([buyer ? 'buyer' : 'reply', input.body]),
          );
          if (old.payload_hash !== payloadHash)
            throw new SalesError(
              'EMAIL_MESSAGE_CHANGED',
              'This Message-ID was already received with different content.',
              409,
            );
          await this.relayAdmission(input);
          return { id: old.id };
        }
        // Re-admit on each retry so revocation and participant changes win.
      }
    }
    await this.relayAdmission(input);
    throw new SalesError(
      'RELAY_RETRY_LATER',
      'The conversation is busy. Retry delivery later.',
      503,
    );
  }

  async ack(
    id: string,
    lease: string,
    state: DeliveryState,
    receipt: string | null,
    retryAfter = 60_000,
  ): Promise<void> {
    if (
      !['accepted', 'retryable', 'unknown', 'failed', 'suppressed'].includes(
        state,
      )
    )
      throw new SalesError(
        'DELIVERY_INVALID',
        'Invalid delivery acknowledgement.',
      );
    const retainAttempt =
      state === 'accepted' ||
      salesRecoverableOutcomeSchema.safeParse({ state, receipt }).success;
    const r = await this.db
      .prepare(
        `UPDATE sales_outbox SET state=CASE WHEN ?='retryable' AND claimed_at IS NOT NULL AND attempts>=${salesAttemptLimit} THEN 'failed' ELSE ? END,
           attempts=${releaseUnclaimedReservation},claim_attempt_lease=NULL,
           lease_token=CASE WHEN ?=1 AND claimed_at IS NOT NULL THEN lease_token ELSE NULL END,
           lease_expires_at=NULL,provider_receipt=?,due_at=${SQLITE_NOW_MS}+?,updated_at=${SQLITE_NOW_MS}
         WHERE ${liveOutboxLease} RETURNING id`,
      )
      .bind(
        state,
        state,
        retainAttempt ? 1 : 0,
        receipt,
        Math.max(60_000, retryAfter),
        id,
        lease,
      )
      .first();
    if (!r)
      throw conflict(
        'This delivery lease expired or belongs to another worker.',
      );
  }
  /** A saved outcome can resolve only its exact prior send claim. */
  async reconcileDelivery(
    id: string,
    lease: string,
    outcome: SalesClaimOutcome,
  ): Promise<boolean> {
    const retry = outcome.state === 'retryable';
    const row = retry
      ? await this.db
          .prepare(
            `SELECT sealed FROM sales_outbox WHERE ${claimedOutboxAttempt}`,
          )
          .bind(id, lease)
          .first<{ sealed: string }>()
      : null;
    if (retry && !row) return false;
    const identity = row && (await this.outboxSendIdentity(row.sealed));
    const updateState = identity
      ? `CASE WHEN attempts>=${salesAttemptLimit} THEN 'failed'
           WHEN ${salesOutboxSendAuthorization} THEN 'retryable' ELSE 'suppressed' END`
      : '?';
    const stateArgs = identity
      ? [identity.recipientHash, identity.linkHash, SALES_RATE_LIMIT_RETRY_MS]
      : [outcome.state];
    const [recorded, existing] = await this.db.batch<{ id: string }>([
      this.db
        .prepare(
          `UPDATE sales_outbox SET state=${updateState},lease_expires_at=NULL,claim_attempt_lease=NULL,
           provider_receipt=?,updated_at=${SQLITE_NOW_MS}
           ${row ? `,due_at=${SQLITE_NOW_MS}+?` : ''}
         WHERE ${claimedOutboxAttempt} AND state IN ('leased','unknown')
           ${row ? 'AND sealed=?' : ''} RETURNING id`,
        )
        .bind(
          ...stateArgs,
          outcome.receipt,
          ...(row ? [SALES_RATE_LIMIT_RETRY_MS] : []),
          id,
          lease,
          ...(row ? [row.sealed] : []),
        ),
      this.db
        .prepare(
          `SELECT id FROM sales_outbox WHERE ${claimedOutboxAttempt}
         AND ${retry ? "state IN ('retryable','failed','suppressed')" : 'state=?'}
         AND provider_receipt IS ?`,
        )
        .bind(id, lease, ...(retry ? [] : [outcome.state]), outcome.receipt),
    ]);
    return Boolean(recorded.results[0] || existing.results[0]);
  }
  async remove(id: string, revision: string): Promise<void> {
    await this.sales.atomic([
      ...this.sales.guard(
        'EXISTS(SELECT 1 FROM sales_leads WHERE id=? AND revision=?)',
        [id, revision],
      ),
      this.db.prepare('DELETE FROM sales_leads WHERE id=?').bind(id),
      this.db.prepare('DELETE FROM sales_events WHERE lead_id=?').bind(id),
    ]);
  }
  async cleanup(): Promise<void> {
    const now = Date.now();
    await this.db.batch([
      this.expireOutboxLeases(),
      this.db
        .prepare(
          "DELETE FROM sales_events WHERE lead_id IN (SELECT id FROM sales_leads WHERE (verification='pending' AND created_at<?) OR (verification IN ('verified','expired','blocked') AND updated_at<?))",
        )
        .bind(
          now - SALE_RETENTION.pendingMs,
          now - SALE_RETENTION.conversationMs,
        ),
      this.db
        .prepare(
          "DELETE FROM sales_leads WHERE verification='pending' AND created_at<?",
        )
        .bind(now - SALE_RETENTION.pendingMs),
      this.db
        .prepare(
          "DELETE FROM sales_leads WHERE verification IN ('verified','expired','blocked') AND updated_at<?",
        )
        .bind(now - SALE_RETENTION.conversationMs),
      this.db.prepare('DELETE FROM sales_abuse WHERE expires_at<?').bind(now),
      this.db
        .prepare('DELETE FROM sales_suppression WHERE expires_at<?')
        .bind(now),
      this.db
        .prepare(
          "DELETE FROM sales_tokens WHERE purpose IN ('email-owner','email-buyer') AND (expires_at<? OR revoked_at IS NOT NULL)",
        )
        .bind(now),
      this.db
        .prepare('DELETE FROM sales_tokens WHERE expires_at<?')
        .bind(now - 30 * 86400_000),
      this.db
        .prepare(
          "DELETE FROM sales_jobs WHERE status='finished' AND updated_at<?",
        )
        .bind(now - 90 * 86400_000),
      this.db
        .prepare(
          'DELETE FROM sales_reviews WHERE expires_at<? AND consumed_at IS NULL',
        )
        .bind(now),
    ]);
  }
}
