import { afterAll, beforeAll, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { Miniflare, convertV4MiniflareOptions } from 'miniflare';
import * as observations from './workspace-observation';
import { consumeOps, dispatchOps, wakeOps } from './ops-telegram';
import { signupAlert, signupCountry } from './ops-telegram-signup';
import { receiveRelayCertificate } from './relay-certificate';

let mf: Miniflare, db: D1Database;
const sendBatch = vi.fn();
let env: HostedEnv;
beforeAll(async () => {
  mf = new Miniflare(
    convertV4MiniflareOptions({
      cf: false,
      modules: true,
      // Run request construction in workerd. Node's fetch accepts unsupported redirect modes.
      script: `export default {fetch(request){
        new Request('https://example.invalid', {redirect:request.headers.get('mode')});
        return Response.json({ok:true,result:{message_id:72,chat:{type:'private',id:42}}});
      }}`,
      d1Databases: { DB: 'ops' },
    }),
  );
  db = (await mf.getD1Database('DB')) as unknown as D1Database;
  for (const name of ['0001_control', '0036_summit_offer']) {
    await db.exec(
      readFileSync('hosted/migrations/' + name + '.sql', 'utf8')
        .replace(/^--.*$/gm, '')
        .replace(/\n/g, ' '),
    );
  }
  await db.exec(
    'CREATE TABLE sync_monitor_alerts(id TEXT PRIMARY KEY,kind TEXT,at INTEGER); CREATE TABLE pending_workspaces(workspace_id TEXT,activated_at INTEGER);',
  );
  await db.exec(
    readFileSync('hosted/migrations/0037_ops_telegram.sql', 'utf8')
      .replace(/^--.*$/gm, '')
      .replace(/\n/g, ' '),
  );
  env = {
    CONTROL_DB: db,
    OPS_TELEGRAM_TOKEN: 'fixture',
    OPS_TELEGRAM_CHAT: '42',
    OPS_TELEGRAM_QUEUE: { sendBatch },
  } as unknown as HostedEnv;
});
afterAll(async () => {
  vi.unstubAllGlobals();
  await mf.dispose();
});
it('persists only committed signup, claim and incident events, retries a failed delivery and deduplicates replay', async () => {
  const request = Object.assign(new Request('https://example.test'), {
    cf: { country: 'TH' },
  });
  expect(signupCountry(env, request)).toBe('TH');
  await db.exec(
    "INSERT INTO ops_telegram_settings(id) VALUES(1); INSERT INTO workspaces(id,label) VALUES('w','Sample'); INSERT INTO pending_workspaces VALUES('w',NULL)",
  );
  await db.batch(signupAlert(db, 'missing', 'SG'));
  await db.batch([
    db.prepare(
      "INSERT INTO users VALUES('u','fixture@example.test','w','dummy',1000)",
    ),
    ...signupAlert(db, 'u', 'TH'),
  ]);
  await db.exec(
    "INSERT INTO summit_lifetime_access VALUES('u',2000,'flyer'); INSERT INTO sync_monitor_alerts VALUES('incident','failure',3000); INSERT INTO sync_monitor_alerts VALUES('ignored','test',4000)",
  );
  await dispatchOps(env);
  expect(sendBatch.mock.calls[0][0]).toEqual(
    ['signup:u', 'ops:incident'].map((id) => ({ body: { id } })),
  );
  const msg = { body: { id: 'signup:u' }, ack: vi.fn(), retry: vi.fn() };
  const batch = { messages: [msg] } as unknown as MessageBatch<unknown>;
  const outbound = vi
    .fn()
    .mockResolvedValueOnce(
      Response.json(
        { ok: false, parameters: { retry_after: 40 } },
        { status: 429 },
      ),
    )
    .mockImplementationOnce((_url, init) =>
      mf.dispatchFetch('https://fixture.invalid/send', {
        headers: { mode: init.redirect },
      }),
    );
  vi.stubGlobal('fetch', outbound);
  await consumeOps(batch, env);
  expect(msg.retry).toHaveBeenCalledWith({ delaySeconds: 41 });
  expect(msg.ack).not.toHaveBeenCalled();
  await db.exec("UPDATE ops_telegram_events SET due=0 WHERE id='signup:u'");
  await consumeOps(batch, env);
  await consumeOps(batch, env);
  expect(outbound).toHaveBeenCalledTimes(2);
  expect(sendBatch.mock.calls.at(-1)?.[0]).toContainEqual({
    body: { id: 'claim:u' },
  });
  const payload = JSON.parse(outbound.mock.calls[1][1].body);
  expect(outbound.mock.calls[1][1].redirect).toBe('manual');
  expect(payload.chat_id).toBe('42');
  expect(payload.text).toContain('Country: TH');
  expect(payload.text).toContain('Claimed (flyer)');
  expect(payload.text).toContain('None yet');
  expect(
    await db
      .prepare(
        "SELECT receipt,attempts FROM ops_telegram_events WHERE id='signup:u'",
      )
      .first(),
  ).toEqual({ receipt: 72, attempts: 2 });
});

it('labels a portfolio probe outage and recovery as monitoring notices', async () => {
  const workspace = '11111111-1111-4111-8111-111111111111';
  const send = vi.fn(async (_url, init) =>
    mf.dispatchFetch('https://fixture.invalid/send', {
      headers: { mode: init.redirect },
    }),
  );
  vi.stubGlobal('fetch', send);
  try {
    for (const detail of ['unavailable', 'available']) {
      const id = `ops:${workspace}:${detail}:3000`;
      await db
        .prepare(
          "INSERT INTO ops_telegram_events(id,kind,detail,at) VALUES(?,'ops',?,?)",
        )
        .bind(id, detail, 4000)
        .run();
      await consumeOps(
        {
          messages: [{ body: { id }, ack: vi.fn(), retry: vi.fn() }],
        } as unknown as MessageBatch<unknown>,
        env,
      );
    }
    const texts = send.mock.calls.map(([, init]) => JSON.parse(init.body).text);
    expect(texts[0]).toContain(
      'registrar monitoring unavailable\nPortfolio 11111111',
    );
    expect(texts[1]).toContain(
      'registrar monitoring restored\nPortfolio 11111111',
    );
  } finally {
    vi.unstubAllGlobals();
  }
});

it('sends one first-domain follow-up only after confirmed inventory', async () => {
  await db.exec(
    "INSERT INTO workspaces(id,label) VALUES('portfolio','Fixture'); INSERT INTO users VALUES('domain-user','domain@example.test','portfolio','dummy',5000); INSERT INTO ops_telegram_domain_watch(user_id) VALUES('domain-user')",
  );
  let owned = 0;
  const observer = vi
    .spyOn(observations, 'readWorkspace')
    .mockImplementation(async (_env, _id, _endpoint, validate) => ({
      value: validate({
        at: 5000,
        owned,
        archived: 0,
        imported: owned,
        accounts: [],
        operations: [],
      }),
      probe: {
        at: 5000,
        durationMs: 1,
        attempts: 1,
        backend: 'coordinator',
        readMs: 1,
        failure: null,
      },
    }));
  try {
    const run = async () => {
      const tasks: Promise<unknown>[] = [];
      wakeOps(
        env,
        {
          waitUntil: (task) => {
            tasks.push(task);
          },
        },
        'portfolio',
      );
      await Promise.all(tasks);
    };
    await run();
    expect(
      await db
        .prepare(
          "SELECT id FROM ops_telegram_events WHERE id='domains:domain-user'",
        )
        .first(),
    ).toBeNull();
    owned = 3;
    await run();
    await run();
    expect(observer).toHaveBeenCalledTimes(2);
    expect(
      await db
        .prepare(
          "SELECT detail FROM ops_telegram_events WHERE id='domains:domain-user'",
        )
        .first('detail'),
    ).toBe('3');
    expect(
      await db
        .prepare(
          "SELECT user_id FROM ops_telegram_domain_watch WHERE user_id='domain-user'",
        )
        .first(),
    ).toBeNull();
  } finally {
    observer.mockRestore();
  }
});

it('updates relay expiry warnings on renewal and keeps past delivery evidence', async () => {
  const now = Date.now();
  const day = 86_400_000;
  const token = 'a'.repeat(64);
  const certificateEnv = { ...env, OPS_RELAY_CERTIFICATE_REPORT_TOKEN: token };
  const prefix = 'proxy-expiry:1e7b59dc:managed-relay:';
  const request = (value: unknown, credential = token) =>
    new Request('https://fixture.invalid/internal/ops/relay-certificate', {
      method: 'POST',
      headers: { Authorization: `Bearer ${credential}` },
      body: JSON.stringify(value),
    });
  const read = async () =>
    (
      await db
        .prepare(
          'SELECT id,at,due,delivered FROM ops_telegram_events WHERE id LIKE ? ORDER BY at',
        )
        .bind(`${prefix}%`)
        .all()
    ).results;
  const original = now + 25 * day;
  const renewed = now + 88 * day;
  try {
    expect(
      (
        await receiveRelayCertificate(
          request({ expiresAt: original }, 'b'.repeat(64)),
          certificateEnv,
        )
      ).status,
    ).toBe(404);
    expect(
      (
        await receiveRelayCertificate(
          request({ expiresAt: now }),
          certificateEnv,
        )
      ).status,
    ).toBe(400);
    expect(
      (
        await receiveRelayCertificate(
          request({ expiresAt: original, domain: 'other' }),
          certificateEnv,
        )
      ).status,
    ).toBe(400);
    expect(await read()).toEqual([]);
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await receiveRelayCertificate(
        request({ expiresAt: original }),
        certificateEnv,
      );
      expect(await response.json()).toEqual({ ok: true, expiresAt: original });
    }
    expect(await read()).toEqual(
      [7, 1].map((lead) => ({
        id: `${prefix}${original}:${lead}d`,
        at: original - lead * day,
        due: original - lead * day,
        delivered: null,
      })),
    );
    await db
      .prepare('UPDATE ops_telegram_events SET delivered=? WHERE id=?')
      .bind(now, `${prefix}${original}:7d`)
      .run();
    await receiveRelayCertificate(
      request({ expiresAt: renewed }),
      certificateEnv,
    );
    expect(await read()).toEqual([
      {
        id: `${prefix}${original}:7d`,
        at: original - 7 * day,
        due: original - 7 * day,
        delivered: now,
      },
      ...[7, 1].map((lead) => ({
        id: `${prefix}${renewed}:${lead}d`,
        at: renewed - lead * day,
        due: renewed - lead * day,
        delivered: null,
      })),
    ]);
  } finally {
    await db
      .prepare('DELETE FROM ops_telegram_events WHERE id LIKE ?')
      .bind(`${prefix}%`)
      .run();
  }
});
