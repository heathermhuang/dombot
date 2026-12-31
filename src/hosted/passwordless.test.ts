import { consumeOps } from './ops-telegram';
import {
  afterAll,
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  it,
  expect,
  vi,
} from 'vitest';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFileSync, readdirSync } from 'node:fs';
import {
  createHash,
  generateKeyPairSync,
  randomBytes,
  sign,
} from 'node:crypto';
import { isoCBOR } from '../../hosted/webauthn';
import { EmailAuth, TermsAcceptanceRequired } from './email-auth';
import { Passkeys } from './passkeys';
import { Accounts } from './accounts';
import { passwordHash, tokenHash } from './crypto';
import { legalVersion } from './legal';
import gateway from './gateway';
let mf: Miniflare, db: D1Database, env: HostedEnv;
const ids = [
  '11111111-1111-4111-8111-111111111111',
  '22222222-2222-4222-8222-222222222222',
];
const messages: EmailMessageBuilder[] = [];
const hash = (v: Buffer | string) => createHash('sha256').update(v).digest();
const b64 = (v: Buffer | Uint8Array) => Buffer.from(v).toString('base64url');
const password = 'a-strong-existing-password';
const cookie = (token: string) => `__Host-dd_session=${token}`;
const post = (
  path: string,
  body: Record<string, string>,
  session?: string,
  origin = 'https://domains.domains',
) =>
  gateway.fetch(
    new Request('https://domains.domains' + path, {
      method: 'POST',
      headers: {
        Origin: origin,
        'Content-Type': 'application/x-www-form-urlencoded',
        ...(session ? { Cookie: cookie(session) } : {}),
      },
      body: new URLSearchParams(body),
    }),
    env,
  );
function delivered() {
  const { text, html } = messages.at(-1)!;
  const url = new URL(text!.match(/https:\/\/\S+/)![0]);
  const code = text!.match(
    /^Or enter this code in the browser that requested it: (\d{6})$/m,
  )![1];
  expect(html).toContain(`>${code}</p>`);
  expect(html).toContain(`href="${url.href.replaceAll('&', '&amp;')}"`);
  expect(html).not.toContain('Copy the link if needed:');
  return {
    id: url.searchParams.get('id')!,
    token: url.searchParams.get('token')!,
    code,
    url,
  };
}
async function owner() {
  await db
    .prepare(
      'INSERT INTO users(id,email,workspace_id,password_hash,created_at) VALUES(?1,?2,?3,?4,?5)',
    )
    .bind(
      'owner-id',
      'owner@example.test',
      ids[0],
      await passwordHash(password, env.AUTH_PEPPER),
      Date.now(),
    )
    .run();
  const accounts = new Accounts(db, env.AUTH_PEPPER),
    user = (await accounts.login('owner@example.test', password))!,
    token = (await accounts.newSession(user))!;
  return {
    accounts,
    user: { ...user, ...(await accounts.session(token)) },
    token,
  };
}
// An actual ES256 authenticator fixture: CBOR attestation, RP hash, UV flags,
// credential public key and signatures. No verification function is mocked.
function authenticator() {
  const { publicKey, privateKey } = generateKeyPairSync('ec', {
      namedCurve: 'prime256v1',
    }),
    jwk = publicKey.export({ format: 'jwk' }),
    id = b64(randomBytes(32));
  const cose = isoCBOR.encode(
    new Map<number, number | Uint8Array>([
      [1, 2],
      [3, -7],
      [-1, 1],
      [-2, new Uint8Array(Buffer.from(jwk.x!, 'base64url'))],
      [-3, new Uint8Array(Buffer.from(jwk.y!, 'base64url'))],
    ]),
  );
  const client = (
    challenge: string,
    type: string,
    origin = 'https://domains.domains',
  ) =>
    Buffer.from(
      JSON.stringify({ type, challenge, origin, crossOrigin: false }),
    );
  return {
    id,
    register(challenge: string, origin = 'https://domains.domains', uv = true) {
      const data = client(challenge, 'webauthn.create', origin),
        counter = Buffer.alloc(4),
        len = Buffer.alloc(2);
      len.writeUInt16BE(32);
      const auth = Buffer.concat([
        hash('domains.domains'),
        Buffer.from([uv ? 0x45 : 0x41]),
        counter,
        Buffer.alloc(16),
        len,
        Buffer.from(id, 'base64url'),
        cose,
      ]);
      return {
        id,
        rawId: id,
        type: 'public-key' as const,
        response: {
          clientDataJSON: b64(data),
          attestationObject: b64(
            isoCBOR.encode(
              new Map([
                ['fmt', 'none'],
                ['attStmt', new Map()],
                ['authData', new Uint8Array(auth)],
              ]),
            ),
          ),
          transports: ['internal' as const],
        },
        clientExtensionResults: {},
        authenticatorAttachment: 'platform' as const,
      };
    },
    assert(
      challenge: string,
      count: number,
      origin = 'https://domains.domains',
      uv = true,
      rp = 'domains.domains',
    ) {
      const data = client(challenge, 'webauthn.get', origin),
        counter = Buffer.alloc(4);
      counter.writeUInt32BE(count);
      const auth = Buffer.concat([
        hash(rp),
        Buffer.from([uv ? 5 : 1]),
        counter,
      ]);
      return {
        id,
        rawId: id,
        type: 'public-key' as const,
        response: {
          clientDataJSON: b64(data),
          authenticatorData: b64(auth),
          signature: b64(
            sign('sha256', Buffer.concat([auth, hash(data)]), privateKey),
          ),
          userHandle: b64(Buffer.from('owner-id')),
        },
        clientExtensionResults: {},
        authenticatorAttachment: 'platform' as const,
      };
    },
  };
}
beforeAll(async () => {
  mf = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      modules: true,
      script: 'export default {fetch(){return new Response("ok")}}',
      d1Databases: { DB: 'passwordless' },
    }),
  );
  db = (await mf.getD1Database('DB')) as unknown as D1Database;
  for (const file of readdirSync('hosted/migrations').sort())
    await db.exec(
      readFileSync('hosted/migrations/' + file, 'utf8')
        .replace(/^--.*$/gm, '')
        .replace(/\n/g, ' '),
    );
});
afterAll(async () => {
  await mf?.dispose();
});
afterEach(() => vi.unstubAllGlobals());
beforeEach(async () => {
  await db.exec(
    'DELETE FROM webauthn_challenges;DELETE FROM email_signins;DELETE FROM passkeys;DELETE FROM legal_acceptances;DELETE FROM signup_proofs;DELETE FROM email_budgets;DELETE FROM closure_requests;DELETE FROM password_resets;DELETE FROM sessions;DELETE FROM invitations;DELETE FROM users;DELETE FROM workspaces;DELETE FROM rate_limits;DELETE FROM signup_requests;',
  );
  for (const id of ids)
    await db
      .prepare('INSERT INTO workspaces(id,label) VALUES(?1,?2)')
      .bind(id, 'Private portfolio')
      .run();
  messages.length = 0;
  env = {
    CONTROL_DB: db,
    AUTH_PEPPER: 'passwordless-controlled-pepper-'.repeat(3),
    GATEWAY_KEYS: '{}',
    WORKSPACES: JSON.stringify(
      ids.map((id, i) => ({
        id,
        label: 'Private portfolio',
        binding: `WORKSPACE_${i}`,
      })),
    ),
    CANONICAL_ORIGIN: 'https://domains.domains',
    PUBLIC_REGISTRATION_ENABLED: 'true',
    PUBLIC_SIGNUP_IDS: ids.join(','),
    LEGAL_OPERATOR_NAME: 'Test Operator',
    LEGAL_JURISDICTION: 'Test jurisdiction',
    EMAIL_FROM: 'accounts@mail.domains.domains',
    EMAIL_DELIVERY_VERIFIED: 'true',
    EMAIL: {
      async send(message: EmailMessageBuilder) {
        messages.push(message);
        return { messageId: 'local-only' };
      },
    } as unknown as SendEmail,
  } as HostedEnv;
});
it('selects the hosted session cookie by request scheme and preserves first exact match', async () => {
  const { token } = await owner();
  const invalid = 'fe'.repeat(32);
  const cases = [
    [
      'https://domains.domains',
      `dd_session=${invalid}; __Host-dd_session=${token}`,
      200,
    ],
    ['https://domains.domains', `dd_session=${token}`, 401],
    ['https://domains.domains', `__Host-dd_session_extra=${token}`, 401],
    [
      'https://domains.domains',
      `__Host-dd_session=${invalid}; __Host-dd_session=${token}`,
      401,
    ],
    [
      'http://localhost',
      `__Host-dd_session=${invalid}; dd_session=${token}`,
      200,
    ],
    ['http://localhost', `__Host-dd_session=${token}`, 401],
  ] as const;
  for (const [canonicalOrigin, cookie, status] of cases) {
    const result = await gateway.fetch(
      new Request(canonicalOrigin + '/session', {
        headers: { Cookie: cookie },
      }),
      {
        ...env,
        CANONICAL_ORIGIN: canonicalOrigin.startsWith('https:')
          ? canonicalOrigin
          : '',
      },
    );
    expect(result.status, `session cookie mismatch on ${canonicalOrigin}`).toBe(
      status,
    );
  }
});

