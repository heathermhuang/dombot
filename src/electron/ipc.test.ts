import { expect, it, vi } from 'vitest';
import { registerIpcHandlers } from './ipc';
import { IpcRequests } from '../shared/ipc-requests';
import { isAllowedRendererNavigation } from './navigation';

const hooks = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown) => Promise<string>>(),
  ping: vi.fn(async () => 'pong'),
}));
vi.mock('electron', () => ({
  ipcMain: {
    handle: (channel: string, fn: (event: unknown) => Promise<string>) =>
      hooks.handlers.set(channel, fn),
  },
}));
vi.mock('./api', () => ({ electronApi: { ping: {} } }));
vi.mock('../core/api', () => ({ invoke: hooks.ping }));

it('only invokes methods for the current main frame of a registered application window', async () => {
  const entry = 'file:///fixture/index.html';
  const frame = { url: entry + '#/settings' };
  const sender = { mainFrame: frame, isDestroyed: () => false };
  const registered = new WeakSet<object>([sender]);
  registerIpcHandlers(registered, (url: string) =>
    isAllowedRendererNavigation(url, entry),
  );
  const ping = hooks.handlers.get(IpcRequests.ping[0])!;
  for (const event of [
    { sender, senderFrame: null },
    { sender, senderFrame: { ...frame } },
    { sender: { ...sender }, senderFrame: frame },
  ]) {
    await expect(Promise.resolve().then(() => ping(event))).rejects.toThrow(
      /sender/i,
    );
  }
  frame.url = 'file:///fixture/other.html';
  await expect(
    Promise.resolve().then(() => ping({ sender, senderFrame: frame })),
  ).rejects.toThrow(/sender/i);
  expect(hooks.ping).not.toHaveBeenCalled();
  frame.url = entry + '#/settings';
  expect(await ping({ sender, senderFrame: frame })).toBe('pong');
});
