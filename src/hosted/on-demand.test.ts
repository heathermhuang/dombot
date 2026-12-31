import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import { readFileSync, readdirSync } from 'node:fs';
import { build } from 'esbuild';
import { launchReferralBrowser } from '../../scripts/referral-browser-qualification.mjs';
import gateway from './gateway';
import { EmailAuth } from './email-auth';
import { Accounts } from './accounts';
import { drainSetupReminders } from './setup-reminders';
import { legalVersion } from './legal';
import { monitorDynadotSync } from './sync-monitor';
import {
  Registration,
  registrationIds,
  registrationReady,
} from './registration';
import {
  activateWorkspace,
  ON_DEMAND,
  type ProvisionReceipt,
} from './on-demand';
import { workspaceKey } from './workspaces';

let mf: Miniflare, db: D1Database, env: HostedEnv;
const messages: EmailMessageBuilder[] = [];
const hash = 'a'.repeat(64),
  key = 'b'.repeat(64);
const resources = new Map<string, ProvisionReceipt>();
const provision = vi.fn(async (workspace: string) => {
  if (!resources.has(workspace))
    resources.set(workspace, {
      workspace,
      databaseId: crypto.randomUUID(),
      gatewayKey: key,
      engine: 'test-engine',
      templateSha256: hash,
    });
  return resources.get(workspace)!;
});
beforeAll(async () => {
  // Cloudflare injects the auth module into tenant HTML. The Node fixture
  // serves a static heading without a head element or a browser auth client.
  vi.stubGlobal(
    'HTMLRewriter',
    class {
      on() {
        return this;
      }
      transform(response: Response) {
        return response;
      }
    },
  );
  const NativeRequest = globalThis.Request;
  vi.stubGlobal(
    'Request',
    class extends NativeRequest {
      constructor(
        input: ConstructorParameters<typeof NativeRequest>[0],
        init?: RequestInit,
      ) {
        super(input, { ...init, duplex: 'half' } as RequestInit);
      }
    },
  );
  mf = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      modules: true,
      script: 'export default {fetch(){return new Response("ok")}}',
      d1Databases: { DB: 'on-demand-tests' },
    }),
  );
  db = (await mf.getD1Database('DB')) as unknown as D1Database;
  for (const file of readdirSync('hosted/migrations')
    .filter((f) => f.endsWith('.sql'))
    .sort())
    await db.exec(
      readFileSync('hosted/migrations/' + file, 'utf8')
        .replace(/^--.*$/gm, '')
        .replace(/\n/g, ' '),
    );
});
afterAll(async () => {
  await mf?.dispose();
  vi.unstubAllGlobals();
});
beforeEach(async () => {
  // Each case gets fresh account state; unrelated schema remains intact.
  await db.exec(
    'DELETE FROM empty_portfolio_reminders; DELETE FROM sales_verified_recipients; DELETE FROM legal_acceptances; DELETE FROM email_signins; DELETE FROM sessions; DELETE FROM platform_workspaces; DELETE FROM pending_workspaces; DELETE FROM users; DELETE FROM workspaces; DELETE FROM email_budgets; DELETE FROM signup_proofs; DELETE FROM rate_limits;',
  );
  resources.clear();
  messages.length = 0;
  provision.mockClear();
  env = {
    CONTROL_DB: db,
    AUTH_PEPPER: 'on-demand-test-pepper'.repeat(3),
    WORKSPACES: '[]',
    GATEWAY_KEYS: '{}',
    PLATFORM_ENABLED: 'true',
    DISPATCHER: { get: () => ({ fetch: async () => new Response('tenant') }) },
    ON_DEMAND_ENABLED: 'true',
    ON_DEMAND_TEMPLATE_SHA256: hash,
    ON_DEMAND_ACCOUNT_LIMIT: '500',
    PROVISIONER: { provision },
    PUBLIC_REGISTRATION_ENABLED: 'true',
    PUBLIC_SIGNUP_IDS: '',
    CANONICAL_ORIGIN: 'https://domains.domains',
    LEGAL_OPERATOR_NAME: 'Magic Crystal Limited',
    LEGAL_JURISDICTION: 'Hong Kong',
    EMAIL_FROM: 'accounts@mail.domains.domains',
    EMAIL_DELIVERY_VERIFIED: 'true',
    AUTH_EMAIL_DAILY_LIMIT: '1000',
    AUTH_EMAIL_MONTHLY_LIMIT: '10000',
    EMAIL: {
      send: async (message: EmailMessageBuilder) => {
        messages.push(message);
        return { messageId: 'local' };
      },
    },
  } as unknown as HostedEnv;
});
async function signup(email = 'new@example.test') {
  const auth = new EmailAuth(env);
  await auth.issue(email, '/app');
  const url = new URL(messages.at(-1)!.text!.match(/https:\/\/\S+/)![0]);
  const id = url.searchParams.get('id')!,
    proof = url.searchParams.get('token')!;
  const accepted = await auth.consume(id, proof, true, true);
  expect(accepted).not.toBeNull();
  const user = (await new Accounts(db, env.AUTH_PEPPER).session(
    accepted!.token,
  ))!;
  return { auth, id, proof, token: accepted!.token, user };
}
function request(
  path: string,
  token = '',
  reason?: string,
  origin = 'https://domains.domains',
) {
  return gateway.fetch(
    new Request('https://domains.domains' + path, {
      method: reason === undefined ? 'GET' : 'POST',
      headers: {
        Cookie: '__Host-dd_session=' + token,
        Origin: origin,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: reason === undefined ? undefined : new URLSearchParams({ reason }),
    }),
    env,
  );
}
const validImportBody = {
  args: [[{ line: 1, domain: 'working.io' }], { importId: 'test-import' }],
};
function submitImport(
  workspace: string,
  token: string,
  body: unknown = validImportBody,
  origin = 'https://domains.domains',
) {
  return gateway.fetch(
    new Request(`https://domains.domains/w/${workspace}/api/importDomains`, {
      method: 'POST',
      headers: {
        Cookie: '__Host-dd_session=' + token,
        Origin: origin,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }),
    env,
  );
}
describe('on-demand account lifecycle', () => {
  it('shows the configured hosted Namecheap IP before allocating a tenant', async () => {
    env.DOMBOT_MANAGED_PROXY_IP = '1.2.3.4';
    const session = await signup();
    const response = await request(
      `/w/${session.user.workspace_id}/`,
      session.token,
    );
    const html = await response.text();
    expect(html).toContain('Allowlist 1.2.3.4 in your Namecheap API settings');
    expect(html).toContain('value="1.2.3.4"');
    expect(provision).not.toHaveBeenCalled();
  });
  it('pauses new signup without hiding an existing unstarted portfolio', async () => {
    const s = await signup();
    env.ON_DEMAND_ENABLED = 'false';
    expect(registrationReady(env)).toBe(false);
    expect(registrationIds(env)).toEqual([]);
    env.SYNC_MONITOR_ENABLED = 'true';
    await monitorDynadotSync(env);
    expect(
      await db.prepare('SELECT count(*) n FROM sync_monitor_checks').first('n'),
    ).toBe(0);
    expect((await request(`/w/${s.user.workspace_id}/`, s.token)).status).toBe(
      200,
    );
    expect(provision).not.toHaveBeenCalled();
  });
  it('creates control identities without allocating a Worker, D1, key or registry slot; email proofs cannot replay', async () => {
    expect(registrationIds(env)).toEqual([ON_DEMAND]);
    const s = await signup();
    expect(
      await db.prepare('SELECT count(*) n FROM pending_workspaces').first('n'),
    ).toBe(1);
    expect(
      await db.prepare('SELECT count(*) n FROM platform_workspaces').first('n'),
    ).toBe(0);
    expect(provision).not.toHaveBeenCalled();
    expect(await s.auth.consume(s.id, s.proof, true, true)).toBeNull();
    expect(
      await db.prepare('SELECT count(*) n FROM workspaces').first('n'),
    ).toBe(1);
  });
  it('supports password signup without consuming a precreated reserve', async () => {
    const registration = new Registration(
      db,
      env.AUTH_PEPPER,
      registrationIds(env),
    );
    const proof = await registration.issue('password@example.test');
    const user = await registration.claim(proof!, 'strong-test-password-only');
    expect(user.workspace_id).toMatch(/^[a-f0-9-]{36}$/);
    expect(
      await db.prepare('SELECT count(*) n FROM pending_workspaces').first('n'),
    ).toBe(1);
    expect(provision).not.toHaveBeenCalled();
  });
  it('requires legal acceptance, keeps the proof usable, and fails closed on missing provisioning configuration', async () => {
    const auth = new EmailAuth(env);
    await auth.issue('terms@example.test', '/app');
    const url = new URL(messages[0].text!.match(/https:\/\/\S+/)![0]);
    await expect(
      auth.consume(
        url.searchParams.get('id')!,
        url.searchParams.get('token')!,
        true,
        false,
      ),
    ).rejects.toThrow('Accept the Terms');
    expect(await db.prepare('SELECT count(*) n FROM users').first('n')).toBe(0);
    for (const patch of [
      { PROVISIONER: undefined },
      { ON_DEMAND_TEMPLATE_SHA256: '' },
      { ON_DEMAND_ACCOUNT_LIMIT: 'invalid' },
    ])
      expect(registrationReady({ ...env, ...patch })).toBe(false);
  });
  it('offers private AI setup without allocating, then opens MCP settings once the import activates it', async () => {
    const { token, user } = await signup();
    const firstRun = await (
      await request('/w/' + user.workspace_id + '/', token)
    ).text();
    expect(firstRun).toContain('data-add-one-domain');
    expect(firstRun).toContain('src="/auth/import-start.js"');
    expect(firstRun).toContain('Choose your registrar');
    const entry = await request('/account/mcp', token);
    expect(entry.status).toBe(200);
    expect(await entry.text()).toContain('data-continue-mcp="true"');
    const csv = await request('/account/mcp?import=1', token);
    expect(await csv.text()).toContain(
      'data-first-import data-continue-mcp="true"',
    );
    expect(provision).not.toHaveBeenCalled();
    const result = await submitImport(user.workspace_id, token);
    expect(result.status).toBe(200);
    expect((await request('/account/mcp', token)).headers.get('Location')).toBe(
      '/w/' + user.workspace_id + '/#/settings?tab=mcp',
    );
  });
  it('does not allocate during repeated visits or another user’s request, and rejects forged setup mutations', async () => {
    const a = await signup(),
      b = await signup('other@example.test');
    const base = `/w/${a.user.workspace_id}/`;
    for (let i = 0; i < 3; i++) {
      const r = await request(base, a.token);
      expect(r.status).toBe(200);
      expect(await r.text()).toContain('Connect your first registrar');
    }
    expect((await request(base, b.token)).status).toBe(403);
    expect(
      (await request(base + 'start', a.token, 'registrar', 'https://evil.test'))
        .status,
    ).toBe(403);
    expect((await request(base + 'start', a.token, 'unknown')).status).toBe(
      400,
    );
    expect((await request(base + 'start', '', 'registrar')).status).toBe(401);
    const invalid = await gateway.fetch(
      new Request(
        `https://domains.domains/w/${a.user.workspace_id}/api/connectRegistrarAccount`,
        {
          method: 'POST',
          headers: {
            Cookie: '__Host-dd_session=' + a.token,
            Origin: 'https://domains.domains',
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ args: ['dynadot', {}] }),
        },
      ),
      env,
    );
    expect(invalid.status).toBe(400);
    expect(provision).not.toHaveBeenCalled();
  });
  it.each(['registrar', 'market'])(
    'allocates only after the owner chooses %s and admits the qualified resource with a sealed key',
    async (reason) => {
      const s = await signup(),
        path = `/w/${s.user.workspace_id}/start`;
      const r =
        reason === 'import'
          ? await request(path, s.token, reason)
          : await gateway.fetch(
              new Request(
                `https://domains.domains/w/${s.user.workspace_id}/api/${reason === 'market' ? 'connectMarketAccount' : 'connectRegistrarAccount'}`,
                {
                  method: 'POST',
                  headers: {
                    Cookie: '__Host-dd_session=' + s.token,
                    Origin: 'https://domains.domains',
                    'Content-Type': 'application/json',
                  },
                  body: JSON.stringify({
                    args: [
                      reason === 'market' ? 'afternic' : 'dynadot',
                      { apiKey: 'test-only', apiSecret: 'test-only' },
                    ],
                  }),
                },
              ),
              env,
            );
      expect(r.status).toBe(reason === 'import' ? 303 : 200);
      expect(provision).toHaveBeenCalledWith(
        s.user.workspace_id,
        s.user.id,
        expect.stringMatching(/^[a-f0-9-]{36}$/),
      );
      expect(
        await db
          .prepare('SELECT reason FROM pending_workspaces WHERE workspace_id=?')
          .bind(s.user.workspace_id)
          .first('reason'),
      ).toBe(reason);
      expect(await workspaceKey(env, s.user.workspace_id)).toBe(key);
      expect(
        await db
          .prepare('SELECT activated_at FROM pending_workspaces')
          .first('activated_at'),
      ).toBeGreaterThan(0);
      expect(
        await db
          .prepare('SELECT signup_enabled FROM platform_workspaces')
          .first('signup_enabled'),
      ).toBe(0);
    },
  );
  it('opens and reviews import input without requesting setup, including the old Import button', async () => {
    const a = await signup(),
      b = await signup('other@example.test');
    const base = `/w/${a.user.workspace_id}`;
    const home = await request(base + '/', a.token);
    expect(await home.text()).toContain(`href="${base}/import"`);
    const editor = await request(base + '/import', a.token);
    expect(editor.status).toBe(200);
    expect(await editor.text()).toContain('data-first-import');
    expect((await request(base + '/import', b.token)).status).toBe(403);
    expect((await request(base + '/import')).status).toBe(303);
    const legacy = await request(base + '/start', a.token, 'import');
    expect(legacy.status).toBe(303);
    expect(legacy.headers.get('Location')).toBe(base + '/import');
    expect(
      await db
        .prepare(
          'SELECT requested_at FROM pending_workspaces WHERE workspace_id=?',
        )
        .bind(a.user.workspace_id)
        .first('requested_at'),
    ).toBeNull();
    expect(provision).not.toHaveBeenCalled();
  });
  it('rejects empty, malformed, semantically invalid, foreign and cross-origin imports without allocating', async () => {
    const a = await signup(),
      b = await signup('other@example.test');
    for (const body of [
      null,
      { args: [[], { importId: 'id' }] },
      { args: [[{ line: 1, domain: 'bad row' }], { importId: 'id' }] },
      {
        args: [
          [
            {
              line: 1,
              domain: 'working.io',
              registration: { expirationDate: '2026-02-30' },
            },
          ],
          { importId: 'id' },
        ],
      },
    ]) {
      expect(
        (await submitImport(a.user.workspace_id, a.token, body)).status,
      ).toBe(400);
    }
    expect((await submitImport(a.user.workspace_id, b.token)).status).toBe(403);
    expect((await submitImport(a.user.workspace_id, '')).status).toBe(401);
    expect(
      (
        await submitImport(
          a.user.workspace_id,
          a.token,
          validImportBody,
          'https://evil.test',
        )
      ).status,
    ).toBe(403);
    expect(provision).not.toHaveBeenCalled();
    expect(
      await db
        .prepare(
          'SELECT count(*) n FROM pending_workspaces WHERE requested_at IS NOT NULL',
        )
        .first('n'),
    ).toBe(0);
  });
  it('allocates only on valid submission, forwards the same import, and preserves identity and key on retries', async () => {
    const a = await signup();
    const forwarded = vi.fn(async (request: Request) => {
      expect(new URL(request.url).pathname).toBe('/api/importDomains');
      expect(await request.json()).toEqual(validImportBody);
      return Response.json({
        result: { importId: 'test-import', counts: { new: 1 } },
      });
    });
    env.DISPATCHER = {
      get: () => ({ fetch: forwarded }),
    } as unknown as DispatchNamespace;
    expect((await submitImport(a.user.workspace_id, a.token)).status).toBe(200);
    expect(provision).toHaveBeenCalledTimes(1);
    expect(await workspaceKey(env, a.user.workspace_id)).toBe(key);
    const before = await db
      .prepare('SELECT * FROM platform_workspaces WHERE workspace_id=?')
      .bind(a.user.workspace_id)
      .first();
    expect((await submitImport(a.user.workspace_id, a.token)).status).toBe(200);
    expect(provision).toHaveBeenCalledTimes(1);
    expect(resources.size).toBe(1);
    expect(
      await db
        .prepare('SELECT * FROM platform_workspaces WHERE workspace_id=?')
        .bind(a.user.workspace_id)
        .first(),
    ).toEqual(before);
    const resume = await request(
      '/w/' + a.user.workspace_id + '/import',
      a.token,
    );
    expect(resume.status).toBe(303);
    expect(resume.headers.get('location')).toBe('/account/setup/import');
    await db
      .prepare('INSERT INTO ops_telegram_domain_watch(user_id) VALUES(?)')
      .bind(a.user.id)
      .run();
    env.OPS_TELEGRAM_QUEUE = {} as HostedEnv['OPS_TELEGRAM_QUEUE'];
    expect((await request('/app', a.token)).headers.get('location')).toBe(
      '/account/health',
    );
    await db
      .prepare('DELETE FROM ops_telegram_domain_watch WHERE user_id=?')
      .bind(a.user.id)
      .run();
    expect((await request('/app', a.token)).headers.get('location')).toBe(
      '/w/' + a.user.workspace_id + '/',
    );
    expect(forwarded).toHaveBeenCalledTimes(2);
    expect(
      await db
        .prepare('SELECT reason FROM pending_workspaces WHERE workspace_id=?')
        .bind(a.user.workspace_id)
        .first('reason'),
    ).toBe('import');
  });
  it('restores the editor only for an empty interrupted importer and protects the original accepted request', async () => {
    const a = await signup();
    let owned = 0;
    let imports = 0;
    env.DISPATCHER = {
      get: () => ({
        fetch: async (req: Request) => {
          if (
            new URL(req.url).pathname === '/platform-internal/admin-inventory'
          ) {
            const query = await req.json();
            return Response.json({
              at: Date.now(),
              available: owned > 0,
              owned,
              archived: 0,
              unobservedAccounts: 0,
              failedAccounts: 0,
              staleAccounts: 0,
              priced: 0,
              unpriced: owned,
              ambiguous: 0,
              stalePrices: 0,
              totals: [],
              matched: owned,
              rows: [],
              query,
            });
          }
          imports++;
          return Response.json({ error: 'interrupted' }, { status: 503 });
        },
      }),
    } as unknown as DispatchNamespace;
    const jobs: Promise<unknown>[] = [];
    const ctx = {
      waitUntil: (work: Promise<unknown>) => jobs.push(work),
    } as unknown as ExecutionContext;
    const base = '/w/' + a.user.workspace_id;
    const response = await gateway.fetch(
      new Request('https://domains.domains' + base + '/api/importDomains', {
        method: 'POST',
        headers: {
          Origin: 'https://domains.domains',
          Cookie: '__Host-dd_session=' + a.token,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(validImportBody),
      }),
      env,
      ctx,
    );
    await Promise.all(jobs);
    expect(response.status).toBe(503);
    expect(imports).toBe(1);
    expect(jobs.length).toBeGreaterThanOrEqual(2);
    await db
      .prepare('INSERT INTO ops_telegram_domain_watch(user_id) VALUES(?)')
      .bind(a.user.id)
      .run();
    env.OPS_TELEGRAM_QUEUE = {} as HostedEnv['OPS_TELEGRAM_QUEUE'];
    const recovery = await request('/account/health', a.token);
    expect(recovery.status).toBe(200);
    expect(await recovery.text()).toContain('No domains were saved');
    const home = () =>
      gateway.fetch(
        new Request('https://domains.domains' + base + '/', {
          headers: {
            Cookie: '__Host-dd_session=' + a.token,
            'Sec-Fetch-Dest': 'document',
          },
        }),
        env,
      );
    expect((await home()).headers.get('location')).toBe('/account/health');
    owned = 1;
    expect(
      await (await request('/account/health', a.token)).text(),
    ).not.toContain('No domains were saved');
    expect(imports).toBe(1);
  });
  it('keeps the editor available while allocation is paused and retains input for a valid retry', async () => {
    const a = await signup();
    env.ON_DEMAND_ENABLED = 'false';
    expect(
      (await request(`/w/${a.user.workspace_id}/import`, a.token)).status,
    ).toBe(200);
    expect((await submitImport(a.user.workspace_id, a.token)).status).toBe(503);
    expect(provision).not.toHaveBeenCalled();
    env.ON_DEMAND_ENABLED = 'true';
    expect((await submitImport(a.user.workspace_id, a.token)).status).toBe(200);
    expect(provision).toHaveBeenCalledTimes(1);
  });
  it('resumes the same first mobile setup after a dispatch failure, once', async () => {
    const { user } = await signup();
    const operation = crypto.randomUUID();
    const wait = vi.fn(async () => {});
    const prepare = vi
      .fn(async (id: string) => provision(id))
      .mockRejectedValueOnce(Error('dispatch failed'));
    env.PROVISIONER = { provision: prepare };
    await activateWorkspace(env, user, 'import', operation, wait);
    expect(prepare.mock.calls).toEqual(
      Array(2).fill([user.workspace_id, user.id, operation]),
    );
    expect(wait).toHaveBeenCalledTimes(1);
    expect(
      await db.prepare('SELECT count(*) n FROM platform_workspaces').first('n'),
    ).toBe(1);
  });
  it('stops after a second preparation failure and never admits a workspace', async () => {
    const { user } = await signup();
    const prepare = vi.fn(async () => {
      throw Error('unavailable');
    });
    env.PROVISIONER = { provision: prepare };
    await expect(
      activateWorkspace(
        env,
        user,
        'registrar',
        crypto.randomUUID(),
        async () => {},
      ),
    ).rejects.toThrow('unavailable');
    expect(prepare).toHaveBeenCalledTimes(2);
    expect(
      await db.prepare('SELECT count(*) n FROM platform_workspaces').first('n'),
    ).toBe(0);
  });
  it('rejects a receipt belonging to another workspace without admitting it', async () => {
    const s = await signup();
    env.PROVISIONER = {
      provision: async () => ({
        ...(await provision(s.user.workspace_id)),
        workspace: crypto.randomUUID(),
      }),
    };
    await expect(activateWorkspace(env, s.user, 'registrar')).rejects.toThrow(
      'operator attention',
    );
    expect(
      await db.prepare('SELECT count(*) n FROM platform_workspaces').first('n'),
    ).toBe(0);
  });
  it('returns only a safe support reference when activation fails, preserving the session and original input', async () => {
    const s = await signup();
    env.PROVISIONER = {
      provision: async () => {
        throw Error('secret-token import-body upstream-private-error');
      },
    };
    const response = await submitImport(s.user.workspace_id, s.token);
    expect(response.status).toBe(503);
    const body = (await response.json()) as { supportReference: string };
    expect(body.supportReference).toMatch(/^[a-f0-9-]{36}$/);
    expect(response.headers.get('X-Setup-Reference')).toBe(
      body.supportReference,
    );
    expect(response.headers.get('Retry-After')).toBe('30');
    expect(JSON.stringify(body)).not.toMatch(
      /secret-token|import-body|upstream-private-error/,
    );
    expect(
      await new Accounts(db, env.AUTH_PEPPER).session(s.token),
    ).not.toBeNull();
    expect(validImportBody.args[1]).toEqual({ importId: 'test-import' });
    expect(
      await db.prepare('SELECT count(*) n FROM platform_workspaces').first('n'),
    ).toBe(0);
  });
  it('does not admit a workspace if its account closes while provisioning', async () => {
    const s = await signup();
    env.PROVISIONER = {
      provision: async () => {
        await db
          .prepare('UPDATE workspaces SET enabled=0 WHERE id=?')
          .bind(s.user.workspace_id)
          .run();
        return provision(s.user.workspace_id);
      },
    };
    await expect(activateWorkspace(env, s.user, 'registrar')).rejects.toThrow(
      'could not finish',
    );
    expect(
      await db.prepare('SELECT count(*) n FROM platform_workspaces').first('n'),
    ).toBe(0);
  });
  it('bounds concurrent signups without duplicate workspaces or physical provisioning', async () => {
    env.ON_DEMAND_ACCOUNT_LIMIT = '3';
    const auth = new EmailAuth(env);
    for (let i = 0; i < 8; i++)
      await auth.issue(`concurrent-${i}@example.test`, '/app');
    const accepted = await Promise.all(
      messages.map((message) => {
        const u = new URL(message.text!.match(/https:\/\/\S+/)![0]);
        return auth.consume(
          u.searchParams.get('id')!,
          u.searchParams.get('token')!,
          true,
          true,
        );
      }),
    );
    expect(accepted.filter(Boolean)).toHaveLength(3);
    expect(
      await db.prepare('SELECT count(*) n FROM workspaces').first('n'),
    ).toBe(3);
    expect(provision).not.toHaveBeenCalled();
  });
});

describe('one-time empty portfolio reminder', () => {
  const hour = 60 * 60 * 1000;
  const formPost = (path: string, fields: Record<string, string>, token = '') =>
    gateway.fetch(
      new Request('https://domains.domains' + path, {
        method: 'POST',
        headers: {
          Origin: 'https://domains.domains',
          Cookie: '__Host-dd_session=' + token,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: new URLSearchParams(fields),
      }),
      env,
    );
  const state = (user: string) =>
    db
      .prepare(
        'SELECT state,next_check_at,provider_receipt FROM empty_portfolio_reminders WHERE user_id=?',
      )
      .bind(user)
      .first<{
        state: string;
        next_check_at: number;
        provider_receipt: string | null;
      }>();
  const reminders = () =>
    messages.filter(
      (message) =>
        message.subject === 'Add your first domain to domains.domains',
    );
  const snapshot = (domains = 0) => ({
    at: Date.now(),
    owned: domains,
    archived: 0,
    imported: domains,
    accounts: [],
    operations: [],
  });
  const signupThroughForm = async (optIn: boolean, next = '/app') => {
    expect(
      (
        await formPost('/auth/email/request', {
          email: 'reminder-owner@example.test',
          next,
        })
      ).status,
    ).toBe(202);
    const link = new URL(messages.at(-1)!.text!.match(/https:\/\/\S+/)![0]);
    const confirmation = await gateway.fetch(new Request(link), env);
    expect(await confirmation.text()).toContain(
      'name="setupReminder" value="yes"',
    );
    const complete = await formPost('/auth/email/confirm', {
      id: link.searchParams.get('id')!,
      token: link.searchParams.get('token')!,
      accept: 'yes',
      legalVersion,
      ...(optIn ? { setupReminder: 'yes' } : {}),
    });
    expect(complete.status).toBe(303);
    expect(complete.headers.get('Location')).toBe(next);
    const token = complete.headers
      .get('Set-Cookie')!
      .match(/__Host-dd_session=([^;]+)/)![1];
    const user = (await new Accounts(db, env.AUTH_PEPPER).session(token))!;
    return { user, token };
  };
  beforeEach(() => {
    Object.assign(env, {
      NOTIFICATION_POLICY_ENABLED: 'true',
      NOTIFICATION_MAIL_ENABLED: 'true',
      NOTIFICATION_MAIL_DAILY_LIMIT: '50',
      NOTIFICATION_MAIL_MONTHLY_LIMIT: '1000',
      NOTIFICATION_MAIL_HEADROOM: '10',
      EMAIL_CAMPAIGN_ID: 'reminder-test',
      EMAIL_CAMPAIGN_LIMIT: '10000',
      EMAIL_CAMPAIGN_DAILY_LIMIT: '100',
    });
  });

  it('requires consent, proves the 48-hour boundary and sends once across concurrent runs', async () => {
    const { user, token } = await signupThroughForm(true);
    const created = await db
      .prepare('SELECT created_at FROM users WHERE id=?')
      .bind(user.id)
      .first<number>('created_at');
    const due = (await state(user.id))!.next_check_at;
    expect(due).toBe(created! + 48 * hour);

    await drainSetupReminders(env, due - 1);
    expect(reminders()).toHaveLength(0);
    await Promise.all([
      drainSetupReminders(env, due),
      drainSetupReminders(env, due),
    ]);
    await drainSetupReminders(env, due + hour);
    expect(reminders()).toHaveLength(1);
    expect(await state(user.id)).toMatchObject({
      state: 'sent',
      provider_receipt: 'local',
    });
    const message = reminders()[0];
    expect(message.to).toBe(user.email);
    for (const [path, label, marker] of [
      ['/account/setup/add-domain', 'Add one domain', 'data-add-one-domain'],
      ['/account/setup/import', 'Import a CSV', 'data-first-import'],
    ]) {
      expect(message.html).toContain(`href="https://domains.domains${path}"`);
      expect(message.text).toContain(
        `${label}: https://domains.domains${path}`,
      );
      const anonymous = await request(path);
      expect(anonymous.headers.get('Location')).toBe(
        '/login?next=' + encodeURIComponent(path),
      );
      const login = await request(anonymous.headers.get('Location')!);
      expect(await login.text()).toContain(`name="next" value="${path}"`);
      const entry = await request(path, token);
      expect(entry.status).toBe(200);
      expect(await entry.text()).toContain(marker);
    }
    expect(provision).not.toHaveBeenCalled();
  });

  it('keeps the first import inside the setup journey without provisioning on navigation', async () => {
    const { token } = await signupThroughForm(false);
    const entry = await request('/account/setup');
    expect(entry.headers.get('Location')).toBe(
      '/login?next=%2Faccount%2Fsetup',
    );
    const guide = await request('/account/setup', token);
    const html = await guide.text();
    expect(guide.status).toBe(200);
    expect(html).toContain('Set up your portfolio.');
    expect(html).toContain('href="/account/setup/import?continue=setup"');
    expect(html).toContain('Which of my domains expire in the next 30 days?');
    expect(html).toContain('?setup=registrar&continue=setup');
    expect((await request('/account/mcp', token)).status).toBe(200);
    const editor = await request('/account/setup/import?continue=setup', token);
    expect(await editor.text()).toContain('data-continue-setup');
    const ordinary = await request('/account/setup/import', token);
    expect(await ordinary.text()).not.toContain('data-continue-setup');
    expect(provision).not.toHaveBeenCalled();
  });

  it('carries a new Summit attendee from verified email through the claim to portfolio setup', async () => {
    const clock = vi
      .spyOn(Date, 'now')
      .mockReturnValue(Date.parse('2026-12-06T02:00:00Z'));
    try {
      const claim = '/summit/redeem/banner';
      expect(await (await request('/summit?via=banner')).text()).toContain(
        claim,
      );
      expect((await request(claim)).headers.get('Location')).toBe(
        '/login?next=' + encodeURIComponent(claim),
      );
      const { user, token } = await signupThroughForm(false, claim);
      expect((await formPost(claim, {}, token)).status).toBe(303);
      const receipt = await request(claim, token);
      expect(await receipt.text()).toContain(
        'href="/account/setup">Set up your portfolio',
      );
      expect(
        await db
          .prepare('SELECT source FROM summit_lifetime_access WHERE user_id=?')
          .bind(user.id)
          .first('source'),
      ).toBe('banner');
      expect((await request('/account/setup', token)).status).toBe(200);
      expect(provision).not.toHaveBeenCalled();
    } finally {
      clock.mockRestore();
    }
  });

  it('keeps signup unchecked and only schedules an existing account after explicit opt-in', async () => {
    const { user, token } = await signupThroughForm(false);
    expect(await state(user.id)).toBeNull();
    const manage = await request('/account/setup-reminder', token);
    expect(await manage.text()).toContain('Your setup reminder is off.');
    expect(
      (await formPost('/account/setup-reminder', { action: 'enroll' }, token))
        .status,
    ).toBe(303);
    const saved = (await state(user.id))!;
    expect(saved.state).toBe('pending');
    expect(
      (await formPost('/account/setup-reminder', { action: 'stop' }, token))
        .status,
    ).toBe(303);
    await drainSetupReminders(env, saved.next_check_at);
    expect(await state(user.id)).toMatchObject({ state: 'opted-out' });
    expect(reminders()).toHaveLength(0);
  });

  it('suppresses delivery after a domain is saved through the normal onboarding import', async () => {
    const { user, token } = await signupThroughForm(true);
    const due = (await state(user.id))!.next_check_at;
    let owned = 0;
    env.DISPATCHER = {
      get: () => ({
        fetch: async (req: Request) => {
          if (new URL(req.url).pathname === '/platform-internal/admin-snapshot')
            return Response.json(snapshot(owned));
          expect(new URL(req.url).pathname).toBe('/api/importDomains');
          const { args } = (await req.json()) as typeof validImportBody;
          owned += args[0].length;
          return Response.json({ ok: true });
        },
      }),
    } as unknown as HostedEnv['DISPATCHER'];
    expect((await submitImport(user.workspace_id, token)).status).toBe(200);
    expect(owned).toBe(1);
    await drainSetupReminders(env, due);
    expect(await state(user.id)).toMatchObject({ state: 'complete' });
    expect(reminders()).toHaveLength(0);
  });

  it('uses a configured account snapshot and defers when inventory cannot be established', async () => {
    const { user } = await signupThroughForm(true);
    const due = (await state(user.id))!.next_check_at;
    await activateWorkspace(env, user, 'registrar');
    let unavailable = true;
    env.DISPATCHER = {
      get: () => ({
        fetch: async () =>
          unavailable
            ? new Response(null, { status: 503 })
            : Response.json(snapshot()),
      }),
    } as unknown as HostedEnv['DISPATCHER'];
    await drainSetupReminders(env, due);
    expect(await state(user.id)).toMatchObject({
      state: 'pending',
      next_check_at: due + hour,
    });
    expect(reminders()).toHaveLength(0);
    unavailable = false;
    await drainSetupReminders(env, due + hour);
    expect(reminders()).toHaveLength(1);
  });

  it('does not replay an uncertain email provider submission', async () => {
    const { user } = await signupThroughForm(true);
    const due = (await state(user.id))!.next_check_at;
    let sent = 0;
    env.EMAIL = {
      send: async () => {
        sent++;
        throw new Error('Connection lost after submission');
      },
    } as unknown as HostedEnv['EMAIL'];
    await drainSetupReminders(env, due);
    await drainSetupReminders(env, due + hour);
    expect(sent).toBe(1);
    expect(await state(user.id)).toMatchObject({ state: 'uncertain' });
  });
  it.skipIf(!process.env.DOMBOT_UI_QA_TOOLS).each(['workspace', 'reminder'])(
    'opens the packaged tenant after a first save from %s in Chrome',
    async (entry) => {
      const { user, token } = await signupThroughForm(true);
      await db
        .prepare(
          'UPDATE empty_portfolio_reminders SET next_check_at=0 WHERE user_id=?',
        )
        .bind(user.id)
        .run();
      await gateway.scheduled(
        {
          cron: '*/2 * * * *',
          scheduledTime: Date.now(),
        } as ScheduledController,
        env,
      );
      expect(reminders()).toHaveLength(1);
      const links = [
        ...reminders()[0].html!.matchAll(
          /href="([^"]+\/account\/setup\/(?:add-domain|import))"/g,
        ),
      ].map((match) => match[1]);
      expect(links).toHaveLength(2);
      const script = (
        await build({
          entryPoints: ['src/hosted/tenant.ts'],
          bundle: true,
          write: false,
          platform: 'node',
          format: 'esm',
          external: ['cloudflare:*'],
        })
      ).outputFiles[0].text;
      const tenant = new Miniflare(
        convertV4MiniflareOptions({
          modules: true,
          script,
          compatibilityDate: '2026-10-08',
          compatibilityFlags: ['nodejs_compat'],
          // Model the verified host before Miniflare's local origin guard.
          routes: ['domains.domains/*'],
          d1Databases: { DB: 'setup-reminder-tenant' },
          durableObjects: {
            WORKSPACE_COORDINATOR: {
              className: 'WorkspaceCoordinator',
              useSQLite: true,
            },
          },
          bindings: {
            DOMBOT_AUTH: 'gateway',
            DOMBOT_WORKSPACE_ID: user.workspace_id,
            DOMBOT_GATEWAY_SECRET: key,
            DOMBOT_PUBLIC_BASE_PATH: '/w/' + user.workspace_id,
            DOMBOT_SALES_ORIGIN:
              'https://domains.domains/w/' + user.workspace_id,
            DOMBOT_SECRET: btoa('r'.repeat(32)),
          },
          serviceBindings: {
            ASSETS: () =>
              new Response('<h1>Portfolio</h1>', {
                headers: { 'Content-Type': 'text/html' },
              }),
          },
        }),
      );
      const browser = await launchReferralBrowser(
        process.env.DOMBOT_UI_QA_TOOLS,
      );
      try {
        const tenantDb = await tenant.getD1Database('DB');
        for (const file of readdirSync('migrations')
          .filter((file) => file.endsWith('.sql'))
          .sort())
          await tenantDb.exec(
            readFileSync('migrations/' + file, 'utf8')
              .replace(/^--.*$/gm, '')
              .replace(/\n/g, ' '),
          );
        const worker = await tenant.getWorker();
        env.DISPATCHER = {
          get: () => worker,
        } as unknown as HostedEnv['DISPATCHER'];
        const page = await browser.newPage({
          viewport: { width: 390, height: 844 },
        });
        page.setDefaultTimeout(10000);
        page.setDefaultNavigationTimeout(12000);
        await page.context().addCookies([
          {
            name: '__Host-dd_session',
            value: token,
            url: 'https://domains.domains',
            secure: true,
            httpOnly: true,
          },
        ]);
        await page.route('**/*', async (route) => {
          const req = route.request();
          if (new URL(req.url()).origin !== 'https://domains.domains')
            return route.abort();
          const body = req.postDataBuffer();
          const answer = await gateway.fetch(
            new Request(req.url(), {
              method: req.method(),
              headers: await req.allHeaders(),
              ...(body ? { body } : {}),
            }),
            env,
          );
          await route.fulfill({
            status: answer.status,
            headers: Object.fromEntries(answer.headers),
            body: Buffer.from(await answer.arrayBuffer()),
          });
        });

        const approveImport = async () => {
          const dialog = page.getByRole('dialog');
          await dialog.getByText(/Existing marketplace listings/).waitFor();
          await dialog.getByRole('button', { name: 'Send email code' }).click();
          const input = dialog.getByLabel('Six-digit code');
          await input.waitFor();
          const code = messages
            .at(-1)!
            .text!.match(/code in the browser that requested it: (\d{6})/)![1];
          await input.fill(code);
          await dialog.getByRole('button', { name: 'Approve once' }).click();
        };
        // A slow module must not allow the browser to POST form-encoded input
        // directly to the JSON endpoint, including from the keyboard.
        let release!: () => void;
        const scriptReady = new Promise<void>((resolve) => {
          release = resolve;
        });
        await page.route('**/auth/import-start.js', async (route) => {
          await scriptReady;
          await route.fallback();
        });
        await page.goto(
          entry === 'workspace'
            ? 'https://domains.domains/w/' + user.workspace_id + '/'
            : links[0],
          { waitUntil: 'commit' },
        );
        const domainInput = page.getByLabel('Domain name', { exact: true });
        await domainInput.fill('Single-Reminder.example');
        const earlySubmit = page.locator(
          '[data-add-one-domain] button[type=submit]',
        );
        try {
          expect(await earlySubmit.isDisabled()).toBe(true);
          await domainInput.press('Enter');
          expect(await domainInput.inputValue()).toBe(
            'Single-Reminder.example',
          );
        } finally {
          release();
        }
        expect(provision).not.toHaveBeenCalled();
        const opened = page.waitForResponse(
          (r) =>
            r.request().isNavigationRequest() &&
            new URL(r.url()).pathname === '/w/' + user.workspace_id + '/',
        );
        const one = page.waitForResponse(
          (res) =>
            res.url().endsWith('/api/importDomains') &&
            res.request().method() === 'POST' &&
            res.status() !== 428,
        );
        await page
          .getByRole('button', {
            name: entry === 'workspace' ? 'Add one domain' : 'Save domain',
            exact: true,
          })
          .click();
        await approveImport();
        const savedDomain = await one;
        const saveError = savedDomain.ok()
          ? undefined
          : await savedDomain.text();
        expect(savedDomain.status(), saveError).toBe(200);
        await page.waitForURL(
          'https://domains.domains/w/' +
            user.workspace_id +
            '/#/?q=single-reminder.example',
        );

        // A hash-only change can leave the original onboarding form mounted.
        const document = await opened;
        expect(document.status()).toBe(200);
        expect(await document.text()).toContain('<h1>Portfolio</h1>');
        await page
          .getByRole('heading', { name: 'Portfolio', exact: true })
          .waitFor();

        await page.goto(links[1]);
        await page
          .locator('[data-import-text]')
          .fill('Domain\nSecond-Reminder.example');
        await page.getByRole('button', { name: 'Review import' }).click();
        await page
          .getByText('1 domain ready to save.', { exact: false })
          .waitFor();
        await page
          .getByText('Second-Reminder.example', { exact: true })
          .waitFor();
        const csv = page.waitForResponse(
          (res) =>
            res.url().endsWith('/api/importDomains') &&
            res.request().method() === 'POST' &&
            res.status() !== 428,
        );
        await page.getByRole('button', { name: 'Save domains' }).click();
        await approveImport();
        expect((await csv).status()).toBe(200);
        await page.getByRole('heading', { name: 'Import complete' }).waitFor();
        await page.getByRole('link', { name: 'Open my portfolio' }).click();
        await page.waitForURL(
          'https://domains.domains/w/' + user.workspace_id + '/',
        );

        expect(
          await tenantDb
            .prepare(
              "SELECT count(*) AS n FROM docs WHERE ns='imported-domains'",
            )
            .first('n'),
        ).toBe(2);
        expect(
          await tenantDb
            .prepare(
              "SELECT count(*) AS n FROM docs WHERE ns='domain-spellings'",
            )
            .first('n'),
        ).toBe(2);
        expect(provision).toHaveBeenCalledTimes(1);
      } finally {
        await browser.close();
        await tenant.dispose();
      }
    },
    120_000,
  );
});
