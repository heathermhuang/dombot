import { z } from 'zod';
import { PROOF_HEADER, signGatewayRequest } from '../shared/gateway-proof';
import { dynadotDnsSetupScope } from '../shared/dynadot-dns-setup';
import { prepareChangeSetSchema } from '../shared/publication-change-set';
import { workspaceKey, workspaceFor, workspaceService } from './workspaces';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { createHmac } from 'node:crypto';
import { Accounts, type SessionUser } from './accounts';
import { readSessionCookie, sessionCookie } from './account-session';
import { opaqueToken, tokenHash } from './crypto';
import { EmailAuth } from './email-auth';
import { Passkeys } from './passkeys';
import { cappedRenewal, transactionPolicy } from '../shared/transaction-policy';

const denied = () =>
  Response.json(
    {
      error:
        'Approval expired, already used or does not match this request. Review the action again.',
    },
    { status: 403 },
  );
const transactionHeader = 'x-owner-transaction';
const validId = /^[a-f0-9]{64}$/;
const ttl = 300_000;

export function transactionRoutes() {
  const app = new Hono<{ Bindings: HostedEnv }>();
  app.post(
    '/account/transactions/:id/:action',
    bodyLimit({ maxSize: 32768 }),
    async (c) => {
      const id = c.req.param('id'),
        action = c.req.param('action'),
        db = c.env.CONTROL_DB;
      const session = readSessionCookie(c.req.raw);
      if (
        !session ||
        !validId.test(id) ||
        !['challenge', 'approve'].includes(action) ||
        c.req.header('origin') !== new URL(c.req.url).origin
      )
        return denied();
      const accounts = new Accounts(db, c.env.AUTH_PEPPER);
      const user = await accounts.session(session);
      if (!user) return denied();
      const hash = await tokenHash(session);
      if (
        !(await db
          .prepare(
            'SELECT 1 FROM owner_transactions WHERE id=? AND session_hash=? AND user_id=? AND workspace_id=? AND expires_at>? AND approved_at IS NULL',
          )
          .bind(id, hash, user.id, user.workspace_id, Date.now())
          .first())
      )
        return denied();
      const form = await c.req.json().catch(() => null);
      const keys = new Passkeys(c.env),
        passkey = (await keys.list(user)).length > 0;
      if (!form || passkey !== (form.method === 'passkey')) return denied();
      if (
        !(await accounts.rateLimit('transaction:' + action + ':' + user.id, 20))
      )
        return c.json({ error: 'Too many attempts. Try later.' }, 429);
      // Reserved challenge destination. Generic login/reauth routes cannot issue
      // this value via safeNext and generic verification cannot approve a row.
      const next = 'transaction:' + id;
      if (action === 'challenge') {
        if (passkey)
          return c.json(await keys.options('reauth', user, session, next));
        if (
          form.method !== 'email' ||
          !(await accounts.rateLimit('transaction-email:' + user.id, 5))
        )
          return denied();
        return c.json({
          id: await new EmailAuth(c.env).issue(user.email, next, user, session),
        });
      }
      if (action !== 'approve') return denied();
      let token: string | null = null;
      if (form.method === 'password') {
        if (
          typeof form.password !== 'string' ||
          form.password.length > 256 ||
          !(await accounts.rateLimit('stepup:' + user.id, 6))
        )
          return denied();
        const verified = await accounts.login(user.email, form.password);
        if (!verified || verified.id !== user.id) return denied();
        // Password checks grant just this transaction, never extend the session.
        token = session;
      } else {
        if (typeof form.id !== 'string' || !validId.test(form.id))
          return denied();
        if (passkey) {
          if (
            !form.response ||
            typeof form.response.id !== 'string' ||
            !(await db
              .prepare(
                "SELECT 1 FROM webauthn_challenges WHERE id=? AND kind='reauth' AND next_path=? AND user_id=? AND session_hash=?",
              )
              .bind(form.id, next, user.id, hash)
              .first())
          )
            return denied();
          token = await keys.verify(form.id, form.response, user, session);
        } else if (form.method === 'email' && typeof form.code === 'string') {
          if (
            !(await db
              .prepare(
                "SELECT 1 FROM email_signins WHERE id=? AND intent='reauth' AND next_path=? AND user_id=? AND session_hash=?",
              )
              .bind(form.id, next, user.id, hash)
              .first())
          )
            return denied();
          const result = await new EmailAuth(c.env).consume(
            form.id,
            form.code,
            false,
            false,
            session,
          );
          if (result?.next === next) token = result.token;
        }
      }
      if (!token) return denied();
      const now = Date.now();
      const approved = await db
        .prepare(
          `UPDATE owner_transactions SET approved_at=?1,session_hash=?2
      WHERE id=?3 AND session_hash=?4 AND user_id=?5 AND workspace_id=?6 AND approved_at IS NULL AND expires_at>?1
      AND EXISTS(SELECT 1 FROM sessions WHERE token_hash=?2 AND user_id=?5 AND expires_at>?1)
      AND (?7=1 OR NOT EXISTS(SELECT 1 FROM passkeys WHERE user_id=?5)) RETURNING id`,
        )
        .bind(
          now,
          await tokenHash(token),
          id,
          hash,
          user.id,
          user.workspace_id,
          passkey ? 1 : 0,
        )
        .first();
      if (token !== session)
        c.header('Set-Cookie', sessionCookie(c.req.url, token));
      return approved ? c.json({ approved: true }) : denied();
    },
  );
  return app;
}

