import { afterEach, describe, expect, it } from 'vitest';
import {
  existsSync,
  mkdtempSync,
  mkdirSync,
  readFileSync,
  writeFileSync,
  rmSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';

const prepare = resolve('scripts/prepare-hosted-staging.mjs');
const deploy = resolve('scripts/deploy-hosted-staging.mjs');
const temporary = [];
const stage = 'domains-hosted-qa-56789abc';
const origin = 'https://' + stage + '.fixture.workers.dev';
afterEach(() => {
  for (const dir of temporary.splice(0))
    rmSync(dir, { recursive: true, force: true });
});
function fixture(origin) {
  const dir = mkdtempSync(join(tmpdir(), 'dombot-staging-https-'));
  temporary.push(dir);
  mkdirSync(join(dir, '.wrangler/hosted'), { recursive: true });
  writeFileSync(
    join(dir, '.wrangler/hosted/resources.json'),
    JSON.stringify({
      accountId: 'fixture',
      origin,
      databases: ['0', '1', '2', '3'],
    }),
  );
  const prepared = spawnSync(process.execPath, [prepare], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, DOMBOT_OWNER_EMAIL: 'owner@example.invalid' },
  });
  return { dir, prepared };
}
describe('staging HTTPS configuration', () => {
  it('carries the supplied exact HTTPS origin into the gateway', () => {
    const { dir, prepared } = fixture(origin);
    expect(prepared.status, prepared.stderr).toBe(0);
    const gateway = JSON.parse(
      readFileSync(join(dir, '.wrangler/hosted/gateway.jsonc'), 'utf8'),
    );
    expect(gateway.compatibility_flags).toContain(
      'global_fetch_strictly_public',
    );
    expect(gateway.vars.CANONICAL_ORIGIN).toBe(origin);
  });
  it.each([
    'https://domains.domains',
    'https://domains-staging.fixture.workers.dev',
    'https://staging.example',
    origin + '/path',
    origin + '?query=1',
    origin.replace('https://', 'https://user@'),
    origin.replace('https://', 'http://'),
    'http://staging.example',
    'https://staging.example/path',
    'https://user@staging.example',
    'https://staging.example?x=1',
  ])('rejects an unsafe resource origin %s', (origin) => {
    expect(fixture(origin).prepared.status).not.toBe(0);
  });
  it('rejects stale generated configs before invoking Wrangler', () => {
    const { dir, prepared } = fixture(origin);
    expect(prepared.status, prepared.stderr).toBe(0);
    const file = join(dir, '.wrangler/hosted/gateway.jsonc');
    const gateway = JSON.parse(readFileSync(file, 'utf8'));
    delete gateway.vars.CANONICAL_ORIGIN;
    writeFileSync(file, JSON.stringify(gateway));
    const result = spawnSync(process.execPath, [deploy], {
      cwd: dir,
      encoding: 'utf8',
    });
    expect(result.status).not.toBe(0);
    expect(result.stderr).not.toContain('MODULE_NOT_FOUND');
    expect(result.stderr).toContain(
      'requires an explicit HTTPS CANONICAL_ORIGIN',
    );
  });
});