describe('one email flow for sign-in and signup', () => {
  it.each(['new', 'existing'])(
    'returns a %s account from verified email to its Summit claim',
    async (kind) => {
      const clock = vi
        .spyOn(Date, 'now')
        .mockReturnValue(Date.parse('2026-12-06T05:00:00Z'));
      const origin = 'https://domains.domains';
      const path = '/summit/redeem/flyer';
      try {
        if (kind === 'existing') await owner();
        const start = await gateway.fetch(new Request(origin + path), env);
        const login = new URL(start.headers.get('Location')!, origin);
        const next = login.searchParams.get('next')!;
        expect(next).toBe(path);
        expect(
          await (await gateway.fetch(new Request(login), env)).text(),
        ).toContain('name="next" value="' + next + '"');
        const email =
          kind === 'existing' ? 'owner@example.test' : 'attendee@example.test';
        expect(
          (await post('/auth/email/request', { email, next })).status,
        ).toBe(202);
        const { id, code } = delivered();
        const signedIn = await post('/auth/email/confirm', {
          id,
          code,
          accept: 'yes',
          legalVersion,
        });
        expect(signedIn.headers.get('Location')).toBe(path);
        const token = signedIn.headers
          .get('Set-Cookie')!
          .match(/__Host-dd_session=([^;]+)/)![1];
        const getClaim = () =>
          gateway.fetch(
            new Request(origin + path, { headers: { Cookie: cookie(token) } }),
            env,
          );
        expect(await (await getClaim()).text()).toContain(
          'Apply offer to my account',
        );
        expect((await post(path, {}, token)).headers.get('Location')).toBe(
          path,
        );
        expect(await (await getClaim()).text()).toContain(
          'Your lifetime access is active',
        );
        expect(
          await db
            .prepare('SELECT source FROM summit_lifetime_access')
            .first('source'),
        ).toBe('flyer');
      } finally {
        clock.mockRestore();
        await db.exec('DELETE FROM summit_lifetime_access');
      }
    },
  );

  it.each(['login', 'signup', 'reauth'])(
    'returns the committed %s session even when a subsequent session read fails',
    async (intent) => {
      const existing = intent === 'signup' ? null : await owner();
      const auth = new EmailAuth(env);
      await auth.issue(
        existing?.user.email ?? 'new@example.test',
        '/admin',
        intent === 'reauth' ? existing!.user : undefined,
        intent === 'reauth' ? existing!.token : undefined,
      );
      const proof = delivered();
      const read = vi
        .spyOn(Accounts.prototype, 'session')
        .mockRejectedValue(new Error('transient session read failure'));
      let response: Response;
      try {
        response = await post(
          '/auth/email/confirm',
          { id: proof.id, code: proof.code, accept: 'yes', legalVersion },
          intent === 'reauth' ? existing!.token : undefined,
        );
      } finally {
        read.mockRestore();
      }
      // The transaction has committed even on the old failure path. Returning
      // an error here strands a consumed proof without delivering its cookie.
      expect(
        (await db.prepare('SELECT count(*) n FROM sessions').first())?.n,
      ).toBe(intent === 'login' ? 2 : 1);
      expect(response!.status).toBe(303);
      expect(response!.headers.get('Location')).toBe('/admin');
      const token = response!.headers
        .get('Set-Cookie')!
        .match(/__Host-dd_session=([a-f0-9]{64});/)![1];
      expect(
        await new Accounts(db, env.AUTH_PEPPER).session(token),
      ).toMatchObject({
        email: existing?.user.email ?? 'new@example.test',
        auth_method: 'email',
      });
      if (intent === 'reauth')
        expect(await existing!.accounts.session(existing!.token)).toBeNull();
      expect(await auth.consume(proof.id, proof.code, false, true)).toBeNull();
    },
  );
  it('supports 500 shared-network attendees despite expired proofs, without bypassing address limits', async () => {
    // Exercise one fixed limiter window even when a slow CI run crosses a wall-clock boundary.
    const clock = vi
      .spyOn(Date, 'now')
      .mockReturnValue(Math.floor(Date.now() / 600_000) * 600_000 + 60_000);
    try {
      env.AUTH_EMAIL_DAILY_LIMIT = '1000';
      env.AUTH_EMAIL_MONTHLY_LIMIT = '10000';
      env.AUTH_EMAIL_IP_LIMIT = '1000';
      env.AUTH_EMAIL_GLOBAL_LIMIT = '1500';
      env.EMAIL_CAMPAIGN_ID = 'world-domain-conference-2026';
      env.EMAIL_CAMPAIGN_LIMIT = '10000';
      env.EMAIL_CAMPAIGN_DAILY_LIMIT = '1000';
      await db.exec(
        "WITH RECURSIVE old(x) AS (SELECT 1 UNION ALL SELECT x+1 FROM old WHERE x<500) INSERT INTO email_signins(id,token_hash,code_hash,email,intent,next_path,expires_at) SELECT printf('%064x',x),printf('%064x',x),printf('%064x',x),'expired'||x||'@example.test','login','/app',0 FROM old",
      );
      for (let offset = 0; offset < 500; offset += 25) {
        const responses = await Promise.all(
          Array.from({ length: 25 }, (_, i) =>
            post('/auth/email/request', {
              email: `attendee${offset + i}@example.test`,
            }),
          ),
        );
        expect(responses.every((response) => response.status === 202)).toBe(
          true,
        );
      }
      expect(messages).toHaveLength(500);
      expect(
        (
          await db
            .prepare(
              'SELECT count(*) n FROM email_signins WHERE expires_at>? AND consumed_at IS NULL',
            )
            .bind(Date.now())
            .first()
        )?.n,
      ).toBe(500);
      expect(
        (
          await db
            .prepare(
              "SELECT count FROM email_budgets WHERE bucket='campaign:world-domain-conference-2026'",
            )
            .first()
        )?.count,
      ).toBe(500);
      expect(
        (await post('/auth/email/request', { email: 'attendee0@example.test' }))
          .status,
      ).toBe(202);
      const denied = await post('/auth/email/request', {
        email: 'attendee0@example.test',
      });
      expect(denied.status).toBe(429);
      expect(Number(denied.headers.get('Retry-After'))).toBeGreaterThan(0);
      const html = await denied.text();
      expect(html).toContain('Back to email sign-in');
      expect(html).not.toContain('Check your email.');
    } finally {
      clock.mockRestore();
    }
  }, 120_000);
  it('reports exhausted global email capacity equally for known and unknown addresses before creating proofs', async () => {
    await owner();
    await db
      .prepare('INSERT INTO email_budgets VALUES(?1,30,?2)')
      .bind(
        'day:' + new Date().toISOString().slice(0, 10),
        Date.now() + 86400_000,
      )
      .run();
    for (const email of ['owner@example.test', 'unknown@example.test']) {
      const response = await post('/auth/email/request', { email });
      expect(response.status).toBe(503);
      expect(Number(response.headers.get('Retry-After'))).toBeGreaterThan(0);
      expect(await response.text()).toContain('temporarily at capacity');
    }
    expect(messages).toHaveLength(0);
    expect(
      (await db.prepare('SELECT count(*) n FROM email_signins').first())?.n,
    ).toBe(0);
  });
  it('does not promise an automatic retry when the non-resetting campaign allowance is exhausted', async () => {
    env.EMAIL_CAMPAIGN_ID = 'conference-test';
    env.EMAIL_CAMPAIGN_LIMIT = '1';
    env.EMAIL_CAMPAIGN_DAILY_LIMIT = '10';
    expect(
      (await post('/auth/email/request', { email: 'first@example.test' }))
        .status,
    ).toBe(202);
    const exhausted = await post('/auth/email/request', {
      email: 'second@example.test',
    });
    expect(exhausted.status).toBe(503);
    expect(exhausted.headers.get('Retry-After')).toBeNull();
    expect(await exhausted.text()).toContain('needs attention from support');
    expect(messages).toHaveLength(1);
  });
  it('keeps mistyped codes correctable without exposing challenge availability', async () => {
    await new EmailAuth(env).issue('typo@example.test', '/app');
    const p = delivered();
    const wrong = p.code === '999999' ? '000000' : '999999';
    const body = { id: p.id, code: wrong, accept: 'yes', legalVersion };
    const rejected = await post('/auth/email/confirm', body);
    expect(rejected.status).toBe(400);
    const html = await rejected.text();
    expect(html).toContain('name="code"');
    expect(html).toContain(`value="${p.id}"`);
    expect(html).not.toContain('name="accept" value="yes" required');
    const absent = await post('/auth/email/confirm', {
      ...body,
      id: 'a'.repeat(64),
    });
    expect(await absent.text()).toBe(html.replaceAll(p.id, 'a'.repeat(64)));
    expect(
      (await post('/auth/email/confirm', { ...body, code: p.code })).status,
    ).toBe(303);
    expect(
      (await post('/auth/email/confirm', { ...body, code: p.code })).status,
    ).toBe(400);
    expect(messages).toHaveLength(1);
  });

  it('routes a new-link retry for a stale signed-in session back to identity confirmation without refreshing it', async () => {
    const existing = await owner(),
      next = `/w/${ids[0]}/`;
    await db.prepare('UPDATE sessions SET authenticated_at=0').run();
    const requested = await post(
      '/auth/email/request',
      { intent: 'reauth', next },
      existing.token,
    );
    const html = await requested.text();
    const retry = '/auth/email/retry?next=' + encodeURIComponent(next);
    expect(html).toContain(`href="${retry}"`);
    const response = await gateway.fetch(
      new Request('https://domains.domains' + retry, {
        headers: { Cookie: cookie(existing.token) },
      }),
      env,
    );
    expect(response.status).toBe(303);
    expect(response.headers.get('Location')).toBe(
      '/account/reauth?next=' + encodeURIComponent(next),
    );
    expect(response.headers.get('Set-Cookie')).toBeNull();
    expect(
      (await existing.accounts.session(existing.token))?.authenticated_at,
    ).toBe(0);
    expect(messages).toHaveLength(1);
    const confirmation = await gateway.fetch(
      new Request(
        'https://domains.domains' + response.headers.get('Location'),
        { headers: { Cookie: cookie(existing.token) } },
      ),
      env,
    );
    expect(await confirmation.text()).toContain('name="intent" value="reauth"');
  });
  it('routes signed-out retries to sign-in and rejects an external return destination', async () => {
    const response = await gateway.fetch(
      new Request(
        'https://domains.domains/auth/email/retry?next=' +
          encodeURIComponent('https://other.test/'),
      ),
      env,
    );
    expect(response.status).toBe(303);
    expect(response.headers.get('Location')).toBe('/login?next=%2Fapp');
    expect(response.headers.get('Set-Cookie')).toBeNull();
    expect(messages).toHaveLength(0);
    const unavailable = await gateway.fetch(
      new Request(
        'https://domains.domains/auth/email/confirm?id=expired&token=invalid',
      ),
      env,
    );
    expect(await unavailable.text()).toContain('href="/auth/email/retry"');
  });
  it('preserves the retry destination after a bad code and still requires a real email proof', async () => {
    const existing = await owner(),
      next = `/w/${ids[0]}/`;
    await db.prepare('UPDATE sessions SET authenticated_at=0').run();
    await post(
      '/auth/email/request',
      { intent: 'reauth', next },
      existing.token,
    );
    const proof = delivered(),
      wrong = proof.code === '999999' ? '000000' : '999999';
    const rejected = await post(
      '/auth/email/confirm',
      { id: proof.id, code: wrong, next },
      existing.token,
    );
    expect(rejected.status).toBe(400);
    expect(await rejected.text()).toContain(
      'href="/auth/email/retry?next=' + encodeURIComponent(next) + '"',
    );
    expect(rejected.headers.get('Set-Cookie')).toBeNull();
    expect(
      (await existing.accounts.session(existing.token))?.authenticated_at,
    ).toBe(0);
    const verified = await post(
      '/auth/email/confirm',
      { id: proof.id, code: proof.code, next: 'https://other.test/' },
      existing.token,
    );
    expect(verified.status).toBe(303);
    expect(verified.headers.get('Location')).toBe(next);
    expect(verified.headers.get('Set-Cookie')).toBeTruthy();
  });

  it('retains the exact owner pilot destination through email sign-in and session-bound reauthentication', async () => {
    const existing = await owner();
    const next = '/admin/parkio-pilot';
    const page = await gateway.fetch(
      new Request(
        'https://domains.domains/login?next=' + encodeURIComponent(next),
      ),
      env,
    );
    expect(await page.text()).toContain(
      'name="next" value="/admin/parkio-pilot"',
    );
    await post('/auth/email/request', { email: existing.user.email, next });
    const login = delivered();
    const signedIn = await post('/auth/email/confirm', {
      id: login.id,
      code: login.code,
    });
    expect(signedIn.status).toBe(303);
    expect(signedIn.headers.get('location')).toBe(next);
    await post(
      '/auth/email/request',
      { intent: 'reauth', next },
      existing.token,
    );
    const confirm = delivered();
    const reauthenticated = await post(
      '/auth/email/confirm',
      { id: confirm.id, code: confirm.code },
      existing.token,
    );
    expect(reauthenticated.status).toBe(303);
    expect(reauthenticated.headers.get('location')).toBe(next);
  });

  it.each([
    '/admin/parkio-pilot/elsewhere',
    '/admin/parkio-pilot?next=https://other.test',
    '//other.test',
    '/admin/parkio-pilot\\elsewhere',
  ])(
    'does not broaden the pilot destination allowlist for %s',
    async (next) => {
      const response = await gateway.fetch(
        new Request(
          'https://domains.domains/login?next=' + encodeURIComponent(next),
        ),
        env,
      );
      expect(await response.text()).toContain('name="next" value="/app"');
    },
  );

  it('does not extend five attempts through the code correction form', async () => {
    await new EmailAuth(env).issue('attempts@example.test', '/app');
    const p = delivered();
    const wrong = p.code === '999999' ? '000000' : '999999';
    for (let i = 0; i < 5; i++) {
      expect(
        (await post('/auth/email/confirm', { id: p.id, code: wrong })).status,
      ).toBe(400);
    }
    expect(
      (
        await post('/auth/email/confirm', {
          id: p.id,
          code: p.code,
          accept: 'yes',
          legalVersion,
        })
      ).status,
    ).toBe(400);
    expect(
      (
        await db
          .prepare('SELECT attempts FROM email_signins WHERE id=?1')
          .bind(p.id)
          .first<{ attempts: number }>()
      )?.attempts,
    ).toBe(5);
  });

  it.each(['code', 'token'])(
    'keeps a valid %s correctable when Terms acceptance is omitted',
    async (kind) => {
      await new EmailAuth(env).issue('consent@example.test', '/app');
      const p = delivered();
      const body = { id: p.id, [kind]: p[kind as 'code' | 'token'] };
      const rejected = await post('/auth/email/confirm', body);
      expect(rejected.status).toBe(200);
      const html = await rejected.text();
      expect(html).toContain('Create your account.');
      if (kind === 'code') expect(html).toContain('Email confirmed');
      expect(html).not.toContain('role="alert"');
      expect(html).toContain(`value="${p.id}"`);
      expect(html).toContain('name="accept" value="yes" required');
      expect(html).not.toContain('This link or code is unavailable');
      expect(
        (
          await post('/auth/email/confirm', {
            ...body,
            accept: 'yes',
            legalVersion,
          })
        ).status,
      ).toBe(303);
      expect(messages).toHaveLength(1);
    },
  );

  it('lets a correctly entered final attempt complete the signup acceptance step', async () => {
    await new EmailAuth(env).issue('last-attempt@example.test', '/app');
    const p = delivered();
    const wrong = p.code === '999999' ? '000000' : '999999';
    for (let i = 0; i < 4; i++)
      expect(
        (await post('/auth/email/confirm', { id: p.id, code: wrong })).status,
      ).toBe(400);
    expect(
      (await post('/auth/email/confirm', { id: p.id, code: p.code })).status,
    ).toBe(200);
    expect(
      (
        await post('/auth/email/confirm', {
          id: p.id,
          code: p.code,
          accept: 'yes',
          legalVersion,
        })
      ).status,
    ).toBe(303);
    expect(
      (
        await post('/auth/email/confirm', {
          id: p.id,
          code: p.code,
          accept: 'yes',
          legalVersion,
        })
      ).status,
    ).toBe(400);
  });

  it('explains account creation before the shared email action on signup', async () => {
    const response = await gateway.fetch(
      new Request('https://domains.domains/signup'),
      env,
    );
    const html = await response.text();
    expect(response.status).toBe(200);
    expect(html).toContain('<h1>Create your account.</h1>');
    expect(html).toContain('action="/auth/email/request"');
    expect(html).toContain('href="/" aria-label="domains.domains"');
    expect(html).not.toContain('<a href="/">Product home</a>');
    expect(html.indexOf('Verify your email and accept the Terms')).toBeLessThan(
      html.indexOf('Verify my email'),
    );
  });

  it('keeps login email-first with self-hosted passkeys and an explicit password fallback', async () => {
    const r = await gateway.fetch(
        new Request('https://domains.domains/login'),
        env,
      ),
      html = await r.text();
    expect(html).toContain('Continue with email');
    expect(html).not.toContain('type="password"');
    expect(html).toContain('/login/password');
    expect(r.headers.get('Content-Security-Policy')).toContain(
      "script-src 'self'",
    );
  });

  it('keeps the Summit claim visible and recoverable through both email confirmation paths', async () => {
    const next = '/summit/redeem/banner';
    const loginPath = '/login?next=' + encodeURIComponent(next);
    const get = (path: string | URL) =>
      gateway.fetch(new Request(new URL(path, 'https://domains.domains')), env);

    const login = await get(loginPath);
    expect(await login.text()).toContain('Sign in to claim your Summit offer.');

    expect(
      (
        await post('/auth/email/request', {
          email: 'attendee@example.test',
          next,
        })
      ).status,
    ).toBe(202);
    const proof = delivered();
    const useAnotherEmail = `href="${loginPath}">Use another email`;
    expect(await (await get(proof.url)).text()).toContain(useAnotherEmail);
    const confirmation = await post('/auth/email/confirm', {
      id: proof.id,
      code: proof.code,
    });
    const html = await confirmation.text();
    expect(html).toContain(
      'After signing in, you can claim your Summit offer.',
    );
    expect(html).toContain(useAnotherEmail);
  });

  it('explains the portfolio MCP destination before asking for an email', async () => {
    const response = await gateway.fetch(
      new Request('https://domains.domains/login?next=%2Faccount%2Fmcp'),
      env,
    );
    const html = await response.text();
    expect(html).toContain('Sign in to set up portfolio MCP.');
    expect(html).toContain('name="next" value="/account/mcp"');
  });

  it('keeps the claim destination when sign-in email is temporarily unavailable', async () => {
    env.EMAIL_DELIVERY_VERIFIED = 'false';
    const next = '/summit/redeem/flyer';
    const response = await post('/auth/email/request', {
      email: 'attendee@example.test',
      next,
    });
    expect(response.status).toBe(503);
    expect(await response.text()).toContain(
      `href="/login?next=${encodeURIComponent(next)}">Back to email sign-in`,
    );
  });

  it('shows password-change confirmation at the sign-in destination after revoking the session', async () => {
    const { token, accounts } = await owner();
    const changed = await post(
      '/account/password',
      { oldPassword: password, newPassword: 'replacement-strong-password' },
      token,
    );
    expect(changed.status).toBe(303);
    expect(changed.headers.get('Set-Cookie')).toContain('Max-Age=0');
    expect(await accounts.session(token)).toBeNull();
    const destination = changed.headers.get('Location')!;
    const response = await gateway.fetch(
      new Request(new URL(destination, 'https://domains.domains')),
      env,
    );
    expect(response.status).toBe(200);
    const html = await response.text();
    expect(html).toContain('Your password was updated');
    expect(html).toContain('every browser session was signed out');
    expect(html).toContain('Sign in with your new password');
    expect(html).toContain('autocomplete="current-password"');
    expect(html).not.toContain('value="replacement-strong-password"');
  });

  it('shows no legal checkbox or password option before email ownership is verified', async () => {
    await owner();
    const returning = await post('/auth/email/request', {
      email: 'owner@example.test',
    });
    const returningHtml = await returning.text();
    expect(returningHtml).not.toContain('name="accept"');
    expect(returningHtml).not.toContain('/login/password');
    const p = delivered();
    const signedIn = await post('/auth/email/confirm', {
      id: p.id,
      code: p.code,
    });
    expect(signedIn.status).toBe(303);
    expect(signedIn.headers.get('Set-Cookie')).toContain('__Host-dd_session=');
    const signup = await post('/auth/email/request', {
      email: 'new@example.test',
    });
    expect(
      (await signup.text()).replace(
        /value="[a-f0-9]{64}"/,
        'value="challenge"',
      ),
    ).toBe(returningHtml.replace(/value="[a-f0-9]{64}"/, 'value="challenge"'));
  });

  it('only offers password confirmation when the signed-in account has a password', async () => {
    const { token } = await owner();
    const request = () =>
      gateway.fetch(
        new Request('https://domains.domains/account/reauth', {
          headers: { Cookie: cookie(token) },
        }),
        env,
      );
    expect(await (await request()).text()).toContain('Confirm with password');
    await db
      .prepare("UPDATE users SET password_hash='email-only-v1:fixture'")
      .run();
    const html = await (await request()).text();
    expect(html).not.toContain('type="password"');
    expect(html).toContain('Send confirmation email');
  });

  it.each(['spaces', 'hyphen', 'full-width digits'])(
    'accepts a pasted code with %s',
    async (format) => {
      await owner();
      await new EmailAuth(env).issue('owner@example.test', '/app');
      const p = delivered();
      const code =
        format === 'spaces'
          ? ` ${p.code.slice(0, 3)} ${p.code.slice(3)} `
          : format === 'hyphen'
            ? `${p.code.slice(0, 3)}-${p.code.slice(3)}`
            : p.code.replace(/\d/g, (digit) =>
                String.fromCharCode(digit.charCodeAt(0) + 0xfee0),
              );
      expect(
        (await post('/auth/email/confirm', { id: p.id, code })).status,
      ).toBe(303);
    },
  );

  it('takes an already signed-in visitor straight to their portfolio', async () => {
    const { token } = await owner();
    const response = await gateway.fetch(
      new Request('https://domains.domains/login', {
        headers: { Cookie: cookie(token) },
      }),
      env,
    );
    expect(response.status).toBe(303);
    expect(response.headers.get('Location')).toBe('/app');
  });

  it('allows adding a registrar and loading public proxy options without fresh authentication', async () => {
    // Match Workers' streamed Request construction rather than Node's duplex requirement.
    const NativeRequest = Request;
    vi.stubGlobal(
      'Request',
      class extends NativeRequest {
        constructor(input: RequestInfo | URL, init?: RequestInit) {
          super(input, {
            ...init,
            ...(init?.body ? { duplex: 'half' } : {}),
          } as RequestInit);
        }
      },
    );
    const { token } = await owner();
    await db.prepare('UPDATE sessions SET authenticated_at=0').run();
    const forwarded = vi.fn(
      async () =>
        new Response('{"result":null}', {
          headers: { 'Content-Type': 'application/json' },
        }),
    );
    env.WORKSPACE_0 = { fetch: forwarded } as unknown as Fetcher;
    env.GATEWAY_KEYS = JSON.stringify({ [ids[0]]: 'a'.repeat(64) });
    const request = (
      name: string,
      args: unknown,
      origin = 'https://domains.domains',
    ) =>
      gateway.fetch(
        new Request(`https://domains.domains/w/${ids[0]}/api/${name}`, {
          method: 'POST',
          headers: {
            Cookie: cookie(token),
            Origin: origin,
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ args }),
        }),
        env,
      );
    expect(
      (
        await request('connectRegistrarAccount', [
          'dynadot',
          { apiKey: 'new', apiSecret: 'secret' },
        ])
      ).status,
    ).toBe(200);
    expect((await request('getProxySettings', [true])).status).toBe(200);
    expect(forwarded).toHaveBeenCalledTimes(2);
    expect(
      (await request('linkMarketAccount', ['market-id', 'registrar-id']))
        .status,
    ).toBe(428);
    expect(
      (
        await request(
          'linkMarketAccount',
          ['market-id', 'registrar-id'],
          'https://elsewhere.test',
        )
      ).status,
    ).toBe(403);
    expect(forwarded).toHaveBeenCalledTimes(2);
    const edits = [{ domainName: 'example.com', spelling: 'Example.com' }];
    for (const name of ['setDomainSpellings', 'importDomains']) {
      expect((await request(name, [edits])).status).toBe(428);
      expect(
        (await request(name, [edits], 'https://elsewhere.test')).status,
      ).toBe(403);
    }
    expect(forwarded).toHaveBeenCalledTimes(2);
    expect((await request('getProxySettings', [])).status).toBe(428);
    expect((await request('getProxySettings', [false])).status).toBe(428);
    for (const args of [
      { 0: true },
      { 0: true, length: 1 },
      'true',
      null,
      ['true'],
      [true, false],
    ]) {
      expect((await request('getProxySettings', args)).status).toBe(428);
    }

    expect(
      (await request('getProxySettings', [true], 'https://elsewhere.test'))
        .status,
    ).toBe(403);
    expect(
      (await request('connectRegistrarAccount', [], 'https://elsewhere.test'))
        .status,
    ).toBe(403);
    expect(forwarded).toHaveBeenCalledTimes(2);
  });
  it('stores no link or code, never consumes GET and requires legal acceptance for passwordless signup', async () => {
    expect(
      (await post('/auth/email/request', { email: 'New@EXAMPLE.test' })).status,
    ).toBe(202);
    const proof = delivered(),
      auth = new EmailAuth(env);
    const row = await db.prepare('SELECT * FROM email_signins').first();
    expect(row?.token_hash).toBe(await tokenHash(proof.token));
    expect(JSON.stringify(row)).not.toContain(proof.code);
    expect(JSON.stringify(row)).not.toContain(proof.token);
    for (let i = 0; i < 2; i++)
      expect((await gateway.fetch(new Request(proof.url), env)).status).toBe(
        200,
      );
    await expect(
      auth.consume(proof.id, proof.code, false, false),
    ).rejects.toBeInstanceOf(TermsAcceptanceRequired);
    const response = await post('/auth/email/confirm', {
      id: proof.id,
      code: proof.code,
      accept: 'yes',
      legalVersion,
    });
    expect(response.status).toBe(303);
    const user = await db.prepare('SELECT * FROM users').first();
    expect(user?.email).toBe('new@example.test');
    expect(user?.password_hash).toMatch(/^email-only-v1:/);
    expect(
      (await db.prepare('SELECT * FROM legal_acceptances').first())
        ?.terms_version,
    ).toBe(legalVersion);
    expect(await auth.consume(proof.id, proof.token, true, true)).toBeNull();
  });
  it('allows only one winner when link and code are raced', async () => {
    const auth = new EmailAuth(env);
    await auth.issue('race@example.test', '/app');
    const p = delivered();
    const r = await Promise.all([
      auth.consume(p.id, p.token, true, true),
      auth.consume(p.id, p.code, false, true),
      auth.consume(p.id, p.code, false, true),
    ]);
    expect(r.filter(Boolean)).toHaveLength(1);
    expect(
      (await db.prepare('SELECT count(*) AS n FROM users').first())?.n,
    ).toBe(1);
    expect(
      (await db.prepare('SELECT count(*) AS n FROM sessions').first())?.n,
    ).toBe(1);
  });
  it('caps guesses at five attempts and replaces old proofs', async () => {
    const auth = new EmailAuth(env);
    await auth.issue('guess@example.test', '/app');
    const p = delivered();
    for (let i = 0; i < 5; i++)
      expect(
        await auth.consume(
          p.id,
          p.code === '999999' ? '000000' : '999999',
          false,
          true,
        ),
      ).toBeNull();
    expect(await auth.consume(p.id, p.token, true, true)).toBeNull();
    await auth.issue('guess@example.test', '/app');
    const next = delivered();
    expect(await auth.peek(p.id, p.token)).toBeNull();
    expect(await auth.consume(next.id, next.code, false, true)).not.toBeNull();
  });
  it('rejects expired proofs and foreign-origin submissions before consumption', async () => {
    const auth = new EmailAuth(env);
    await auth.issue('expiry@example.test', '/app');
    const p = delivered();
    expect(
      (
        await post(
          '/auth/email/confirm',
          { id: p.id, token: p.token, accept: 'yes', legalVersion },
          undefined,
          'https://attacker.test',
        )
      ).status,
    ).toBe(403);
    expect(await auth.peek(p.id, p.token)).not.toBeNull();
    await db.prepare('UPDATE email_signins SET expires_at=0').run();
    expect(await auth.consume(p.id, p.code, false, true)).toBeNull();
  });
  it('serializes capacity allocation without creating passwords or reusing another account identity', async () => {
    const auth = new EmailAuth(env);
    const p = [];
    for (let i = 0; i < 3; i++) {
      await auth.issue(`slot${i}@example.test`, '/app');
      p.push(delivered());
    }
    const r = await Promise.all(
      p.map((x) => auth.consume(x.id, x.code, false, true)),
    );
    expect(r.filter(Boolean)).toHaveLength(2);
    expect(
      (await db.prepare('SELECT count(*) AS n FROM users').first())?.n,
    ).toBe(2);
  });
  it('signs existing users into their same portfolio when signup is closed and rejects a proof after password rotation', async () => {
    const { accounts, user } = await owner();
    env.PUBLIC_REGISTRATION_ENABLED = 'false';
    const auth = new EmailAuth(env);
    await auth.issue(user.email, '/app');
    let p = delivered();
    const r = await auth.consume(p.id, p.code, false, false);
    expect((await accounts.session(r!.token))?.id).toBe(user.id);
    await auth.issue(user.email, '/app');
    p = delivered();
    await accounts.changePassword(user, password, 'another-strong-password');
    expect(await auth.consume(p.id, p.token, true, false)).toBeNull();
  });
  it('makes unknown/disabled responses generic, sends no mail for disabled or unqualified new accounts', async () => {
    await owner();
    env.PUBLIC_REGISTRATION_ENABLED = 'false';
    const a = await post('/auth/email/request', {
      email: 'owner@example.test',
    });
    expect(messages).toHaveLength(1);
    const b = await post('/auth/email/request', {
      email: 'unknown@example.test',
    });
    expect(messages).toHaveLength(1);
    expect(a.status).toBe(b.status);
    expect(
      (await a.text()).replace(/value="[a-f0-9]{64}"/g, 'value="ID"'),
    ).toBe((await b.text()).replace(/value="[a-f0-9]{64}"/g, 'value="ID"'));
    await db.prepare('UPDATE workspaces SET enabled=0').run();
    await new EmailAuth(env).issue('owner@example.test', '/app');
    expect(messages).toHaveLength(1);
  });
  it('binds reauthentication to its original active session and rotates that session', async () => {
    const { accounts, user, token } = await owner(),
      auth = new EmailAuth(env);
    await auth.issue(user.email, '/account', user, token);
    const p = delivered();
    expect(
      await auth.consume(p.id, p.code, false, false, 'b'.repeat(64)),
    ).toBeNull();
    const r = await auth.consume(p.id, p.code, false, false, token);
    expect(r).not.toBeNull();
    expect(await accounts.session(token)).toBeNull();
    expect((await accounts.session(r!.token))?.auth_method).toBe('email');
  });
  it('does not revive a revoked session through its pending reauthentication email', async () => {
    const { accounts, user, token } = await owner(),
      auth = new EmailAuth(env);
    await auth.issue(user.email, '/account', user, token);
    const p = delivered();
    await accounts.logout(token);
    expect(await auth.consume(p.id, p.code, false, false, token)).toBeNull();
  });
});
describe('passkeys and fresh authentication', () => {
  async function namedKeyFixture() {
    const { accounts, user, token } = await owner();
    const keys = new Passkeys(env),
      device = authenticator();
    const options = await keys.options('register', user, token);
    const enrolled = (await keys.verify(
      options.id,
      device.register(options.options.challenge),
      user,
      token,
    ))!;
    const current = (await accounts.session(enrolled))!;
    return { accounts, user, keys, device, enrolled, current };
  }
  const renameRequest = (
    id: string,
    name: unknown,
    session?: string,
    origin = 'https://domains.domains',
  ) =>
    gateway.fetch(
      new Request('https://domains.domains/auth/passkeys/rename', {
        method: 'POST',
        headers: {
          Origin: origin,
          'Content-Type': 'application/json',
          ...(session ? { Cookie: cookie(session) } : {}),
        },
        body: JSON.stringify({ id, name }),
      }),
      env,
    );
  it('persists a passkey name without changing its credential, stable reference or sessions', async () => {
    const { user, keys, device, enrolled } = await namedKeyFixture();
    const before = await db
      .prepare('SELECT * FROM passkeys WHERE id=?')
      .bind(device.id)
      .first();
    const sessions = await db
      .prepare('SELECT * FROM sessions ORDER BY token_hash')
      .all();
    const reference = (await keys.list(user))[0].reference;
    const response = await renameRequest(
      device.id,
      '  Laptop <backup>  ',
      enrolled,
    );
    expect(response.status).toBe(200);
    const after = await db
      .prepare('SELECT * FROM passkeys WHERE id=?')
      .bind(device.id)
      .first();
    expect(after).toEqual({ ...before, name: 'Laptop <backup>' });
    expect(
      await db.prepare('SELECT * FROM sessions ORDER BY token_hash').all(),
    ).toMatchObject({ results: sessions.results });
    expect((await keys.list(user))[0]).toMatchObject({
      name: 'Laptop <backup>',
      reference,
    });
    const accountPage = await gateway.fetch(
      new Request('https://domains.domains/account', {
        headers: { Cookie: cookie(enrolled) },
      }),
      env,
    );
    const html = await accountPage.text();
    expect(html).toContain('Laptop &lt;backup&gt;');
    expect(html).not.toContain('<backup>');
    const plainForm = await post(
      '/auth/passkeys/rename',
      { id: device.id, name: 'Backup security key' },
      enrolled,
    );
    expect(plainForm.status).toBe(303);
    expect(plainForm.headers.get('location')).toBe('/account');
    expect((await keys.list(user))[0].name).toBe('Backup security key');
  });
  it('rejects unsigned, cross-origin, weak-auth and invalid-name rename requests', async () => {
    const { accounts, user, device, enrolled } = await namedKeyFixture();
    expect((await renameRequest(device.id, 'Laptop')).status).toBe(401);
    expect(
      (await renameRequest(device.id, 'Laptop', enrolled, 'https://evil.test'))
        .status,
    ).toBe(403);
    const weak = (await accounts.newSession(
      (await accounts.login(user.email, password))!,
    ))!;
    const rejected = await renameRequest(device.id, 'Laptop', weak);
    expect(rejected.status).toBe(428);
    expect(await rejected.json()).toHaveProperty(
      'reauth',
      '/account/reauth?next=%2Faccount',
    );
    for (const name of ['', ' '.repeat(3), 'x'.repeat(81), 'bad\nname', null])
      expect((await renameRequest(device.id, name, enrolled)).status).toBe(400);
    expect(
      (
        await db
          .prepare('SELECT name FROM passkeys WHERE id=?')
          .bind(device.id)
          .first()
      )?.name,
    ).toBe('');
  });
  it('rechecks key ownership and session revocation, expiry, freshness and workspace enablement at the write', async () => {
    const { accounts, keys, device, enrolled, current } =
      await namedKeyFixture();
    await db
      .prepare(
        "INSERT INTO users(id,email,workspace_id,password_hash,created_at) SELECT 'other','other@example.test',?1,password_hash,created_at FROM users WHERE id='owner-id'",
      )
      .bind(ids[1])
      .run();
    await db
      .prepare(
        "INSERT INTO passkeys(id,user_id,public_key,counter,transports,created_at,revision) SELECT 'other-key','other',public_key,counter,transports,created_at,revision FROM passkeys WHERE id=?",
      )
      .bind(device.id)
      .run();
    expect(
      await keys.rename(current, 'other-key', 'Wrong owner', enrolled),
    ).toBe(false);
    await db.prepare('UPDATE sessions SET authenticated_at=0').run();
    expect(await keys.rename(current, device.id, 'Stale', enrolled)).toBe(
      false,
    );
    await db
      .prepare('UPDATE sessions SET authenticated_at=?,expires_at=0')
      .bind(Date.now())
      .run();
    expect(await keys.rename(current, device.id, 'Expired', enrolled)).toBe(
      false,
    );
    await db
      .prepare('UPDATE sessions SET expires_at=?')
      .bind(Date.now() + 60000)
      .run();
    await db
      .prepare('UPDATE workspaces SET enabled=0 WHERE id=?')
      .bind(ids[0])
      .run();
    expect(await keys.rename(current, device.id, 'Disabled', enrolled)).toBe(
      false,
    );
    await db
      .prepare('UPDATE workspaces SET enabled=1 WHERE id=?')
      .bind(ids[0])
      .run();
    await accounts.logout(enrolled);
    expect(await keys.rename(current, device.id, 'Revoked', enrolled)).toBe(
      false,
    );
    expect(
      (
        await db
          .prepare('SELECT name FROM passkeys WHERE id=?')
          .bind(device.id)
          .first()
      )?.name,
    ).toBe('');
  });
  it('binds only a validated local return path when issuing the passkey challenge', async () => {
    for (const [next, expected] of [
      ['/account/close', '/account/close'],
      ['javascript:alert(1)', '/app'],
      ['//evil.test/path', '/app'],
      ['/w/' + ids[0] + '/settings', '/w/' + ids[0] + '/settings'],
    ]) {
      const response = await gateway.fetch(
        new Request('https://domains.domains/auth/passkeys/options', {
          method: 'POST',
          headers: {
            Origin: 'https://domains.domains',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ kind: 'login', next }),
        }),
        env,
      );
      expect(response.status).toBe(200);
      const challenge = (await response.json()) as { id: string };
      expect(
        (
          await db
            .prepare('SELECT next_path FROM webauthn_challenges WHERE id=?1')
            .bind(challenge.id)
            .first()
        )?.next_path,
      ).toBe(expected);
    }
  });
  it('verifies a real ES256 registration and login, rotates tokens, and rejects replay', async () => {
    const { accounts, user, token } = await owner(),
      keys = new Passkeys(env),
      device = authenticator(),
      r = await keys.options(
        'register',
        (await accounts.session(token)) ?? user,
        token,
      );
    expect(r.options).toHaveProperty(
      'authenticatorSelection.userVerification',
      'required',
    );
    const enrolled = await keys.verify(
      r.id,
      device.register(r.options.challenge),
      user,
      token,
    );
    expect(enrolled).not.toBeNull();
    expect(await accounts.session(token)).toBeNull();
    expect(
      await keys.verify(
        r.id,
        device.register(r.options.challenge),
        user,
        token,
      ),
    ).toBeNull();
    const a = await keys.options('login'),
      assertion = device.assert(a.options.challenge, 1);
    const results = await Promise.all([
      keys.verify(a.id, assertion),
      keys.verify(a.id, assertion),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await accounts.session(results.find(Boolean)!))?.auth_method).toBe(
      'passkey',
    );
    expect(await keys.list(user)).toHaveLength(1);
  });
  it('rejects wrong origin, wrong RP, missing verification, different challenge and rolled-back counters', async () => {
    const { accounts, user, token } = await owner(),
      keys = new Passkeys(env),
      device = authenticator(),
      r = await keys.options(
        'register',
        (await accounts.session(token)) ?? user,
        token,
      );
    expect(
      await keys.verify(
        r.id,
        device.register(r.options.challenge, 'https://evil.test'),
        user,
        token,
      ),
    ).toBeNull();
    expect(
      await keys.verify(
        r.id,
        device.register(r.options.challenge, 'https://domains.domains', false),
        user,
        token,
      ),
    ).toBeNull();
    expect(
      await keys.verify(
        r.id,
        device.register(r.options.challenge),
        user,
        token,
      ),
    ).not.toBeNull();
    for (const bad of ['origin', 'rp', 'uv', 'challenge']) {
      const a = await keys.options('login');
      expect(
        await keys.verify(
          a.id,
          device.assert(
            bad === 'challenge' ? 'wrong' : a.options.challenge,
            1,
            bad === 'origin' ? 'https://evil.test' : 'https://domains.domains',
            bad !== 'uv',
            bad === 'rp' ? 'evil.test' : 'domains.domains',
          ),
        ),
      ).toBeNull();
    }
    let a = await keys.options('login');
    expect(
      await keys.verify(a.id, device.assert(a.options.challenge, 3)),
    ).not.toBeNull();
    a = await keys.options('login');
    expect(
      await keys.verify(a.id, device.assert(a.options.challenge, 2)),
    ).toBeNull();
  });
  it('requires the original user/session and fresh existing passkey for enrollment/removal after enrollment', async () => {
    const { accounts, user, token } = await owner(),
      keys = new Passkeys(env),
      device = authenticator(),
      r = await keys.options(
        'register',
        (await accounts.session(token)) ?? user,
        token,
      );
    expect(
      await keys.verify(
        r.id,
        device.register(r.options.challenge),
        { ...user, id: 'someone-else' },
        token,
      ),
    ).toBeNull();
    const enrolled = (await keys.verify(
      r.id,
      device.register(r.options.challenge),
      user,
      token,
    ))!;
    const current = (await accounts.session(enrolled))!;
    expect(await keys.fresh(current)).toBe(true);
    const passwordSession = (await accounts.newSession(
        (await accounts.login(user.email, password))!,
      ))!,
      weak = (await accounts.session(passwordSession))!;
    expect(await keys.fresh(weak)).toBe(false);
    await expect(
      keys.options('register', weak, passwordSession),
    ).rejects.toThrow();
    expect(await keys.remove(weak, device.id, passwordSession)).toBe(false);
    const auth = new EmailAuth(env);
    await auth.issue(user.email, '/account', weak, passwordSession);
    const p = delivered();
    expect(
      await auth.consume(p.id, p.code, false, false, passwordSession),
    ).toBeNull();
    expect(await keys.remove(current, device.id, enrolled)).toBe(true);
    expect(await accounts.session(passwordSession)).toBeNull();
  });
  it('rejects enrollment if its session is revoked or expires, and expires login challenges', async () => {
    const { accounts, user, token } = await owner(),
      keys = new Passkeys(env),
      device = authenticator(),
      r = await keys.options(
        'register',
        (await accounts.session(token)) ?? user,
        token,
      );
    await accounts.logout(token);
    expect(
      await keys.verify(
        r.id,
        device.register(r.options.challenge),
        user,
        token,
      ),
    ).toBeNull();
    const a = await keys.options('login');
    await db.prepare('UPDATE webauthn_challenges SET expires_at=0').run();
    expect(
      await keys.verify(a.id, device.assert(a.options.challenge, 1)),
    ).toBeNull();
  });
  it('blocks stale browser access to credentials, backups and mutations before forwarding', async () => {
    const { token } = await owner();
    await db.prepare('UPDATE sessions SET authenticated_at=0').run();
    for (const name of [
      'getRegistrarCredentials',
      '%67etRegistrarCredentials',
      '%65xportData',
      'getProxySettings',
      'saveRegistrarCredentials',
      'exportData',
      'importData',
      'applyDomainOp',
      'startBulk',
      'stepBulk',
      '%73tepBulk',
      'getBulkJob',
      '%67etBulkJob',
      'deleteDomains',
      '%64eleteDomains',
    ]) {
      const response = await gateway.fetch(
        new Request(`https://domains.domains/w/${ids[0]}/api/${name}`, {
          method: 'POST',
          headers: {
            Cookie: cookie(token),
            Origin: 'https://domains.domains',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({
            args:
              name === 'applyDomainOp' || name === 'startBulk'
                ? [name === 'startBulk' ? [] : {}, { kind: 'privacy' }]
                : [],
          }),
        }),
        env,
      );
      expect(response.status, name).toBe(428);
    }
    expect(
      (
        await gateway.fetch(
          new Request('https://domains.domains/account/close', {
            headers: { Cookie: cookie(token) },
          }),
          env,
        )
      ).status,
    ).toBe(303);
  });

  it.each([
    'exportData/',
    'exportData%2F',
    'exportData%252F',
    'getBulkJob/',
    'deleteDomains%2f',
    'stepBulk//',
    'exportData%ZZ',
  ])(
    'rejects the noncanonical API method %s before forwarding',
    async (name) => {
      const { token } = await owner();
      const forwarded = vi.fn(async () =>
        Response.json({ result: 'must not execute' }),
      );
      env.WORKSPACE_0 = { fetch: forwarded } as unknown as Fetcher;
      for (const authenticatedAt of [Date.now(), 0]) {
        await db
          .prepare('UPDATE sessions SET authenticated_at=?')
          .bind(authenticatedAt)
          .run();
        const r = await gateway.fetch(
          new Request(`https://domains.domains/w/${ids[0]}/api/${name}`, {
            method: 'POST',
            headers: {
              Cookie: cookie(token),
              Origin: 'https://domains.domains',
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({ args: [] }),
          }),
          env,
        );
        expect(r.status).toBe(400);
      }
      expect(forwarded).not.toHaveBeenCalled();
    },
  );
});

it('keeps private AI setup across email switching and renewed sign-in', async () => {
  const destination = '/account/mcp?import=1';
  const origin = 'https://domains.domains';
  await post('/auth/email/request', {
    email: 'new-switch@example.test',
    next: destination,
  });
  const { url, id, code } = delivered();
  const switchLink =
    'href="/login?next=' + encodeURIComponent(destination) + '"';
  expect(await (await gateway.fetch(new Request(url), env)).text()).toContain(
    switchLink,
  );
  expect(url.searchParams.get('next')).toBe(destination);
  const staleUrl = new URL(url);
  staleUrl.searchParams.set('token', 'invalid');
  const staleLink = await gateway.fetch(new Request(staleUrl), env);
  expect(await staleLink.text()).toContain(
    'href="/auth/email/retry?next=' + encodeURIComponent(destination) + '"',
  );
  const terms = await post('/auth/email/confirm', { id, code });
  expect(await terms.text()).toContain(switchLink);
  const expired = await post('/auth/email/confirm', {
    id,
    token: 'invalid',
    next: destination,
  });
  expect(await expired.text()).toContain(
    'href="/auth/email/retry?next=' + encodeURIComponent(destination) + '"',
  );
  const reauth = await gateway.fetch(
    new Request(
      origin + '/account/reauth?next=' + encodeURIComponent(destination),
    ),
    env,
  );
  expect(reauth.headers.get('Location')).toBe(
    '/login?next=' + encodeURIComponent(destination),
  );
});

it('gives browser users a recovery path on expired consent and preserves JSON for protocol clients', async () => {
  const { token } = await owner();
  const url = 'https://domains.domains/oauth/consent?id=' + 'c'.repeat(64);
  const read = (Accept: string) =>
    gateway.fetch(
      new Request(url, { headers: { Accept, Cookie: cookie(token) } }),
      env,
    );
  const browser = await read('text/html');
  expect(browser.status).toBe(400);
  expect(await browser.text()).toContain('href="/account/mcp"');
  const protocol = await read('application/json');
  expect(await protocol.json()).toMatchObject({ error: 'invalid_request' });
});

it('resumes portfolio MCP setup after sign-in in the owner’s workspace', async () => {
  const origin = 'https://domains.domains';
  const anonymous = await gateway.fetch(
    new Request(origin + '/account/mcp'),
    env,
  );
  expect(anonymous.status).toBe(303);
  expect(anonymous.headers.get('Location')).toBe(
    '/login?next=%2Faccount%2Fmcp',
  );
  const { token, user } = await owner();
  const authenticated = (path: string) =>
    gateway.fetch(
      new Request(origin + path, { headers: { Cookie: cookie(token) } }),
      env,
    );
  expect(
    (await authenticated(anonymous.headers.get('Location')!)).headers.get(
      'Location',
    ),
  ).toBe('/account/mcp');
  expect((await authenticated('/account/mcp')).headers.get('Location')).toBe(
    '/w/' + user.workspace_id + '/#/settings?tab=mcp',
  );
});

it('resumes a readiness repair in the product with the scanned domain after sign-in', async () => {
  const origin = 'https://domains.domains';
  const path = '/account/setup/agent-ready?domain=example.com&task=discovery';
  const anonymous = await gateway.fetch(new Request(origin + path), env);
  expect(anonymous.status).toBe(303);
  const login = anonymous.headers.get('Location')!;
  expect(new URL(login, origin).searchParams.get('next')).toBe(path);
  const { token, user } = await owner();
  const authenticated = (at: string, init?: RequestInit) =>
    gateway.fetch(
      new Request(origin + at, {
        ...init,
        headers: { Cookie: cookie(token), ...init?.headers },
      }),
      env,
    );
  expect((await authenticated(login)).headers.get('Location')).toBe(path);
  const setup = await authenticated(path);
  expect(setup.status).toBe(200);
  const markup = await setup.text();
  expect(markup).toContain('Build your sitemap');
  expect(markup).toContain('https://example.com/');
  expect(markup).toContain('/w/' + user.workspace_id + '/');
  const file = await authenticated('/account/setup/agent-ready/sitemap', {
    method: 'POST',
    headers: { Origin: origin },
    body: new URLSearchParams({
      site: 'https://example.com',
      urls: 'https://example.com/',
    }),
  });
  expect(file.status).toBe(200);
  expect(file.headers.get('Content-Disposition')).toContain('sitemap.xml');
  expect(await file.text()).toContain('<loc>https://example.com/</loc>');

  expect(markup).toContain('Verify published sitemap');
  const verifyPath = '/account/setup/agent-ready/sitemap/verify';
  const pages = {
    site: 'https://example.com',
    urls: 'https://example.com/\nhttps://example.com/guide',
  };
  expect((await post(verifyPath, pages)).status).toBe(401);
  expect(
    (await post(verifyPath, pages, token, 'https://example.com')).status,
  ).toBe(403);
  const upstream = vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (input, init) => {
      expect(input).toBe('https://scan.domains.domains/api/readiness/sitemap');
      expect(init?.body).toEqual(new URLSearchParams(pages));
      expect(init?.headers).toBeUndefined();
      return Response.json({
        status: 'incomplete',
        missing: ['https://example.com/guide'],
      });
    });
  try {
    const checked = await post(verifyPath, pages, token);
    expect(checked.status).toBe(200);
    const result = await checked.text();
    expect(result).toContain('Some pages are missing');
    expect(result).toContain('<li>https://example.com/guide</li>');
    expect(result).toContain('https://example.com/sitemap.xml');
    upstream.mockResolvedValueOnce(
      Response.json({ status: 'verified', missing: [] }),
    );
    expect(await (await post(verifyPath, pages, token)).text()).toContain(
      'Sitemap verified',
    );
  } finally {
    upstream.mockRestore();
  }

  const add = await authenticated(
    '/account/setup/agent-ready?domain=example.com&task=add',
  );
  expect(await add.text()).toContain(
    'name="domain" type="text" value="example.com"',
  );
  expect(
    (
      await authenticated(
        '/account/setup/agent-ready?domain=example.com&task=other',
      )
    ).status,
  ).toBe(400);
});

