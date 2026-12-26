import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  defaultsFor,
  choicesForPhone,
  permissionState,
  preferenceKey,
  enrollAlerts,
} from '../src/alert-preferences.ts';

const initial = {
  renewals: true,
  buyers: true,
  quiet: true,
  zone: 'Asia/Singapore',
};
const off = { ...initial, renewals: false, buyers: false };
function phone(extra = {}) {
  const calls = [];
  const input = {
    preferences: initial,
    remote: true,
    enrolled: false,
    saved: null,
    refreshToken: false,
    manual: false,
    current: () => true,
    permission: async () => {
      calls.push('permission');
      return 'undetermined';
    },
    prompt: async () => {
      calls.push('prompt');
      return true;
    },
    deviceToken: async () => {
      calls.push('token');
      return 'native-device';
    },
    save: async (preferences, token) => {
      calls.push({ preferences, token });
    },
    ...extra,
  };
  return { calls, run: () => enrollAlerts(input) };
}

test('first login and existing phones without a preference automatically enroll both categories after permission', async () => {
  assert.deepEqual(defaultsFor(initial.zone), initial);
  assert.deepEqual(choicesForPhone(null, null, initial.zone), initial);
  const { run, calls } = phone();
  assert.equal(await run(), 'push');
  assert.deepEqual(calls, [
    'permission',
    'prompt',
    'token',
    { preferences: initial, token: 'native-device' },
  ]);
});

test('an existing system grant needs no prompt, and an ordinary refresh needs no write', async () => {
  const existing = phone({ permission: async () => 'granted' });
  assert.equal(await existing.run(), 'push');
  assert.deepEqual(existing.calls, [
    'token',
    { preferences: initial, token: 'native-device' },
  ]);
  const reload = phone({
    permission: async () => 'granted',
    saved: initial,
    enrolled: true,
  });
  assert.equal(await reload.run(), 'push');
  assert.deepEqual(reload.calls, []);
});

test('a denied prompt or system block never sends a device token or falsely registers', async () => {
  const denied = phone({ prompt: async () => false });
  assert.equal(await denied.run(), 'blocked');
  assert.deepEqual(denied.calls, ['permission']);
  const blocked = phone({ permission: async () => 'denied' });
  assert.equal(await blocked.run(), 'blocked');
  assert.deepEqual(blocked.calls, []);
});

test('preserve explicit opt-outs across sign-in and keep portfolio preferences isolated', async () => {
  assert.notEqual(preferenceKey('work'), preferenceKey('home'));
  assert.deepEqual(
    choicesForPhone(null, JSON.stringify(off), initial.zone),
    off,
  );
  assert.deepEqual(
    choicesForPhone(off, JSON.stringify(initial), initial.zone),
    off,
  );
  const disabled = phone({ preferences: off });
  assert.equal(await disabled.run(), 'off');
  assert.deepEqual(disabled.calls, []);
  const disable = phone({ preferences: off, manual: true, enrolled: true });
  assert.equal(await disable.run(), 'off');
  assert.deepEqual(disable.calls, [{ preferences: off, token: null }]);
  assert.throws(() => choicesForPhone(null, '{}', 'UTC'));
});

test('token renewals and local-only reminders preserve user choices including quiet hours', async () => {
  const partial = { ...initial, quiet: false, buyers: false };
  const refresh = phone({
    preferences: partial,
    saved: partial,
    enrolled: true,
    refreshToken: true,
    permission: async () => 'granted',
  });
  assert.equal(await refresh.run(), 'push');
  assert.deepEqual(refresh.calls, [
    'token',
    { preferences: partial, token: 'native-device' },
  ]);
  const local = phone({ remote: false, permission: async () => 'granted' });
  assert.equal(await local.run(), 'local');
  assert.deepEqual(local.calls, [
    { preferences: { ...initial, buyers: false }, token: null },
  ]);
});

test('a session change during the permission prompt or token lookup cancels the write', async () => {
  let current = true;
  const changed = phone({
    current: () => current,
    prompt: async () => {
      current = false;
      return true;
    },
  });
  assert.equal(await changed.run(), 'pending');
  assert.deepEqual(changed.calls, ['permission']);
  current = true;
  const changedAgain = phone({
    current: () => current,
    deviceToken: async () => {
      current = false;
      return 'old';
    },
  });
  assert.equal(await changedAgain.run(), 'pending');
  assert.deepEqual(changedAgain.calls, ['permission', 'prompt']);
});

test('Android gets a first prompt even when the system has not yet distinguished denial, then respects the response', () => {
  const denied = { granted: false, status: 'denied', canAskAgain: true };
  assert.equal(permissionState(denied, true, false, false), 'undetermined');
  assert.equal(permissionState(denied, true, true, false), 'denied');
  assert.equal(permissionState(denied, false, false, false), 'denied');
  assert.equal(
    permissionState({ ...denied, canAskAgain: false }, true, false, true),
    'denied',
  );
  assert.equal(
    permissionState({ ...denied, granted: true }, true, true, false),
    'granted',
  );
});
