import {
  beforeAll,
  beforeEach,
  afterAll,
  describe,
  it,
  expect,
  vi,
} from 'vitest';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readdirSync, readFileSync } from 'node:fs';
import { drainSalesWorkspace, drainSales } from './sales-notifications';
import {
  recipientEmailHash,
  recipientStatus,
  recordVerifiedRecipient,
} from './verified-recipient';
import { verifyGatewayRequest } from '../shared/gateway-proof';
import { createHash } from 'node:crypto';
import { receiveSalesReply } from './sales-relay';
import { notificationDefaults } from '../shared/notification-policy';
import { Hono } from 'hono';
import { createSalesInternalRoutes } from '../worker/sales-internal';
import { SalesStore, readPublicSale } from '../worker/sales-store';
import { SalesInquiryStore } from '../worker/sales-inquiry-store';
import { emptySale } from '../shared/hosted-sales';
import { SALES_SUPPRESSED_BEFORE_SEND } from '../shared/sales-delivery-outcome';

let mf: Miniflare,
  db: D1Database,
  tenantDb: D1Database,
  sends: number,
  acks: Record<string, unknown>[],
  fail: boolean,
  claimAllowed: boolean;
const workspace = '11111111-1111-4111-8111-111111111111',
  user = '22222222-2222-4222-8222-222222222222',
  outbox = '33333333-3333-4333-8333-333333333333',
  lead = '44444444-4444-4444-8444-444444444444',
  lease = '55555555-5555-4555-8555-555555555555',
  secret = 'synthetic-notification-key'.repeat(3);