function summary(name: string, args: unknown[], body: unknown) {
  const renewal = cappedRenewal.safeParse(args);
  if (name === 'applyDomainOp' && renewal.success) {
    const [target, op] = renewal.data;
    return (
      'Renew ' +
      target.domainName +
      ' for one year at Porkbun. Account ' +
      target.accountId +
      '. Maximum charge USD ' +
      (op.maxPriceMinor / 100).toFixed(2) +
      '.'
    );
  }
  if (name === 'applyDomainOp' || name === 'startBulk') {
    const targets = name === 'applyDomainOp' ? [args[0]] : args[0];
    const op = args[1] as { kind: string };
    const titles: Record<string, string> = {
      lock: 'Unlock transfer protection',
      authCode: 'Reveal the transfer authorization code',
      approveTransfer: 'Approve the outgoing domain transfer',
      nameservers: 'Change nameservers',
      txtRecords: 'Add DNS TXT records',
      urlForwarding: 'Change URL forwarding',
      emailForwarding: 'Change email forwarding',
    };
    return [
      titles[op?.kind] ?? 'Change domain settings',
      ...(
        targets as {
          domainName: string;
          accountId: string;
          registrar: string;
        }[]
      ).map((t) => t.domainName + ' · ' + t.registrar + ' · ' + t.accountId),
      JSON.stringify(op, null, 2),
    ].join('\n');
  }
  if (name === 'importDomains' && Array.isArray(args[0])) {
    const names = args[0]
      .filter((row) => row?.spelling)
      .map((row) => String(row.spelling));
    return (
      'Save ' +
      args[0].length +
      ' import rows, including capitalization for ' +
      names.length +
      ' names. Existing marketplace listings may also show the new spelling.\n' +
      names.join('\n') +
      '\n\nFull import details\n' +
      JSON.stringify(args[0], null, 2)
    );
  }
  const details =
    name === 'setMarketSaleAuthCode'
      ? [
          args[0],
          args[1],
          args[2]
            ? 'Send supplied transfer code'
            : 'Retrieve and send registrar transfer code',
        ]
      : body;
  const label =
    name === 'setMarketSaleAuthCode'
      ? 'Share a transfer authorization code with a marketplace'
      : name.includes('dns') || name.includes('/lander/')
        ? 'Apply reviewed DNS changes'
        : name.includes('/sales/')
          ? 'Publish reviewed sales pages'
          : 'Change marketplace listings';
  return label + '\n' + name + '\n' + JSON.stringify(details, null, 2);
}

const reviewDetails = z
  .object({
    id: z.uuid(),
    request: prepareChangeSetSchema,
    afterHash: z.string().regex(/^[a-f0-9]{64}$/),
    salesReviewId: z.uuid().nullable(),
    expiresAt: z.number().int(),
  })
  .strict();