it('carries the sale setup domain through login and points the draft action to the signed-in workspace', async () => {
  const origin = 'https://domains.domains';
  const path = '/account/setup/agent-ready?domain=example.com&task=sale';
  const anonymous = await gateway.fetch(new Request(origin + path), env);
  expect(anonymous.status).toBe(303);
  const login = anonymous.headers.get('Location')!;
  expect(new URL(login, origin).searchParams.get('next')).toBe(path);
  const { token, user } = await owner();
  const authenticated = (at: string) =>
    gateway.fetch(
      new Request(origin + at, { headers: { Cookie: cookie(token) } }),
      env,
    );
  expect((await authenticated(login)).headers.get('Location')).toBe(path);
  const setup = await authenticated(path);
  expect(setup.status).toBe(200);
  const html = await setup.text();
  expect(html).toContain('data-domain="example.com"');
  expect(html).toContain(
    'data-endpoint="/w/' + user.workspace_id + '/sales/listings"',
  );
  expect(html).toContain('Open or create Sales draft');
  expect(html).toContain('Build a for-sale DNS record');
  expect(html).toContain('_for-sale.example.com');
  const script = await authenticated('/account/setup/agent-ready/sale.js');
  expect(script.status).toBe(200);
  expect(script.headers.get('Content-Type')).toContain('text/javascript');
});

