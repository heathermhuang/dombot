import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  activationDelay,
  nextActivation,
  setupLinks,
  connectionMessage,
} from '../src/registrar-setup.ts';

const rejected = { status: 422, code: 'dynadot_key_rejected' };
test('only an explicit unsaved Dynadot rejection starts activation checks', () => {
  for (const status of [401, 403, 429, 500, 503, 0]) {
    assert.equal(
      nextActivation('dynadot', { ...rejected, status }, 0, 0, 0),
      undefined,
    );
  }
  assert.equal(nextActivation('dynadot', { status: 422 }, 0, 0, 0), undefined);
  assert.equal(nextActivation('porkbun', rejected, 0, 0, 0), undefined);
});
test('initial connection plus at most five retries with a check at ten minutes', () => {
  let attempt = 0,
    now = 0;
  for (const due of [30, 60, 180, 300, 600]) {
    const wait = nextActivation('dynadot', rejected, 0, attempt, now);
    assert.equal(wait.due, due * 1000);
    assert.equal(activationDelay(wait, now), wait.due - now);
    now = wait.due + 2;
    attempt = wait.attempt;
  }
  assert.equal(nextActivation('dynadot', rejected, 0, attempt, now), undefined);
});
test('one foreground check skips missed timers and a stale form cannot replay', () => {
  const wait = nextActivation('dynadot', rejected, 0, 0, 0);
  assert.equal(activationDelay(wait, 200000), 0);
  assert.equal(nextActivation('dynadot', rejected, 0, 1, 200000).due, 300000);
  assert.equal(activationDelay(wait, 800000), null);
  assert.equal(activationDelay(wait, -10), null);
});
test('sample never links out, older catalogs still offer Dynadot settings', () => {
  const provider = { id: 'dynadot' };
  assert.deepEqual(setupLinks(provider, true), []);
  const [link] = setupLinks(provider, false);
  assert.equal(
    link.url,
    'https://www.dynadot.com/account/domain/setting/api.html',
  );
  const bad = [
    'javascript:alert(0)',
    'http://example.org',
    '//example.org',
    'https://a@b.com',
    'broken',
  ];
  assert.deepEqual(
    setupLinks(
      { ...provider, links: [link, ...bad.map((url) => ({ url }))] },
      false,
    ),
    [link],
  );
});
test('never conflate a saved account with a successful inventory read', () => {
  for (const value of [undefined, null, -1, 1.5])
    assert.match(connectionMessage('Dynadot', value), /unconfirmed/);
  assert.match(connectionMessage('Dynadot', 0), /No domains/);
  assert.match(connectionMessage('Dynadot', 1), /1 domain synced/);
  assert.match(connectionMessage('Dynadot', 52), /52 domains synced/);
});