function env(): HostedEnv {
  return {
    CONTROL_DB: db,
    AUTH_PEPPER: 'fixture-auth-pepper',
    CANONICAL_ORIGIN: 'https://accounts.example',
    WORKSPACES: JSON.stringify([
      { id: workspace, binding: 'WORKSPACE_0', label: 'Sample' },
    ]),
    GATEWAY_KEYS: JSON.stringify({ [workspace]: secret }),
    SALES_MAIL_ENABLED: 'true',
    SALES_MAIL_DELIVERY_VERIFIED: 'true',
    SALES_EMAIL_FROM: 'sales@mail.domains.domains',
    SALES_MAIL_DAILY_LIMIT: '10',
    SALES_MAIL_MONTHLY_LIMIT: '100',
    SALES_EMAIL: {
      send: async () => {
        sends++;
        if (fail) throw new Error('Synthetic ambiguous failure');
        return { messageId: 'mock-provider-receipt' };
      },
    },
    WORKSPACE_0: {
      fetch: async (r: Request) => {
        expect(
          (await verifyGatewayRequest(secret, workspace, r))?.sales?.purpose,
        ).toBe('sales-notifications');
        const p = new URL(r.url).pathname;
        if (p.endsWith('/due')) return Response.json({ dueAt: Date.now() - 1 });
        if (p.endsWith('/lease'))
          return Response.json({
            items: [
              {
                id: outbox,
                kind: 'verification',
                leadId: lead,
                lease,
                attempts: 1,
                mail: {
                  recipient: 'buyer@example.com',
                  subject: 'Sample inquiry',
                  url: `https://accounts.example/w/${workspace}/i/${'x'.repeat(43)}`,
                  reference: lead,
                },
              },
            ],
          });
        if (p.endsWith('/claim')) return Response.json({ ok: claimAllowed });
        acks.push(await r.json());
        return Response.json({ ok: true });
      },
    },
  } as HostedEnv;
}
beforeAll(async () => {
  mf = new Miniflare(
    convertV4MiniflareOptions({
      workers: [
        {
          name: 'sales-notifications-test',
          modules: true,
          script: 'export default {fetch(){return new Response("ok")}}',
          compatibilityDate: '2026-10-08',
          d1Databases: ['DB', 'TENANT'],
        },
      ],
    }),
  );
  db = await mf.getD1Database('DB');
  for (const f of readdirSync('hosted/migrations').sort())
    await db.exec(
      readFileSync('hosted/migrations/' + f, 'utf8')
        .replace(/^--.*$/gm, '')
        .replace(/\n/g, ' '),
    );
  tenantDb = await mf.getD1Database('TENANT');
  for (const file of [
    '0002_publication.sql',
    '0004_sales.sql',
    '0005_sales_inquiries.sql',
    '0009_sales_lifecycle.sql',
    '0018_sales_claim_attempts.sql',
  ])
    await tenantDb.exec(
      readFileSync('migrations/' + file, 'utf8')
        .replace(/^--.*$/gm, '')
        .replace(/\n/g, ' '),
    );
}, 30000);
afterAll(async () => mf?.dispose());
beforeEach(async () => {
  await db.batch(
    [
      'pending_workspaces',
      'notification_preferences',
      'sales_verified_recipients',
      'sales_dispatch_checkpoints',
      'closure_requests',
      'sales_delivery_receipts',
      'sales_email_budgets',
      'email_budgets',
      'users',
      'workspaces',
    ].map((t) => db.prepare(`DELETE FROM ${t}`)),
  );
  await db
    .prepare('INSERT INTO workspaces(id,label,enabled) VALUES(?,?,1)')
    .bind(workspace, 'Sample')
    .run();
  await db
    .prepare(
      'INSERT INTO users(id,email,workspace_id,password_hash,created_at) VALUES(?,?,?,?,?)',
    )
    .bind(user, 'seller@example.com', workspace, 'fixture-only', Date.now())
    .run();
  sends = 0;
  acks = [];
  fail = false;
  claimAllowed = true;
});
async function verified() {
  const e = env();
  await db
    .prepare(
      'INSERT INTO sales_verified_recipients(workspace_id,email_hash,verified_at) VALUES(?,?,?)',
    )
    .bind(workspace, recipientEmailHash(e, 'seller@example.com'), Date.now())
    .run();
  return e;
}
it('honors a stored v1 recipient hash and replaces it only within its workspace', async () => {
  const e = env();
  await db
    .prepare(
      'INSERT INTO sales_verified_recipients(workspace_id,email_hash,verified_at) VALUES(?,?,1)',
    )
    .bind(
      workspace,
      '5d0929ed84d2505d151b1d02c841437e3f6818b20d4452ef680b6bab95272e22',
    )
    .run();

  expect(await recipientStatus(e, workspace, 'SELLER@example.com')).toEqual({
    address: 'SE…@example.com',
    verified: true,
  });
  const other = '77777777-7777-4777-8777-777777777777';
  expect((await recipientStatus(e, other, 'seller@example.com')).verified).toBe(
    false,
  );

  await recordVerifiedRecipient(e, workspace, 'replacement@example.com', 2);
  expect(
    (await recipientStatus(e, workspace, 'seller@example.com')).verified,
  ).toBe(false);
  expect(
    (await recipientStatus(e, workspace, 'replacement@example.com')).verified,
  ).toBe(true);
});
it('shares the auth campaign ceiling before sending inquiry mail', async () => {
  const e = await verified();
  e.EMAIL_CAMPAIGN_ID = 'conference-test';
  e.EMAIL_CAMPAIGN_LIMIT = '1';
  e.EMAIL_CAMPAIGN_DAILY_LIMIT = '10';
  await db
    .prepare(
      "INSERT INTO email_budgets(bucket,count,expires_at) VALUES('campaign:conference-test',1,253402300799000)",
    )
    .run();
  await drainSalesWorkspace(e, workspace);
  expect(sends).toBe(0);
  expect(acks.some((ack) => ack.state === 'retryable')).toBe(true);
  expect(
    (await db.prepare('SELECT * FROM sales_email_budgets').all()).results,
  ).toEqual([]);
  expect(
    (await db.prepare('SELECT bucket,count FROM email_budgets').all()).results,
  ).toEqual([{ bucket: 'campaign:conference-test', count: 1 }]);
});
it('leaves the other Sales counters intact when a workspace hits its cap', async () => {
  const e = await verified();
  e.SALES_MAIL_DAILY_LIMIT = '100';
  const day = new Date().toISOString().slice(0, 10);
  const expiry = Date.now() + 86_400_000;
  await db.batch([
    db
      .prepare(
        'INSERT INTO sales_email_budgets(bucket,count,expires_at) VALUES(?,30,?)',
      )
      .bind(workspace + ':day:' + day, expiry),
    db
      .prepare(
        'INSERT INTO sales_email_budgets(bucket,count,expires_at) VALUES(?,2,?)',
      )
      .bind('global:day:' + day, expiry),
  ]);
  const budgets = () =>
    db.prepare('SELECT * FROM sales_email_budgets ORDER BY bucket').all();
  const before = (await budgets()).results;
  await drainSalesWorkspace(e, workspace);
  expect(sends).toBe(0);
  expect(acks).toMatchObject([{ state: 'retryable' }]);
  expect((await budgets()).results).toEqual(before);
});
it('counts one successful concurrent reservation in every Sales and campaign bucket', async () => {
  const e = await verified();
  e.EMAIL_CAMPAIGN_ID = 'conference-test';
  e.EMAIL_CAMPAIGN_LIMIT = '1';
  e.EMAIL_CAMPAIGN_DAILY_LIMIT = '10';
  await Promise.all([
    drainSalesWorkspace(e, workspace),
    drainSalesWorkspace(e, workspace),
  ]);
  expect(sends).toBe(1);
  expect(acks.map(({ state }) => state).sort()).toEqual([
    'accepted',
    'retryable',
  ]);
  expect(
    (await db.prepare('SELECT count FROM sales_email_budgets').all()).results,
  ).toEqual([{ count: 1 }, { count: 1 }, { count: 1 }]);
  expect(
    (await db.prepare('SELECT count FROM email_budgets').all()).results,
  ).toEqual([{ count: 1 }, { count: 1 }]);
});
it.each([
  ['closure', 'verification', 'suppressed'],
  ['address change', 'seller-alert', 'suppressed'],
  ['verification loss', 'buyer-reply', 'suppressed'],
  ['seller opt-out', 'seller-alert', 'suppressed'],
  ['seller opt-out', 'verification', 'accepted'],
  ['seller opt-out', 'buyer-reply', 'accepted'],
] as const)(
  'handles %s during claim of %s as %s',
  async (change, kind, expected) => {
    const e = await verified();
    e.NOTIFICATION_POLICY_ENABLED = 'true';
    const service = e.WORKSPACE_0 as Fetcher;
    const original = service.fetch.bind(service);
    let changed = false;
    e.WORKSPACE_0 = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname;
        if (path.endsWith('/claim')) {
          if (change === 'closure')
            await db
              .prepare(
                'INSERT INTO closure_requests(workspace_id,user_id,requested_at,purge_after) VALUES(?,?,?,?)',
              )
              .bind(workspace, user, Date.now(), Date.now() + 86400_000)
              .run();
          else if (change === 'address change')
            await db
              .prepare('UPDATE users SET email=? WHERE id=?')
              .bind('changed@example.com', user)
              .run();
          else if (change === 'verification loss')
            await db
              .prepare(
                'DELETE FROM sales_verified_recipients WHERE workspace_id=?',
              )
              .bind(workspace)
              .run();
          else
            await db
              .prepare(
                'INSERT INTO notification_preferences(workspace_id,email_hash,revision,preferences,updated_at) VALUES(?,?,?,?,?)',
              )
              .bind(
                workspace,
                recipientEmailHash(e, 'seller@example.com'),
                crypto.randomUUID(),
                JSON.stringify({
                  ...notificationDefaults,
                  inquiryEmails: false,
                }),
                Date.now(),
              )
              .run();
          changed = true;
        }
        const response = await original(request);
        if (!path.endsWith('/lease')) return response;
        const body = (await response.json()) as {
          items: { kind: string; mail: { recipient: string | null } }[];
        };
        body.items[0].kind = kind;
        if (kind === 'seller-alert') body.items[0].mail.recipient = null;
        return Response.json(body);
      },
    } as Fetcher;
    await drainSalesWorkspace(e, workspace);
    expect(changed).toBe(true);
    expect(sends).toBe(expected === 'accepted' ? 1 : 0);
    const receipt = expected === 'accepted' ? 'mock-provider-receipt' : null;
    expect(acks).toEqual([
      expected === 'accepted'
        ? { id: outbox, lease, state: expected, receipt, retryAfter: 60_000 }
        : {
            id: outbox,
            lease,
            outcome: {
              state: 'suppressed',
              receipt: null,
              admissionDecision: SALES_SUPPRESSED_BEFORE_SEND,
            },
          },
    ]);
    expect(
      await db
        .prepare(
          'SELECT state,provider_receipt FROM sales_delivery_receipts WHERE outbox_id=?',
        )
        .bind(outbox)
        .first(),
    ).toEqual({ state: expected, provider_receipt: receipt });
  },
);
it.each([
  ['accepted', 'mock-provider-receipt', 'reconcile-accepted'],
  ['retryable', 'E_RATE_LIMIT_EXCEEDED', 'reconcile-retryable'],
  ['suppressed', 'E_RECIPIENT_SUPPRESSED', 'reconcile-terminal'],
  ['failed', 'E_VALIDATION_ERROR', 'reconcile-terminal'],
  ['suppressed', null, 'reconcile-terminal'],
  ['suppressed', null, 'ack'],
  ['retryable', null, 'quota'],
] as const)(
  'handles Sales %s with receipt %s through %s',
  async (state, providerReceipt, recoveryPath) => {
    const e = await verified();
    await tenantDb.batch(
      ['sales_events', 'sales_leads', 'sales_reviews', 'sale_drafts'].map(
        (table) => tenantDb.prepare(`DELETE FROM ${table}`),
      ),
    );
    const gatewaySuppression =
      state === 'suppressed' && providerReceipt === null;
    const beforeClaim = recoveryPath === 'ack';
    const quotaDeferral = recoveryPath === 'quota';
    if (state !== 'accepted' && providerReceipt !== null)
      e.SALES_EMAIL = {
        send: async () => {
          sends++;
          throw Object.assign(Error('Fixture provider rejection'), {
            code: providerReceipt,
          });
        },
      } as SendEmail;
    const base = e.CANONICAL_ORIGIN + '/w/' + workspace;
    if (quotaDeferral) {
      e.SALES_MAIL_DAILY_LIMIT = '1';
      await db
        .prepare(
          'INSERT INTO sales_email_budgets(bucket,count,expires_at) VALUES(?,1,?)',
        )
        .bind(
          'global:day:' + new Date().toISOString().slice(0, 10),
          Date.now() + 86400_000,
        )
        .run();
    }
    const tenantEnv = {
      DB: tenantDb,
      DOMBOT_SECRET: Buffer.alloc(32, 9).toString('base64'),
      DOMBOT_WORKSPACE_ID: workspace,
      DOMBOT_GATEWAY_SECRET: secret,
      DOMBOT_SALES_ORIGIN: base,
      SALES_MAIL_ENABLED: 'true',
    } as Env;
    const tenant = new Hono<{ Bindings: Env }>().route(
      '/sales-internal',
      createSalesInternalRoutes(),
    );
    const sales = await SalesStore.from(tenantEnv);
    const inbox = new SalesInquiryStore(sales, base);
    const draft = emptySale('fixture.example', 'none');
    draft.priceSource = null;
    const revision = await sales.save(draft, null);
    const observe = () => ({
      price: null,
      ownershipFingerprint: 'fixture-owner',
      controlExpiresAt: Date.now() + 3600_000,
      available: true,
      reason: null,
    });
    const review = await sales.prepare([{ id: draft.id, revision }], observe);
    await sales.publish(review.id, observe);
    const page = (await readPublicSale(tenantDb, draft.domain))!;
    await inbox.intake(
      {
        idempotencyKey: crypto.randomUUID(),
        observedRevision: page.revision,
        name: 'Buyer',
        email: 'buyer@example.com',
        offer: null,
        message: 'Local fixture',
        website: '',
        turnstileToken: 'fixture-token',
      },
      page,
    );
    if (gatewaySuppression) {
      const [verification] = await inbox.lease();
      expect(await inbox.claim(verification.id, verification.lease)).toBe(true);
      await inbox.ack(
        verification.id,
        verification.lease,
        'accepted',
        'fixture-verification-receipt',
      );
      await inbox.confirm(verification.mail.url.split('/').at(-1)!);
      e.NOTIFICATION_POLICY_ENABLED = 'true';
    }
    const mailId = await tenantDb
      .prepare('SELECT id FROM sales_outbox WHERE kind=?')
      .bind(gatewaySuppression ? 'seller-alert' : 'verification')
      .first('id');
    expect(mailId).toBeTypeOf('string');
    const optOut = () =>
      db
        .prepare(
          'INSERT INTO notification_preferences(workspace_id,email_hash,revision,preferences,updated_at) VALUES(?,?,?,?,?)',
        )
        .bind(
          workspace,
          recipientEmailHash(e, 'seller@example.com'),
          crypto.randomUUID(),
          JSON.stringify({ ...notificationDefaults, inquiryEmails: false }),
          Date.now(),
        )
        .run();
    if (beforeClaim) await optOut();
    let recoveryReady = false;
    let lostAck = false;
    const requests: string[] = [];
    e.WORKSPACE_0 = {
      fetch: async (request: Request) => {
        const path = new URL(request.url).pathname.split('/').at(-1)!;
        requests.push(path);
        if (gatewaySuppression && path === 'claim') await optOut();
        if (path === 'ack' && !lostAck && !quotaDeferral) {
          lostAck = true;
          return new Response(null, { status: 503 });
        }
        if (!beforeClaim && path === recoveryPath && !recoveryReady)
          return new Response(null, { status: 404 });
        return tenant.fetch(request, tenantEnv);
      },
    } as Fetcher;
    if (gatewaySuppression && !beforeClaim)
      await expect(drainSalesWorkspace(e, workspace)).rejects.toThrow(
        'Sales receipt reconciliation unavailable.',
      );
    else await drainSalesWorkspace(e, workspace);
    const control = () =>
      db
        .prepare(
          'SELECT state,provider_receipt,admission_decision,ack_state,ack_due_at FROM sales_delivery_receipts WHERE outbox_id=?',
        )
        .bind(mailId)
        .first();
    const delivery = () =>
      tenantDb
        .prepare('SELECT state,provider_receipt FROM sales_outbox WHERE id=?')
        .bind(mailId)
        .first();
    if (quotaDeferral) {
      const ready = () =>
        tenantDb
          .prepare('UPDATE sales_outbox SET due_at=0 WHERE id=?')
          .bind(mailId)
          .run();
      const read = () =>
        tenantDb
          .prepare(
            'SELECT state,attempts,claimed_at FROM sales_outbox WHERE id=?',
          )
          .bind(mailId)
          .first();
      for (let i = 0; i < 6; i++) {
        expect(await read()).toEqual({
          state: 'retryable',
          attempts: 0,
          claimed_at: null,
        });
        if (i < 5) {
          await ready();
          await drainSalesWorkspace(e, workspace);
        }
      }
      expect(sends).toBe(0);
      expect(requests).toEqual(
        Array.from({ length: 6 }, () => ['due', 'lease', 'ack']).flat(),
      );
      expect(await control()).toBeNull();
      await db.prepare('DELETE FROM sales_email_budgets').run();
      await ready();
      await drainSalesWorkspace(e, workspace);
      expect(await read()).toMatchObject({ state: 'accepted', attempts: 1 });
      expect(sends).toBe(1);
      return;
    }
    if (beforeClaim) {
      expect(await control()).toBeNull();
      expect(await delivery()).toEqual({
        state: 'leased',
        provider_receipt: null,
      });
      await tenantDb
        .prepare('UPDATE sales_outbox SET lease_expires_at=0 WHERE id=?')
        .bind(mailId)
        .run();
      await drainSalesWorkspace(e, workspace);
      expect(await delivery()).toEqual({
        state: 'suppressed',
        provider_receipt: null,
      });
      expect(
        await tenantDb
          .prepare('SELECT claimed_at,attempts FROM sales_outbox WHERE id=?')
          .bind(mailId)
          .first(),
      ).toEqual({ claimed_at: null, attempts: 0 });
      expect(await control()).toBeNull();
      expect(sends).toBe(0);
      expect(requests).toEqual(['due', 'lease', 'ack', 'due', 'lease', 'ack']);
      return;
    }
    expect(await control()).toMatchObject({
      state,
      provider_receipt: providerReceipt,
      admission_decision: gatewaySuppression
        ? SALES_SUPPRESSED_BEFORE_SEND
        : null,
      ack_state: 'pending',
    });
    await tenantDb
      .prepare('UPDATE sales_outbox SET lease_expires_at=0 WHERE id=?')
      .bind(mailId)
      .run();
    expect(await inbox.lease()).toEqual([]);
    expect(await delivery()).toEqual({
      state: 'unknown',
      provider_receipt: null,
    });

    e.SALES_MAIL_ENABLED = 'false';
    tenantEnv.SALES_MAIL_ENABLED = 'false';
    const legacyAttempt = crypto.randomUUID();
    if (gatewaySuppression)
      await db
        .prepare(
          "INSERT INTO sales_delivery_receipts(attempt_key,workspace_id,outbox_id,state,created_at,updated_at) VALUES(?,?,?,'suppressed',1,1)",
        )
        .bind(legacyAttempt, workspace, crypto.randomUUID())
        .run();
    await db
      .prepare(
        'UPDATE sales_delivery_receipts SET ack_due_at=0 WHERE outbox_id=?',
      )
      .bind(mailId)
      .run();
    await expect(drainSales(e)).rejects.toThrow(
      'Some inquiry dispatchers need attention.',
    );
    expect(await control()).toMatchObject({ ack_state: 'pending' });
    expect(
      await db
        .prepare(
          'SELECT ack_due_at FROM sales_delivery_receipts WHERE outbox_id=?',
        )
        .bind(mailId)
        .first('ack_due_at'),
    ).toBeGreaterThan(Date.now());
    recoveryReady = true;
    await db
      .prepare(
        'UPDATE sales_delivery_receipts SET ack_due_at=0 WHERE outbox_id=?',
      )
      .bind(mailId)
      .run();
    await drainSales(e);
    await drainSales(e);

    expect(await delivery()).toEqual({
      state,
      provider_receipt: providerReceipt,
    });
    expect(await control()).toEqual({
      state,
      provider_receipt: providerReceipt,
      admission_decision: gatewaySuppression
        ? SALES_SUPPRESSED_BEFORE_SEND
        : null,
      ack_state: 'acknowledged',
      ack_due_at: null,
    });
    expect(sends).toBe(gatewaySuppression ? 0 : 1);
    if (gatewaySuppression)
      expect(
        await db
          .prepare(
            'SELECT ack_state FROM sales_delivery_receipts WHERE attempt_key=?',
          )
          .bind(legacyAttempt)
          .first(),
      ).toEqual({ ack_state: null });
    expect(requests).toEqual([
      'due',
      'lease',
      'claim',
      gatewaySuppression ? recoveryPath : 'ack',
      recoveryPath,
      recoveryPath,
    ]);
    expect(await inbox.lease()).toEqual([]);
  },
);