it('records a real verified signup and claim, and wakes the queue from each request', async () => {
  const clock = vi
    .spyOn(Date, 'now')
    .mockReturnValue(Date.parse('2026-12-06T05:00:00Z'));
  try {
    await db.exec('INSERT INTO ops_telegram_settings(id) VALUES(1)');
    const pending: Promise<unknown>[] = [];
    const pushed: string[] = [];
    env.OPS_TELEGRAM_QUEUE = {
      sendBatch: async (batch: { body: { id: string } }[]) => {
        pushed.push(...batch.map((x) => x.body.id));
      },
    } as Queue<{ id: string }>;
    const origin = 'https://domains.domains',
      path = '/summit/redeem/flyer';
    expect(
      (
        await post('/auth/email/request', {
          email: 'ops-route-fixture@example.test',
          next: path,
        })
      ).status,
    ).toBe(202);
    const { id, code } = delivered();
    const request = (
      route: string,
      body: Record<string, string>,
      session = '',
    ) =>
      gateway.fetch(
        Object.assign(
          new Request(origin + route, {
            method: 'POST',
            headers: {
              Origin: origin,
              'Content-Type': 'application/x-www-form-urlencoded',
              Cookie: session,
            },
            body: new URLSearchParams(body),
          }),
          { cf: { country: 'TH' } },
        ),
        env,
        {
          waitUntil: (p: Promise<unknown>) => pending.push(p),
        } as ExecutionContext,
      );
    const confirmed = await request('/auth/email/confirm', {
      id,
      code,
      accept: 'yes',
      legalVersion,
    });
    expect(confirmed.status).toBe(303);
    await Promise.all(pending);
    expect(pushed.some((k) => k.startsWith('signup:'))).toBe(true);
    expect(
      await db
        .prepare("SELECT detail FROM ops_telegram_events WHERE kind='signup'")
        .first('detail'),
    ).toBe('TH');
    // Let the signup get its private receipt before the subsequent offer click.
    env.OPS_TELEGRAM_CHAT = '42';
    env.OPS_TELEGRAM_TOKEN = 'fixture';
    vi.stubGlobal(
      'fetch',
      vi.fn().mockResolvedValue(
        Response.json({
          ok: true,
          result: { message_id: 9, chat: { id: 42, type: 'private' } },
        }),
      ),
    );
    const ack = vi.fn();
    await consumeOps(
      {
        messages: [{ body: { id: pushed[0] }, ack, retry: vi.fn() }],
      } as unknown as MessageBatch<unknown>,
      env,
    );
    expect(ack).toHaveBeenCalledOnce();
    const userCookie = confirmed.headers.get('Set-Cookie')!.split(';')[0];
    const claimed = await request(path, {}, userCookie);
    expect(claimed.status).toBe(303);
    await Promise.all(pending);
    expect(pushed.some((k) => k.startsWith('claim:'))).toBe(true);
    expect(
      await db
        .prepare("SELECT detail FROM ops_telegram_events WHERE kind='claim'")
        .first('detail'),
    ).toBe('flyer');
  } finally {
    clock.mockRestore();
    await db.exec('DELETE FROM ops_telegram_settings');
  }
});

