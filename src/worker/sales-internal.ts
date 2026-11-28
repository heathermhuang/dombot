import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { z } from 'zod';
import {
  salesRateLimitCodeSchema,
  salesTerminalOutcomeSchema,
} from '../shared/sales-delivery-outcome';
import { verifyGatewayRequest } from '../shared/gateway-proof';
import { deliveryStateSchema } from '../shared/hosted-sales';
import { SalesStore } from './sales-store';
import { recordSalesControlLease } from './sales-control-leases';
import { SalesInquiryStore } from './sales-inquiry-store';
import {
  domainControlLeaseSchema,
  salesControlClockToleranceMs,
} from '../shared/sales-domain-control';
import {
  emailRelayGrantSchema,
  relayAdmissionSchema,
  relayMessageSchema,
} from '../shared/sales-relay';

/** Not on the gateway's anonymous or owner route allowlist. */
export function createSalesInternalRoutes() {
  const app = new Hono<{ Bindings: Env }>();
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    const proof = await verifyGatewayRequest(
      c.env.DOMBOT_GATEWAY_SECRET ?? '',
      c.env.DOMBOT_WORKSPACE_ID ?? '',
      c.req.raw,
    );
    if (
      proof?.sales?.purpose !==
      (c.req.path.endsWith('/host-binding') ||
      c.req.path.endsWith('/host-state') ||
      c.req.path.endsWith('/domain-control')
        ? 'sales-hostnames'
        : 'sales-notifications')
    )
      return c.json({ error: 'Internal admission required' }, 403);
    await next();
  });
  app.use('*', bodyLimit({ maxSize: 8192 }));
  app.get('/host-state', async (c) => {
    const id = z.string().uuid().parse(c.req.query('listing'));
    const row = await c.env.DB.prepare(
      "SELECT p.domain,p.revision FROM published_sales p JOIN sale_drafts d ON d.id=p.id WHERE p.id=? AND d.availability='available' AND d.control_expires_at>?",
    )
      .bind(id, Date.now())
      .first<{ domain: string; revision: string }>();
    return c.json({ published: row });
  });
  app.post('/domain-control', async (c) => {
    const v = domainControlLeaseSchema.parse(await c.req.json());
    if (v.valid && c.env.SALES_DNS_CONTROL_ENABLED !== 'true')
      return c.json({ ok: false }, 403);
    const now = Date.now();
    if (
      v.observedAt > now + salesControlClockToleranceMs ||
      (v.valid && v.expiresAt <= now)
    )
      return c.json({ ok: false }, 409);
    const outcome = await recordSalesControlLease(
      await SalesStore.from(c.env),
      v,
      now,
    );
    return c.json(
      { ok: outcome === 'accepted' },
      outcome === 'domain-mismatch' ? 409 : 200,
    );
  });
  app.post('/host-binding', async (c) => {
    const v = z
      .object({
        hostname: z.string().max(253),
        listing: z.string().uuid(),
        epoch: z.number().int().positive(),
        enabled: z.boolean(),
      })
      .strict()
      .parse(await c.req.json());
    const r = await c.env.DB.prepare(
      'INSERT INTO sales_host_bindings(hostname,listing_id,epoch,enabled) VALUES(?,?,?,?) ON CONFLICT(hostname) DO UPDATE SET listing_id=excluded.listing_id,epoch=excluded.epoch,enabled=excluded.enabled WHERE sales_host_bindings.epoch<=excluded.epoch RETURNING hostname',
    )
      .bind(v.hostname, v.listing, v.epoch, v.enabled ? 1 : 0)
      .first();
    return c.json({ ok: !!r }, r ? 200 : 409);
  });
  app.onError((error, c) =>
    c.json(
      { error: 'Sales notification state unavailable' },
      'status' in error && [403, 404, 409, 429].includes(Number(error.status))
        ? (Number(error.status) as 403 | 404 | 409 | 429)
        : 503,
    ),
  );
  app.get('/due', async (c) => {
    const r = await c.env.DB.prepare(
      "SELECT min(CASE WHEN state='leased' THEN lease_expires_at ELSE due_at END) AS due_at FROM sales_outbox WHERE state IN ('queued','retryable','leased')",
    ).first<{ due_at: number | null }>();
    return c.json({ dueAt: r?.due_at ?? null });
  });
  const inbox = async (env: Env) =>
    new SalesInquiryStore(
      await SalesStore.from(env),
      env.DOMBOT_SALES_ORIGIN ?? 'https://unconfigured.invalid',
    );
  app.post('/lease', async (c) => {
    if (c.env.SALES_MAIL_ENABLED !== 'true') return c.json({ items: [] });
    return c.json({ items: await (await inbox(c.env)).lease() });
  });
  app.post('/claim', async (c) => {
    if (c.env.SALES_MAIL_ENABLED !== 'true') return c.json({ ok: false });
    const v = z
      .object({
        id: z.string().uuid(),
        lease: z.string().uuid(),
        emailRelay: emailRelayGrantSchema.optional(),
      })
      .strict()
      .parse(await c.req.json());
    return c.json({
      ok: await (await inbox(c.env)).claim(v.id, v.lease, v.emailRelay),
    });
  });
  app.post('/relay-check', async (c) => {
    if (c.env.SALES_MAIL_ENABLED !== 'true') return c.json({ ok: false }, 403);
    await (
      await inbox(c.env)
    ).checkRelay(relayAdmissionSchema.parse(await c.req.json()));
    return c.json({ ok: true });
  });
  app.post('/relay-message', async (c) => {
    if (c.env.SALES_MAIL_ENABLED !== 'true') return c.json({ ok: false }, 403);
    await (
      await inbox(c.env)
    ).relayMessage(relayMessageSchema.parse(await c.req.json()));
    return c.json({ ok: true });
  });
  app.post('/ack', async (c) => {
    const v = z
      .object({
        id: z.string().uuid(),
        lease: z.string().uuid(),
        state: deliveryStateSchema,
        receipt: z.string().max(200).nullable(),
        retryAfter: z.number().int().min(60_000).max(86400_000).optional(),
      })
      .strict()
      .parse(await c.req.json());
    await (
      await inbox(c.env)
    ).ack(v.id, v.lease, v.state, v.receipt, v.retryAfter);
    return c.json({ ok: true });
  });
  app.post('/cleanup', async (c) => {
    await (await inbox(c.env)).cleanup();
    return c.json({ ok: true });
  });
  app.post('/reconcile-accepted', async (c) => {
    const v = z
      .object({
        id: z.string().uuid(),
        lease: z.string().uuid(),
        receipt: z.string().min(1).max(200),
      })
      .strict()
      .parse(await c.req.json());
    return c.json({
      ok: await (
        await inbox(c.env)
      ).reconcileDelivery(v.id, v.lease, {
        state: 'accepted',
        receipt: v.receipt,
      }),
    });
  });
  app.post('/reconcile-retryable', async (c) => {
    const v = z
      .object({
        id: z.string().uuid(),
        lease: z.string().uuid(),
        receipt: salesRateLimitCodeSchema,
      })
      .strict()
      .parse(await c.req.json());
    return c.json({
      ok: await (
        await inbox(c.env)
      ).reconcileDelivery(v.id, v.lease, {
        state: 'retryable',
        receipt: v.receipt,
      }),
    });
  });
  app.post('/reconcile-terminal', async (c) => {
    const v = z
      .strictObject({
        id: z.string().uuid(),
        lease: z.string().uuid(),
        outcome: salesTerminalOutcomeSchema,
      })
      .parse(await c.req.json());
    return c.json({
      ok: await (
        await inbox(c.env)
      ).reconcileDelivery(v.id, v.lease, v.outcome),
    });
  });
  return app;
}