describe('relay gateway admission', () => {
  const rawToken = 'ab'.repeat(24),
    address = `reply+11111111.${rawToken}@replies.example`;
  async function setup(participant = 'seller@example.com') {
    const e = await verified();
    e.SALES_RELAY_ENABLED = 'true';
    e.SALES_RELAY_ADDRESS = 'reply@replies.example';
    e.SALES_RELAY_WORKSPACES = JSON.stringify([workspace]);
    const saved: Record<string, unknown>[] = [],
      paths: string[] = [];
    e.WORKSPACE_0 = {
      fetch: async (r: Request) => {
        expect(
          (await verifyGatewayRequest(secret, workspace, r))?.sales?.purpose,
        ).toBe('sales-notifications');
        const p = new URL(r.url).pathname;
        paths.push(p);
        if (p.endsWith('/due')) return Response.json({ dueAt: null });
        const body = (await r.json()) as Record<string, unknown>;
        if (p.endsWith('/relay-check'))
          return Response.json(
            {
              ok: body.token === rawToken && body.from === participant,
            },
            {
              status:
                body.token === rawToken && body.from === participant
                  ? 200
                  : 403,
            },
          );
        if (p.endsWith('/relay-message')) saved.push(body);
        return Response.json({ ok: true });
      },
    } as unknown as Fetcher;
    return { e, saved, paths };
  }
  async function deliver(
    e: HostedEnv,
    options: {
      to?: string;
      from?: string;
      headerFrom?: string;
      extra?: string;
    } = {},
  ) {
    const body = `From: ${options.headerFrom ?? 'seller@example.com'}\r\nTo: attacker@example.net\r\nReply-To: attacker@example.net\r\nCc: attacker@example.net\r\nBcc: attacker@example.net\r\nMessage-ID: <reply-gateway@fixture.example>\r\nAuthentication-Results: mx.cloudflare.net; dmarc=pass\r\n${options.extra ?? ''}Content-Type: text/plain; charset=utf-8\r\n\r\nNative email reply. ${address}`;
    let rejected = '';
    const waits: Promise<unknown>[] = [];
    const message = {
      from: options.from ?? 'seller@example.com',
      to: options.to ?? address,
      raw: new Response(body).body!,
      rawSize: new TextEncoder().encode(body).length,
      headers: new Headers(),
      setReject: (reason: string) => {
        rejected = reason;
      },
      forward() {
        throw Error('Raw forwarding is forbidden');
      },
      reply() {
        throw Error('Direct SMTP reply is forbidden');
      },
    } as ForwardableEmailMessage;
    await receiveSalesReply(message, e, {
      waitUntil: (p) => waits.push(p),
    } as unknown as ExecutionContext);
    await Promise.all(waits);
    return rejected;
  }
  it('uses the exact SMTP alias and current participant, ignoring routing/authentication headers', async () => {
    const f = await setup();
    expect(await deliver(f.e)).toBe('');
    expect(f.saved).toHaveLength(1);
    expect(f.saved[0]).toMatchObject({
      from: 'seller@example.com',
      ownerEmail: 'seller@example.com',
      token: rawToken,
    });
    expect(f.saved[0].body).toBe('Native email reply. [private reply address]');
    expect(Object.keys(f.saved[0]).sort()).toEqual([
      'body',
      'from',
      'messageId',
      'ownerEmail',
      'token',
    ]);
  });
  it('accepts a Gmail plus-address participant when SMTP uses the same Gmail base mailbox', async () => {
    const f = await setup('buyer+inquiry@gmail.com');
    expect(
      await deliver(f.e, {
        from: 'buyer@gmail.com',
        headerFrom: 'buyer+inquiry@gmail.com',
      }),
    ).toBe('');
    expect(f.saved).toHaveLength(1);
    expect(f.saved[0].from).toBe('buyer+inquiry@gmail.com');
  });
  it.each([
    { from: 'other@gmail.com', headerFrom: 'buyer+inquiry@gmail.com' },
    { from: 'buyer@gmail.com', headerFrom: 'buyer+different@gmail.com' },
    {
      from: 'buyer@company.example',
      headerFrom: 'buyer+inquiry@company.example',
    },
    { from: 'buy.er@gmail.com', headerFrom: 'buyer+inquiry@gmail.com' },
    { from: 'buyer@googlemail.com', headerFrom: 'buyer+inquiry@gmail.com' },
  ])(
    'keeps the exact participant grant and unrelated mailbox boundaries: %j',
    async (options) => {
      const f = await setup('buyer+inquiry@gmail.com');
      expect(await deliver(f.e, options)).not.toBe('');
      expect(f.saved).toHaveLength(0);
    },
  );
  it.each([403, 429, 503])(
    'preserves an authoritative %s grant rejection for Gmail aliases',
    async (status) => {
      const f = await setup('buyer+inquiry@gmail.com');
      let checks = 0;
      f.e.WORKSPACE_0 = {
        fetch: async () => {
          checks++;
          return Response.json({ ok: false }, { status });
        },
      } as unknown as Fetcher;
      const attempt = deliver(f.e, {
        from: 'buyer@gmail.com',
        headerFrom: 'buyer+inquiry@gmail.com',
      });
      if (status >= 500)
        await expect(attempt).rejects.toThrow('temporarily unavailable');
      else expect(await attempt).not.toBe('');
      expect(checks).toBe(status === 403 ? 2 : 1);
      expect(f.saved).toHaveLength(0);
    },
  );
  it.each([
    { to: address.replace('11111111', '22222222') },
    { to: address.replace('replies.example', 'foreign.example') },
    { from: 'attacker@example.net' },
    { headerFrom: 'attacker@example.net' },
    { extra: 'Auto-Submitted: auto-replied\r\n' },
  ])(
    'does not log invalid/mismatched/automatic messages: %j',
    async (options) => {
      const f = await setup();
      expect(await deliver(f.e, options)).not.toBe('');
      expect(f.saved).toHaveLength(0);
    },
  );
  it.each(['disabled', 'closure', 'unverified'])(
    'denies %s accounts before any tenant message write',
    async (state) => {
      const f = await setup();
      if (state === 'disabled')
        await db
          .prepare('UPDATE workspaces SET enabled=0 WHERE id=?')
          .bind(workspace)
          .run();
      if (state === 'closure')
        await db
          .prepare(
            'INSERT INTO closure_requests(workspace_id,user_id,requested_at,purge_after) VALUES(?,?,?,?)',
          )
          .bind(workspace, user, Date.now(), Date.now() + 86400000)
          .run();
      if (state === 'unverified')
        await db.prepare('DELETE FROM sales_verified_recipients').run();
      expect(await deliver(f.e)).not.toBe('');
      expect(f.paths).toHaveLength(0);
      expect(f.saved).toHaveLength(0);
    },
  );
});
describe('separate sales delivery', () => {
  it.each([
    ['seller-alert', false],
    ['buyer-reply', false],
    ['seller-alert', true],
    ['buyer-reply', true],
  ] as const)(
    'sends full %s context with relay=%s without exposing the owner email to the buyer',
    async (kind, relay) => {
      const e = await verified();
      if (relay) {
        e.SALES_RELAY_ENABLED = 'true';
        e.SALES_RELAY_ADDRESS = 'reply@replies.example';
        e.SALES_RELAY_WORKSPACES = JSON.stringify([workspace]);
      }
      let sent: EmailMessageBuilder | undefined;
      let claimBody:
        | {
            emailRelay?: {
              tokenHash: string;
              purpose: string;
              participant: string;
            };
          }
        | undefined;
      const oldFetch = e.WORKSPACE_0.fetch;
      e.WORKSPACE_0 = {
        fetch: async (r: Request) => {
          if (new URL(r.url).pathname.endsWith('/claim'))
            claimBody = await r.clone().json();
          const response = await oldFetch(r);
          if (!new URL(r.url).pathname.endsWith('/lease')) return response;
          const value = (await response.json()) as {
            items: { kind: string; mail: Record<string, unknown> }[];
          };
          value.items[0].kind = kind;
          value.items[0].mail.context = {
            name: 'Sample Buyer',
            email: 'buyer@example.com',
            message: 'Please send the details.',
            offer: { amount: '2500', currency: 'USD' },
            receivedAt: Date.now(),
            latest: null,
            snapshot: {
              version: 1,
              id: lead,
              domain: 'sample.example',
              displayName: 'sample.example',
              mode: 'inquiry',
              description: 'Sample data',
              categories: [],
              publicPrice: null,
              publicMinimumOffer: null,
              destination: null,
              allowQuestions: true,
              sellerDisplayName: '',
              revision: outbox,
              publishedAt: Date.now(),
            },
          };
          return Response.json(value);
        },
      } as unknown as Fetcher;
      e.SALES_EMAIL = {
        send: async (v: EmailMessageBuilder) => {
          sent = v;
          return { messageId: 'full-context-fixture' };
        },
      } as SendEmail;
      await drainSalesWorkspace(e, workspace);
      expect(sent?.to).toBe(
        kind === 'seller-alert' ? 'seller@example.com' : 'buyer@example.com',
      );
      if (relay) {
        const target = sent!.replyTo as { email: string; name: string };
        const raw = target.email.match(
          /^reply\+11111111\.([a-f0-9]{48})@replies\.example$/,
        )?.[1];
        expect(raw).toBeTruthy();
        expect(claimBody?.emailRelay).toMatchObject({
          tokenHash: createHash('sha256').update(raw!).digest('base64url'),
          purpose: kind === 'seller-alert' ? 'email-owner' : 'email-buyer',
          participant:
            kind === 'seller-alert'
              ? 'seller@example.com'
              : 'buyer@example.com',
        });
        expect(sent?.text).toContain('Reply to this email to continue.');
        expect(sent?.text).not.toContain(raw!);
      } else
        expect(sent?.replyTo).toBe(
          kind === 'seller-alert' ? 'buyer@example.com' : undefined,
        );
      expect(sent?.text).toContain('Please send the details.');
      expect(sent?.html).toContain('buyer@example.com');
      expect(sent?.subject).toContain('sample.example');
    },
  );
  it('requires a verified account recipient and never enrolls an arbitrary alternate address', async () => {
    await drainSalesWorkspace(env(), workspace);
    expect(sends).toBe(0);
    expect(acks).toHaveLength(0);
  });
  it('records accepted separately from delivered and never consumes auth quota', async () => {
    const e = await verified();
    await db
      .prepare(
        "INSERT INTO email_budgets(bucket,count,expires_at) VALUES('auth-fixture',30,?)",
      )
      .bind(Date.now() + 86400000)
      .run();
    await drainSalesWorkspace(e, workspace);
    expect(sends).toBe(1);
    expect(acks[0]).toMatchObject({
      state: 'accepted',
      receipt: 'mock-provider-receipt',
      lease,
    });
    expect(
      (await db
        .prepare("SELECT count FROM email_budgets WHERE bucket='auth-fixture'")
        .first<{ count: number }>())!.count,
    ).toBe(30);
  });
  it('does not send cached mail when the tenant revokes the final claim', async () => {
    const e = await verified();
    claimAllowed = false;
    await drainSalesWorkspace(e, workspace);
    expect(sends).toBe(0);
    expect(acks).toHaveLength(0);
  });
  it('quota exhaustion queues a bounded retry without touching auth delivery', async () => {
    const e = await verified();
    e.SALES_MAIL_DAILY_LIMIT = '1';
    await db
      .prepare(
        'INSERT INTO sales_email_budgets(bucket,count,expires_at) VALUES(?,1,?)',
      )
      .bind(
        `global:day:${new Date().toISOString().slice(0, 10)}`,
        Date.now() + 86400000,
      )
      .run();
    await drainSalesWorkspace(e, workspace);
    expect(sends).toBe(0);
    expect(acks[0].state).toBe('retryable');
  });
  it('ambiguous provider errors are preserved as unknown and the same attempt is not replayed', async () => {
    const e = await verified();
    fail = true;
    await drainSalesWorkspace(e, workspace);
    expect(acks[0].state).toBe('unknown');
    await drainSalesWorkspace(e, workspace);
    expect(sends).toBe(1);
    expect(
      (await db
        .prepare('SELECT state FROM sales_delivery_receipts')
        .first<{ state: string }>())!.state,
    ).toBe('unknown');
  });
});