function plan(dir, service) {
  return JSON.parse(
    readFileSync(join(dir, '.wrangler/hosted', service + '.jsonc'), 'utf8'),
  );
}
function mockDeploy(dir, inventory = []) {
  const bin = join(dir, 'node_modules/wrangler/bin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(
    join(bin, 'wrangler.js'),
    `
 const fs=require('node:fs'),args=process.argv.slice(2)
 const op=args.slice(0,2).join(' ')
 if(op==='d1 list')console.log(JSON.stringify(${JSON.stringify(inventory)}))
 else fs.appendFileSync('writes','write\\n')
 `,
  );
  return spawnSync(process.execPath, [deploy], {
    cwd: dir,
    encoding: 'utf8',
    env: { PATH: process.env.PATH },
  });
}
it('generates only isolated worker names, databases and service bindings', () => {
  const { dir } = fixture(origin);
  const gateway = plan(dir, 'gateway');
  expect(gateway.name).toBe(stage);
  expect(gateway.d1_databases[0].database_name).toBe(stage + '-control');
  for (let i = 0; i < 3; i++) {
    const tenant = plan(dir, 'tenant-' + i);
    expect(tenant.name).toBe(stage + '-tenant-' + i);
    expect(tenant.d1_databases[0].database_name).toBe(tenant.name);
    expect(tenant.services[0].service).toBe(stage);
    expect(gateway.services[i].service).toBe(tenant.name);
  }
});
it.each(['gateway', 'service', 'route', 'database', 'identity'])(
  'refuses %s drift before any write',
  (kind) => {
    const { dir } = fixture(origin);
    const cfg = plan(dir, 'gateway');
    if (kind === 'gateway') cfg.name = 'domains-staging';
    if (kind === 'service')
      cfg.services[0].service = 'domains-staging-tenant-0';
    if (kind === 'route') cfg.route = 'fixture.invalid/*';
    if (kind === 'database') cfg.d1_databases[0].database_id = '1';
    if (kind === 'identity') cfg.account_id = 'other';
    writeFileSync(
      join(dir, '.wrangler/hosted/gateway.jsonc'),
      JSON.stringify(cfg),
    );
    const result = mockDeploy(dir, inventory());
    expect(result.status).not.toBe(0);
    expect(existsSync(join(dir, 'writes'))).toBe(false);
  },
);
function inventory() {
  return ['control', 'tenant-0', 'tenant-1', 'tenant-2'].map((part, i) => ({
    uuid: String(i),
    name: stage + '-' + part,
  }));
}
it('checks all four real binding names before starting migrations', () => {
  const { dir } = fixture(origin);
  const rows = inventory();
  rows[3].name = 'domains-staging-tenant-2';
  const result = mockDeploy(dir, rows);
  expect(result.status).not.toBe(0);
  expect(existsSync(join(dir, 'writes'))).toBe(false);
});
it('accepts a matching isolated plan through a local command stub', () => {
  const { dir } = fixture(origin);
  const result = mockDeploy(dir, inventory());
  expect(result.status).toBe(0);
  expect(
    readFileSync(join(dir, 'writes'), 'utf8').trim().split('\n'),
  ).toHaveLength(13);
});
it('rejects duplicate or changed databases without recycling old plan secrets', () => {
  const { dir } = fixture(origin);
  const file = join(dir, '.wrangler/hosted/resources.json');
  const inputs = JSON.parse(readFileSync(file, 'utf8'));
  const again = () =>
    spawnSync(process.execPath, [prepare], {
      cwd: dir,
      encoding: 'utf8',
      env: { PATH: process.env.PATH },
    });
  expect(again().status).toBe(0);
  for (const databases of [
    ['0', '1', '1', '3'],
    ['4', '5', '6', '7'],
  ]) {
    writeFileSync(file, JSON.stringify({ ...inputs, databases }));
    expect(again().status).not.toBe(0);
  }
});
it.each(['public', 'schedule', 'auth', 'secret'])(
  'blocks tenant %s drift before migrations',
  (kind) => {
    const { dir } = fixture(origin);
    const cfg = plan(dir, 'tenant-1');
    if (kind === 'public') cfg.workers_dev = true;
    if (kind === 'schedule') cfg.triggers = { crons: ['0 * * * *'] };
    if (kind === 'auth') cfg.vars.DOMBOT_AUTH = 'external';
    if (kind === 'secret')
      writeFileSync(join(dir, '.wrangler/hosted/tenant-1-secrets.json'), '{}');
    writeFileSync(
      join(dir, '.wrangler/hosted/tenant-1.jsonc'),
      JSON.stringify(cfg),
    );
    expect(mockDeploy(dir, inventory()).status).not.toBe(0);
    expect(existsSync(join(dir, 'writes'))).toBe(false);
  },
);