async function reviewedChangeSet(
  env: HostedEnv,
  user: SessionUser,
  id: string,
  key: string,
) {
  const workspace = user.workspace_id;
  const configured = await workspaceFor(env, workspace);
  if (!configured) return null;
  const request = new Request(
    new URL(
      '/publishing/change-sets/' + id + '/approval',
      env.CANONICAL_ORIGIN,
    ),
  );
  request.headers.set(
    PROOF_HEADER,
    await signGatewayRequest(
      await workspaceKey(env, workspace),
      workspace,
      user.id,
      request,
      { purpose: 'sales-owner', recipientVerified: false },
    ),
  );
  const result = await workspaceService(env, configured.binding).fetch(request);
  if (!result.ok) return null;
  const parsed = reviewDetails.safeParse(await result.json().catch(() => null));
  if (
    !parsed.success ||
    parsed.data.id !== id ||
    parsed.data.request.requestKey !== key ||
    parsed.data.expiresAt <= Date.now()
  )
    return null;
  return parsed.data;
}

export async function admitTransaction(
  env: HostedEnv,
  request: Request,
  user: SessionUser,
  path: string,
  name: string,
): Promise<Response | { wrapped?: string } | null> {
  if (request.method !== 'POST') return null;
  // Dynamic router segments are decoded by the tenant. Match any one segment
  // here and fail closed on noncanonical review IDs instead of skipping them.
  const commit = /^\/publishing\/change-sets\/([^/]+)\/commit$/.exec(path);
  const dnsSetup = path === '/sales/lander/dns-setup';
  const directPublish = path === '/publishing/publish';
  const sale =
    Boolean(commit) ||
    dnsSetup ||
    directPublish ||
    /^\/sales\/(?:listings\/[^/]+\/for-sale-dns|(?:shop\/)?publications|jobs\/[^/]+\/approve|lander\/jobs\/[^/]+\/(?:approve|restore))$/.test(
      path,
    );
  if (!sale && !name) return null;
  const dynamic = ['applyDomainOp', 'startBulk', 'importDomains'].includes(
    name,
  );
  if (!sale && !dynamic && transactionPolicy(name, []) === 'routine')
    return null;
  if (request.headers.get('origin') !== new URL(request.url).origin)
    return denied();
  const raw = await request.clone().text();
  let body;
  let reviewed: unknown = null;
  let description: string | undefined;
  if (dnsSetup) {
    const setup = dynadotDnsSetupScope(
      env.DYNDNS_SETUP_FIXTURE,
      user.workspace_id,
    );
    if (!setup) return new Response('Not found', { status: 404 });
    const fields = new URLSearchParams(raw);
    if (
      request.headers
        .get('content-type')
        ?.split(';')[0]
        .trim()
        .toLowerCase() !== 'application/x-www-form-urlencoded' ||
      fields.get('requestId') !== setup.requestId ||
      fields.get('unused') !== 'on' ||
      [...fields].length !== 2
    )
      return denied();
    reviewed = setup;
    description =
      'Move ' +
      setup.domain +
      ' from Park.io to Dynadot DNS. Account ' +
      setup.accountId +
      '. The domain has no email or custom DNS services to migrate.';
    body = {};
  } else {
    try {
      body = JSON.parse(raw);
    } catch {
      return denied();
    }
  }
  if (commit) {
    if (
      !z.uuid().safeParse(commit[1]).success ||
      !z.object({ requestKey: z.uuid() }).strict().safeParse(body).success
    )
      return denied();
    const details = await reviewedChangeSet(
      env,
      user,
      commit[1],
      body.requestKey,
    );
    if (!details) return denied();
    reviewed = details;
    const operation = details.request.operation;
    description =
      (operation.kind === 'withdraw'
        ? 'Withdraw from public pages'
        : 'Publish the reviewed portfolio changes') +
      '\n' +
      operation.domains.join(', ') +
      (operation.kind === 'publish'
        ? '\nSales listings: ' +
          operation.sales.length +
          ' · Shop listings: ' +
          operation.shopListingIds.length +
          ' · Collections: ' +
          operation.collectionIds.length
        : '') +
      '\nReview ' +
      details.id;
  }
  if (directPublish) {
    if (!z.object({ revision: z.uuid() }).strict().safeParse(body).success)
      return denied();
    description =
      'Publish the reviewed portfolio page. Draft revision ' + body.revision;
  }
  const args = Array.isArray(body?.args) ? body.args : [];
  const policy = sale ? 'approve' : transactionPolicy(name, args);
  if (policy === 'routine') return null;
  if (policy === 'deny')
    return Response.json(
      {
        error:
          name === 'pushMarketPrices' || name === 'startMarketBulk'
            ? 'Review explicit listing prices before publication. Automatic price pushes are disabled.'
            : name === 'setMarketSaleAuthCode'
              ? 'Choose registrar retrieval or supply a nonempty transfer code.'
              : 'This operation cannot be approved safely here. Renew one .com at Porkbun for one year with a USD maximum, or use the registrar directly. Retrieve transfer codes individually.',
      },
      { status: 403 },
    );
  const wrapped = { wrapped: JSON.stringify({ method: name, args }) };
  if (policy === 'continue') return wrapped;
  const session = readSessionCookie(request);
  if (!session || raw.length > 128000) return denied();
  const hash = await tokenHash(session),
    db = env.CONTROL_DB,
    now = Date.now();
  const fingerprint = createHmac('sha256', env.AUTH_PEPPER)
    .update(JSON.stringify(['owner-transaction', request.url, raw, reviewed]))
    .digest('hex');
  const supplied = request.headers.get(transactionHeader);
  if (supplied !== null) {
    if (!validId.test(supplied)) return denied();
    // Claim once *before* dispatch. Unknown provider outcomes never refund a
    // confirmation. Receipt replay remains the tenant's responsibility.
    const row = await db
      .prepare(
        `DELETE FROM owner_transactions WHERE id=?1 AND user_id=?2 AND workspace_id=?3 AND session_hash=?4 AND fingerprint=?5
      AND expires_at>?6 AND approved_at IS NOT NULL AND approved_at<=?6
      AND EXISTS(SELECT 1 FROM sessions s JOIN users u ON u.id=s.user_id JOIN workspaces w ON w.id=u.workspace_id WHERE s.token_hash=?4 AND s.user_id=?2 AND w.id=?3 AND w.enabled=1 AND s.expires_at>?6 AND (s.auth_method='passkey' OR NOT EXISTS(SELECT 1 FROM passkeys WHERE user_id=?2))) RETURNING id`,
      )
      .bind(supplied, user.id, user.workspace_id, hash, fingerprint, now)
      .first();
    return row ? (sale ? {} : wrapped) : denied();
  }
  if (
    !(await new Accounts(db, env.AUTH_PEPPER).rateLimit(
      'owner-proposal:' + user.id,
      60,
    ))
  )
    return Response.json(
      { error: 'Too many approval requests.' },
      { status: 429 },
    );
  const id = opaqueToken();
  const credential = await db
    .prepare('SELECT password_hash FROM users WHERE id=?')
    .bind(user.id)
    .first<{ password_hash: string }>();
  const passkey = (await new Passkeys(env).list(user)).length > 0;
  await db.batch([
    db.prepare('DELETE FROM owner_transactions WHERE expires_at<=?').bind(now),
    db
      .prepare(
        'INSERT INTO owner_transactions(id,user_id,workspace_id,session_hash,fingerprint,expires_at) VALUES(?,?,?,?,?,?)',
      )
      .bind(id, user.id, user.workspace_id, hash, fingerprint, now + ttl),
  ]);
  return Response.json(
    {
      error: 'Review and approve this action.',
      transaction: {
        id,
        summary: description ?? summary(name || path, args, body),
        passkey,
        password:
          !passkey && credential?.password_hash.startsWith('scrypt-v1:'),
      },
    },
    { status: 428, headers: { 'Cache-Control': 'no-store' } },
  );
}