it('aligns dispatch checkpoints with the next cron boundary instead of skipping it', async () => {
  const e = await verified(),
    original = e.WORKSPACE_0.fetch;
  let leases = 0;
  e.WORKSPACE_0 = {
    fetch: async (r: Request) => {
      if (new URL(r.url).pathname.endsWith('/lease')) leases++;
      return original(r);
    },
  } as Fetcher;
  const boundary = Math.floor(Date.now() / 120000) * 120000;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(boundary + 30000);
  try {
    await drainSales(e);
    expect(
      (await db
        .prepare(
          'SELECT next_check_at FROM sales_dispatch_checkpoints WHERE workspace_id=?',
        )
        .bind(workspace)
        .first<{ next_check_at: number }>())!.next_check_at,
    ).toBe(boundary + 120000);
    clock.mockReturnValue(boundary + 140000);
    await drainSales(e);
    expect(leases).toBe(2);
  } finally {
    clock.mockRestore();
  }
});
it('keeps healthy account delivery moving when another dispatcher fails', async () => {
  const e = await verified(),
    broken = '66666666-6666-4666-8666-666666666666';
  await db
    .prepare('INSERT INTO workspaces(id,label,enabled) VALUES(?,?,1)')
    .bind(broken, 'Broken fixture')
    .run();
  await db
    .prepare(
      'INSERT INTO users(id,email,workspace_id,password_hash,created_at) VALUES(?,?,?,?,?)',
    )
    .bind(
      crypto.randomUUID(),
      'broken@example.com',
      broken,
      'fixture-only',
      Date.now(),
    )
    .run();
  await db
    .prepare(
      'INSERT INTO sales_verified_recipients(workspace_id,email_hash,verified_at) VALUES(?,?,?)',
    )
    .bind(broken, recipientEmailHash(e, 'broken@example.com'), Date.now())
    .run();
  e.WORKSPACES = JSON.stringify([
    { id: broken, binding: 'WORKSPACE_1', label: 'Broken' },
    { id: workspace, binding: 'WORKSPACE_0', label: 'Healthy' },
  ]);
  e.GATEWAY_KEYS = JSON.stringify({ [workspace]: secret, [broken]: secret });
  e.WORKSPACE_1 = {
    fetch: async () => {
      throw Error('Synthetic service outage');
    },
  } as Fetcher;
  await expect(drainSales(e)).rejects.toThrow('dispatchers need attention');
  expect(sends).toBe(1);
  expect(
    await db
      .prepare('SELECT 1 FROM sales_dispatch_checkpoints WHERE workspace_id=?')
      .bind(broken)
      .first(),
  ).toBeNull();
});
it('skips verified accounts until portfolio activation, including while an import is pending', async () => {
  const e = await verified();
  e.PLATFORM_ENABLED = 'true';
  e.ON_DEMAND_ENABLED = 'true';
  const mappings = e.WORKSPACES;
  e.WORKSPACES = '[]';
  await db
    .prepare(
      'INSERT INTO pending_workspaces(workspace_id,created_at) VALUES(?,?)',
    )
    .bind(workspace, Date.now())
    .run();
  await drainSales(e);
  await db
    .prepare(
      "UPDATE pending_workspaces SET requested_at=?,reason='import' WHERE workspace_id=?",
    )
    .bind(Date.now(), workspace)
    .run();
  await drainSales(e);
  expect(
    await db.prepare('SELECT 1 FROM sales_dispatch_checkpoints').first(),
  ).toBeNull();
  expect(sends).toBe(0);
  e.WORKSPACES = mappings;
  await db
    .prepare(
      'UPDATE pending_workspaces SET activated_at=? WHERE workspace_id=?',
    )
    .bind(Date.now(), workspace)
    .run();
  await drainSales(e);
  expect(sends).toBe(1);
});