describe('transaction-bound owner approval', () => {
  const target = {
    registrar: 'porkbun',
    accountId: 'primary',
    domainName: 'fixture.com',
  };
  const renewal = {
    kind: 'renew',
    years: 1,
    currency: 'USD',
    maxPriceMinor: 1500,
    operationId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  };
  const api = '/w/' + ids[0] + '/api/';
  const outgoing = vi.fn<(request: Request) => Promise<Response>>(async () =>
    Response.json({ result: 'mocked' }),
  );
  beforeEach(() => {
    outgoing.mockClear();
    Object.assign(env, {
      GATEWAY_KEYS: JSON.stringify({ [ids[0]]: 'local-only'.repeat(5) }),
      WORKSPACE_0: { fetch: outgoing },
    });
  });
  const request = (token: string, path: string, body: unknown, id?: string) =>
    gateway.fetch(
      new Request(env.CANONICAL_ORIGIN + path, {
        method: 'POST',
        headers: {
          Origin: env.CANONICAL_ORIGIN,
          Cookie: cookie(token),
          'Content-Type': 'application/json',
          ...(id ? { 'X-Owner-Transaction': id } : {}),
        },
        body: JSON.stringify(body),
      }),
      env,
    );
  const renew = (token: string, id?: string, op = renewal, account = target) =>
    request(token, api + 'applyDomainOp', { args: [account, op] }, id);
  const propose = async (token: string) => {
    const result = await renew(token);
    expect(result.status).toBe(428);
    const { transaction } = (await result.json()) as {
      transaction: {
        id: string;
        summary: string;
        passkey: boolean;
        password: boolean;
      };
    };
    expect(transaction.summary).toContain('fixture.com');
    expect(transaction.summary).toContain('USD 15.00');
    return transaction;
  };
  it('requires a separate password even with a fresh session and atomically spends approval once', async () => {
    const { token } = await owner();
    const { id } = await propose(token);
    expect((await renew(token, id)).status).toBe(403);
    const path = '/account/transactions/' + id + '/approve';
    expect(
      (await request(token, path, { method: 'password', password: 'wrong' }))
        .status,
    ).toBe(403);
    expect(
      (await request(token, path, { method: 'password', password })).status,
    ).toBe(200);
    for (const op of [
      { ...renewal, maxPriceMinor: 1501 },
      { ...renewal, operationId: crypto.randomUUID() },
    ])
      expect((await renew(token, id, op)).status).toBe(403);
    for (const account of [
      { ...target, domainName: 'other.com' },
      { ...target, accountId: 'other' },
    ])
      expect((await renew(token, id, renewal, account)).status).toBe(403);
    expect(outgoing).not.toHaveBeenCalled();
    const raced = await Promise.all([renew(token, id), renew(token, id)]);
    expect(raced.map((r) => r.status).sort()).toEqual([200, 403]);
    expect(outgoing).toHaveBeenCalledTimes(1);
    expect(new URL(outgoing.mock.calls[0][0].url).pathname).toBe(
      '/api/owner-transaction',
    );
    expect(outgoing.mock.calls[0][0].headers.has('x-owner-transaction')).toBe(
      false,
    );
  });
  it('rejects unsupported spend and direct synthetic dispatch, challenges DNS, unlock, transfer, code and publication', async () => {
    const { token } = await owner();
    for (const op of [
      { ...renewal, years: 2 },
      { ...renewal, currency: 'EUR' },
      { ...renewal, maxPriceMinor: 0 },
    ])
      expect((await renew(token, undefined, op)).status).toBe(403);
    expect(
      (await request(token, api + 'startBulk', { args: [[target], renewal] }))
        .status,
    ).toBe(403);
    expect(
      (
        await request(token, api + 'ownerTransaction', {
          args: [target, renewal],
        })
      ).status,
    ).toBe(403);
    for (const kind of [
      'nameservers',
      'txtRecords',
      'authCode',
      'approveTransfer',
      'lock',
    ])
      expect(
        (
          await request(token, api + 'applyDomainOp', {
            args: [target, { kind, locked: false }],
          })
        ).status,
      ).toBe(428);
    expect(
      (
        await request(token, api + 'writeMarketListings', {
          args: ['market', [{ name: 'fixture.com' }]],
        })
      ).status,
    ).toBe(428);
    expect(outgoing).not.toHaveBeenCalled();
    expect(
      (
        await request(token, api + 'applyDomainOp', {
          args: [target, { kind: 'privacy', enabled: true }],
        })
      ).status,
    ).toBe(200);
  });

  async function approve(token: string, response: Response) {
    expect(response.status).toBe(428);
    const { transaction } = (await response.json()) as {
      transaction: { id: string; summary: string };
    };
    expect(
      (
        await request(
          token,
          '/account/transactions/' + transaction.id + '/approve',
          { method: 'password', password },
        )
      ).status,
    ).toBe(200);
    return transaction;
  }
  it('requires a one-time confirmation of the exact native Dynadot setup scope before forwarding', async () => {
    const { token } = await owner();
    const scope = {
      workspace: ids[0],
      accountId: 'dns-account',
      domain: 'fixture.example',
      requestId: crypto.randomUUID(),
      expiresAt: Date.now() + 3600_000,
    };
    const path = '/w/' + ids[0] + '/sales/lander/dns-setup';
    env.DYNDNS_SETUP_FIXTURE = JSON.stringify(scope);
    outgoing.mockResolvedValueOnce(
      Response.json({
        domain: scope.domain,
        scope,
        requestId: scope.requestId,
        reconciliation: false,
      }),
    );
    const page = await gateway.fetch(
      new Request(env.CANONICAL_ORIGIN + path, {
        headers: { Cookie: cookie(token) },
      }),
      env,
    );
    const html = await page.text();
    expect(html).toContain('data-owner-transaction');
    expect(html).toContain('/auth/browser.js');
    expect(page.headers.get('content-security-policy')).toContain(
      "script-src 'self'; connect-src 'self'",
    );
    outgoing.mockClear();
    const submit = (id?: string, unused = 'on') =>
      gateway.fetch(
        new Request(env.CANONICAL_ORIGIN + path, {
          method: 'POST',
          headers: {
            Origin: env.CANONICAL_ORIGIN,
            Cookie: cookie(token),
            ...(id ? { 'X-Owner-Transaction': id } : {}),
          },
          body: new URLSearchParams({ requestId: scope.requestId, unused }),
        }),
        env,
      );
    const proposal = await approve(token, await submit());
    expect(proposal.summary).toContain(scope.domain);
    expect(proposal.summary).toContain(scope.accountId);
    expect((await submit(proposal.id, 'off')).status).toBe(403);
    env.DYNDNS_SETUP_FIXTURE = JSON.stringify({
      ...scope,
      domain: 'substituted.example',
    });
    expect((await submit(proposal.id)).status).toBe(403);
    expect(outgoing).not.toHaveBeenCalled();
    env.DYNDNS_SETUP_FIXTURE = JSON.stringify(scope);
    outgoing.mockResolvedValueOnce(
      Response.json({
        domain: scope.domain,
        state: 'configured',
        receipt: 'dns-setup:' + scope.requestId,
      }),
    );
    const result = await submit(proposal.id);
    expect(result.status).toBe(200);
    expect(await result.text()).toContain('Dynadot DNS configured');
    expect((await submit(proposal.id)).status).toBe(403);
    expect(outgoing).toHaveBeenCalledOnce();
    expect(await outgoing.mock.calls[0][0].json()).toEqual({
      requestId: scope.requestId,
      unused: true,
      expectedScope: scope,
    });
  });
  it('binds combined publication to the trusted review and rejects a changed manifest or request key', async () => {
    const { token } = await owner();
    const id = crypto.randomUUID(),
      requestKey = crypto.randomUUID();
    const path = '/w/' + ids[0] + '/publishing/change-sets/' + id + '/commit';
    const manifest = {
      id,
      request: {
        requestKey,
        draftRevision: crypto.randomUUID(),
        operation: {
          kind: 'publish',
          domains: ['publish.example'],
          sales: [],
          collectionIds: [],
          catalogue: true,
          shopListingIds: [],
        },
      },
      afterHash: 'a'.repeat(64),
      salesReviewId: null,
      expiresAt: Date.now() + 600_000,
    };
    const writes: string[] = [];
    outgoing.mockImplementation(async (r) => {
      if (
        r.method === 'GET' &&
        new URL(r.url).pathname.endsWith('/' + id + '/approval')
      )
        return Response.json(manifest);
      writes.push(r.method);
      return Response.json({ id, requestKey });
    });
    try {
      const proposal = await approve(
        token,
        await request(token, path, { requestKey }),
      );
      expect(proposal.summary).toContain('publish.example');
      expect(
        (
          await request(
            token,
            path,
            { requestKey: crypto.randomUUID() },
            proposal.id,
          )
        ).status,
      ).toBe(403);
      manifest.afterHash = 'b'.repeat(64);
      expect(
        (await request(token, path, { requestKey }, proposal.id)).status,
      ).toBe(403);
      expect(writes).toEqual([]);
      manifest.afterHash = 'a'.repeat(64);
      expect(
        (await request(token, path, { requestKey }, proposal.id)).status,
      ).toBe(200);
      expect(
        (await request(token, path, { requestKey }, proposal.id)).status,
      ).toBe(403);
      expect(writes).toEqual(['POST']);
    } finally {
      outgoing.mockReset();
    }
  });
  it('rejects encoded mutation route literals before owner admission', async () => {
    const { token } = await owner();
    for (const path of [
      '/publishing/%70ublish',
      '/%70ublishing/publish',
      '/sales/%70ublications',
      '/sales/jobs/' + ids[0] + '/%61pprove',
      '/%61pi/applyDomainOp',
    ]) {
      expect(
        (
          await request(token, '/w/' + ids[0] + path, {
            revision: crypto.randomUUID(),
          })
        ).status,
        path,
      ).toBe(403);
    }
    expect(outgoing).not.toHaveBeenCalled();
  });
  it('requires revision-bound approval for the legacy publishing route', async () => {
    const { token } = await owner();
    const path = '/w/' + ids[0] + '/publishing/publish',
      revision = crypto.randomUUID();
    const { id } = await approve(
      token,
      await request(token, path, { revision }),
    );
    expect(
      (await request(token, path, { revision: crypto.randomUUID() }, id))
        .status,
    ).toBe(403);
    expect((await request(token, path, { revision }, id)).status).toBe(200);
    expect((await request(token, path, { revision }, id)).status).toBe(403);
    expect(outgoing).toHaveBeenCalledOnce();
  });
  it('binds one-time email proof to the original operation and rotated session', async () => {
    const { token } = await owner();
    const { id } = await propose(token);
    const path = '/account/transactions/' + id;
    expect(
      (await request(token, path + '/challenge', { method: 'email' })).status,
    ).toBe(200);
    const proof = delivered();
    const result = await request(token, path + '/approve', {
      method: 'email',
      id: proof.id,
      code: proof.code,
    });
    expect(result.status).toBe(200);
    const rotated = result.headers
      .get('set-cookie')!
      .split(';')[0]
      .split('=')[1];
    expect((await renew(token, id)).status).toBe(401);
    expect((await renew(rotated, id)).status).toBe(200);
  });
  it('requires a transaction-specific passkey assertion after enrollment', async () => {
    const { token, user } = await owner();
    const keys = new Passkeys(env),
      device = authenticator();
    const setup = await keys.options('register', user, token);
    const session = (await keys.verify(
      setup.id,
      device.register(setup.options.challenge),
      user,
      token,
    ))!;
    const { id, passkey } = await propose(session);
    expect(passkey).toBe(true);
    const path = '/account/transactions/' + id;
    expect(
      (
        await request(session, path + '/approve', {
          method: 'password',
          password,
        })
      ).status,
    ).toBe(403);
    const challenge = (await (
      await request(session, path + '/challenge', { method: 'passkey' })
    ).json()) as { id: string; options: { challenge: string } };
    const other = await propose(session);
    const proof = {
      method: 'passkey',
      id: challenge.id,
      response: device.assert(challenge.options.challenge, 1),
    };
    expect(
      (
        await request(
          session,
          '/account/transactions/' + other.id + '/approve',
          proof,
        )
      ).status,
    ).toBe(403);
    const result = await request(session, path + '/approve', proof);
    expect(result.status).toBe(200);
    const rotated = result.headers
      .get('set-cookie')!
      .split(';')[0]
      .split('=')[1];
    expect((await renew(rotated, id)).status).toBe(200);
  });
});
describe('mobile Ask identity confirmation', () => {
  const next = '/oauth/consent?id=' + 'a'.repeat(64);
  it('keeps the pending consent when switching from password to email', async () => {
    const login = await gateway.fetch(
      new Request(
        env.CANONICAL_ORIGIN +
          '/login/password?next=' +
          encodeURIComponent(next),
      ),
      env,
    );
    const html = await login.text();
    expect(html).toContain(
      'href="/login?next=' + encodeURIComponent(next) + '"',
    );
    const failed = await post('/session/login', {
      email: 'owner@example.test',
      password: 'incorrect',
      next,
    });
    expect(await failed.text()).toContain(
      'href="/login?next=' + encodeURIComponent(next) + '"',
    );
  });
  it.each(['email', 'password', 'passkey'])(
    'keeps verified phone permissions, alerts and original expiry on %s step-up, but not logout',
    async (method) => {
      env.MOBILE_ENABLED = 'true';
      const { accounts, user, token } = await owner();
      const keys = new Passkeys(env),
        auth = authenticator();
      let previous = token;
      if (method === 'passkey') {
        const reg = await keys.options('register', user, token);
        previous = (await keys.verify(
          reg.id,
          auth.register(reg.options.challenge),
          user,
          token,
        ))!;
      }
      const hash = await tokenHash(previous),
        expires = Date.now() + 300000;
      await db
        .prepare('UPDATE sessions SET authenticated_at=1 WHERE token_hash=?')
        .bind(hash)
        .run();
      const phone = await tokenHash('controlled-device');
      await db
        .prepare(
          "INSERT INTO mobile_devices(id,session_hash,token_hash,expires,preferences,push_token,setup_access,inbox_access) VALUES ('phone',?,?,?,?,'apns:fixture',1,1)",
        )
        .bind(hash, phone, expires, JSON.stringify({ renewals: true }))
        .run();
      await db
        .prepare(
          "INSERT INTO mobile_devices(id,session_hash,expires) VALUES ('unfinished',?,?)",
        )
        .bind(hash, expires)
        .run();
      let fresh: string;
      if (method === 'passkey') {
        const stale = (await accounts.session(previous))!;
        const challenge = await keys.options('reauth', stale, previous, next);
        fresh = (await keys.verify(
          challenge.id,
          auth.assert(challenge.options.challenge, 1),
          stale,
          previous,
        ))!;
      } else {
        let response;
        if (method === 'password')
          response = await post(
            '/auth/password/confirm',
            { password, next },
            previous,
          );
        else {
          const issued = await post(
            '/auth/email/request',
            { intent: 'reauth', next },
            previous,
          );
          expect(issued.status).toBe(202);
          const proof = delivered();
          response = await post(
            '/auth/email/confirm',
            { id: proof.id, code: proof.code, next },
            previous,
          );
        }
        expect(response.headers.get('location')).toBe(next);
        fresh = response.headers
          .get('set-cookie')!
          .match(/__Host-dd_session=([a-f0-9]{64})/)![1];
      }
      expect(await accounts.session(previous)).toBeNull();
      expect((await accounts.session(fresh))?.id).toBe(user.id);
      const row = await db
        .prepare(
          'SELECT session_hash,expires,setup_access,inbox_access,push_token,preferences FROM mobile_devices WHERE token_hash=?',
        )
        .bind(phone)
        .first();
      expect(row).toEqual({
        session_hash: await tokenHash(fresh),
        expires,
        setup_access: 1,
        inbox_access: 1,
        push_token: 'apns:fixture',
        preferences: JSON.stringify({ renewals: true }),
      });
      expect(
        await db
          .prepare(
            "SELECT count(*) n FROM mobile_devices WHERE id='unfinished'",
          )
          .first('n'),
      ).toBe(0);
      await accounts.logout(fresh);
      expect(
        await db.prepare('SELECT count(*) n FROM mobile_devices').first('n'),
      ).toBe(0);
    },
  );
});
it.each(['approve', 'deny'])(
  'returns %s to the native Ask callback after a real stale-session email confirmation',
  async (decision) => {
    const { token, accounts } = await owner();
    const origin = env.CANONICAL_ORIGIN;
    env.MOBILE_ENABLED = 'true';
    env.GATEWAY_KEYS = JSON.stringify({
      [ids[0]]: 'test-gateway-key'.repeat(3),
    });
    Object.assign(env, {
      WORKSPACE_0: {
        fetch: async () => Response.json({ result: { mcpEnabled: true } }),
      },
    });
    const get = (path: string, session?: string) =>
      gateway.fetch(
        new Request(new URL(path, origin), {
          headers: {
            Accept: 'text/html',
            ...(session ? { Cookie: cookie(session) } : {}),
          },
        }),
        env,
      );
    const redirect_uri = origin + '/mobile/v1/mcp-return',
      resource = origin + '/mcp',
      state = '9'.repeat(64),
      verifier = 'd'.repeat(64);
    const registered = await gateway.fetch(
      new Request(origin + '/register', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          client_name: 'Domains · Ask',
          redirect_uris: [redirect_uri],
          token_endpoint_auth_method: 'none',
        }),
      }),
      env,
    );
    expect(registered.status).toBe(201);
    const { client_id } = (await registered.json()) as { client_id: string };
    const auth = await get(
      '/authorize?' +
        new URLSearchParams({
          client_id,
          redirect_uri,
          resource,
          scope: 'portfolio:read',
          response_type: 'code',
          state,
          code_challenge: b64(hash(verifier)),
          code_challenge_method: 'S256',
        }),
    );
    expect(auth.status).toBe(303);
    const next = auth.headers.get('location')!;
    expect(next).toMatch(/^\/oauth\/consent\?id=[a-f0-9]{64}$/);
    const noCookie = await get(next);
    const login = await get(noCookie.headers.get('location')!);
    expect(await login.text()).toContain('Connect Ask');
    await db
      .prepare('UPDATE sessions SET authenticated_at=1 WHERE user_id=?')
      .bind('owner-id')
      .run();
    const expired = await get(next, token);
    const path = expired.headers.get('location')!;
    expect(path).toBe('/account/reauth?next=' + encodeURIComponent(next));
    const identity = await (await get(path, token)).text();
    expect(identity).toContain('Connect Ask');
    expect(identity).not.toContain('Back to your portfolio');
    expect(identity).toContain('name="next" value="' + next + '"');
    const codePage = await post(
      '/auth/email/request',
      { intent: 'reauth', next },
      token,
    );
    expect(await codePage.text()).toContain('Continue to Ask');
    const proof = delivered();
    const reply = await post(
      '/auth/email/confirm',
      { id: proof.id, code: proof.code, next },
      token,
    );
    expect(reply.headers.get('location')).toBe(next);
    const renewed = reply.headers
      .get('set-cookie')!
      .match(/__Host-dd_session=([a-f0-9]{64})/)![1];
    expect(await accounts.session(token)).toBeNull();
    const consent = await (await get(next, renewed)).text();
    expect(consent).toContain('Allow and return to Domains');
    const csrf = consent.match(/name="csrf" value="([a-f0-9]+)"/)![1];
    const result = await post(
      '/oauth/consent',
      { decision, id: next.split('=')[1], csrf },
      renewed,
    );
    expect(result.status).toBe(303);
    const back = await get(result.headers.get('location')!, renewed);
    const url = new URL(back.headers.get('location')!);
    expect(url.href.split('?')[0]).toBe('domains.domains.mobile://complete');
    expect(url.searchParams.get('state')).toBe(state);
    if (decision === 'deny') {
      expect(url.searchParams.get('cancel')).toBe('1');
      expect(url.searchParams.has('code')).toBe(false);
    } else {
      const exchange = await post('/token', {
        client_id,
        code: url.searchParams.get('code')!,
        code_verifier: verifier,
        redirect_uri,
        resource,
        grant_type: 'authorization_code',
      });
      expect(await exchange.json()).toMatchObject({ scope: 'portfolio:read' });
    }
  },
  20000,
);