it('leases failed platform dispatchers so the next due batch reaches healthy accounts', async () => {
  const now = Math.floor(Date.now() / 120_000) * 120_000 + 60_000;
  const clock = vi.spyOn(Date, 'now').mockReturnValue(now);
  try {
    const e = await verified();
    e.PLATFORM_ENABLED = 'true';
    for (let n = 0; n < 50; n++) {
      const id = `00000000-0000-4000-8000-${String(n).padStart(12, '0')}`;
      await db.batch([
        db
          .prepare('INSERT INTO workspaces(id,label,enabled) VALUES(?,?,1)')
          .bind(id, 'Synthetic unavailable account'),
        db
          .prepare(
            'INSERT INTO users(id,email,workspace_id,password_hash,created_at) VALUES(?,?,?,?,1)',
          )
          .bind(
            crypto.randomUUID(),
            `unavailable-${n}@example.test`,
            id,
            'fixture-only',
          ),
        db
          .prepare(
            'INSERT INTO sales_verified_recipients(workspace_id,email_hash,verified_at) VALUES(?,?,1)',
          )
          .bind(id, recipientEmailHash(e, `unavailable-${n}@example.test`)),
      ]);
    }
    await expect(drainSales(e)).rejects.toThrow('dispatchers need attention');
    expect(sends).toBe(0);
    await drainSales(e);
    expect(sends).toBe(1);
    clock.mockReturnValue(now + 120_000);
    await expect(drainSales(e)).rejects.toThrow('dispatchers need attention');
    expect(sends).toBe(1);
  } finally {
    clock.mockRestore();
  }
}, 30_000);
it.each([
  ['E_RATE_LIMIT_EXCEEDED', 'retryable'],
  ['E_DAILY_LIMIT_EXCEEDED', 'retryable'],
  ['E_RECIPIENT_SUPPRESSED', 'suppressed'],
  ['E_RECIPIENT_NOT_ALLOWED', 'failed'],
  ['E_INTERNAL_SERVER_ERROR', 'unknown'],
])(
  'classifies documented provider rejection %s without replaying ambiguous outcomes',
  async (code, state) => {
    const e = await verified();
    e.SALES_EMAIL = {
      send: async () => {
        throw Object.assign(new Error('Provider text must not be retained'), {
          code,
        });
      },
    } as SendEmail;
    await drainSalesWorkspace(e, workspace);
    expect(acks.at(-1)?.state).toBe(state);
    expect(JSON.stringify(acks)).not.toContain('Provider text');
  },
);

it('turns off only owner alerts while verification and buyer replies continue', async () => {
  const e = await verified();
  e.NOTIFICATION_POLICY_ENABLED = 'true';
  await db
    .prepare(
      'INSERT INTO notification_preferences(workspace_id,email_hash,revision,preferences,updated_at) VALUES(?,?,?,?,?)',
    )
    .bind(
      workspace,
      recipientEmailHash(e, 'seller@example.com'),
      crypto.randomUUID(),
      JSON.stringify({
        renewalReminders: false,
        weeklyOverview: false,
        inquiryEmails: false,
        timeZone: 'UTC',
      }),
      Date.now(),
    )
    .run();
  const original = e.WORKSPACE_0!;
  e.WORKSPACE_0 = {
    fetch: async (r: Request) => {
      if (new URL(r.url).pathname.endsWith('/lease'))
        return Response.json({
          items: ['verification', 'buyer-reply', 'seller-alert'].map(
            (kind) => ({
              id: crypto.randomUUID(),
              kind,
              leadId: lead,
              lease,
              attempts: 1,
              mail: {
                recipient: kind === 'seller-alert' ? null : 'buyer@example.com',
                subject: 'Sample',
                url: `https://accounts.example/w/${workspace}/i/${'x'.repeat(43)}`,
                reference: lead,
              },
            }),
          ),
        });
      return original.fetch(r);
    },
  } as Fetcher;
  try {
    await drainSalesWorkspace(e, workspace);
    expect(sends).toBe(2);
    expect(acks.filter((a) => a.state === 'suppressed')).toHaveLength(1);
  } finally {
    await db
      .prepare('DELETE FROM notification_preferences WHERE workspace_id=?')
      .bind(workspace)
      .run();
  }
});
