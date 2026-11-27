import { beforeEach, describe, expect, it, vi } from 'vitest';
import { IpcEvents, type DombotApi } from './shared/ipc';
import { IpcRequests } from './shared/ipc-requests';

const electron = vi.hoisted(() => ({
  exposeInMainWorld: vi.fn<(key: string, value: DombotApi) => void>(),
  invoke: vi.fn(),
  on: vi.fn(),
  removeListener: vi.fn(),
}));

vi.mock('electron', () => ({
  contextBridge: { exposeInMainWorld: electron.exposeInMainWorld },
  ipcRenderer: electron,
}));

await import('./preload');
const api = electron.exposeInMainWorld.mock.calls[0][1];

beforeEach(() => {
  electron.invoke.mockReset();
  electron.on.mockClear();
  electron.removeListener.mockClear();
});

describe('desktop preload contract', () => {
  it('exposes the API object without exposing the transport', () => {
    expect(electron.exposeInMainWorld.mock.calls.map(([key]) => key)).toEqual([
      'api',
    ]);
    expect(api).not.toHaveProperty('invoke');
    expect(api).not.toHaveProperty('on');
  });

  it('exposes exactly the registered request and event names with unique request channels', () => {
    const requests = Object.keys(IpcRequests);
    const events = Object.keys(IpcEvents).map(
      (event) => 'on' + event.charAt(0).toUpperCase() + event.slice(1),
    );
    expect(Object.keys(api).sort()).toEqual([...requests, ...events].sort());
    expect(
      new Set(Object.values(IpcRequests).map(([channel]) => channel)).size,
    ).toBe(requests.length);
  });

  it('pads omitted fixed arguments and discards surplus arguments', async () => {
    await api.getDomainDetail('dynadot', 'sample.example');
    expect(electron.invoke).toHaveBeenLastCalledWith(
      'registrar:getDomainDetail',
      'dynadot',
      'sample.example',
      undefined,
      undefined,
      undefined,
    );
    Reflect.apply(api.getDomainDetail, undefined, [
      'dynadot',
      'sample.example',
      false,
      null,
      true,
      'surplus',
    ]);
    expect(electron.invoke).toHaveBeenLastCalledWith(
      'registrar:getDomainDetail',
      'dynadot',
      'sample.example',
      false,
      null,
      true,
    );
  });

  it('keeps the desktop proxy settings request unfiltered', async () => {
    await api.getProxySettings(true);
    expect(electron.invoke).toHaveBeenCalledExactlyOnceWith('proxy:get');
  });

  it('forwards variadic arguments and leaves the transport result or rejection intact', async () => {
    const result = Promise.resolve({ success: false, message: 'fixture' });
    electron.invoke.mockReturnValueOnce(result);
    expect(api.testRegistrarAccount('dynadot', 'account')).toBe(result);
    expect(electron.invoke).toHaveBeenLastCalledWith(
      'registrar:testAccount',
      'dynadot',
      'account',
    );
    const error = new Error('fixture rejection');
    electron.invoke.mockRejectedValueOnce(error);
    await expect(api.testRegistrarAccount('dynadot')).rejects.toBe(error);
  });

  it('strips Electron events, forwards only the declared payload, and unsubscribes', () => {
    const changed = vi.fn();
    const progress = vi.fn();
    const unsubscribeChanged = api.onPortfolioChanged(changed);
    const unsubscribeProgress = api.onBulkProgress(progress);
    const [changedChannel, changedListener] = electron.on.mock.calls[0];
    const [progressChannel, progressListener] = electron.on.mock.calls[1];
    expect(changedChannel).toBe('portfolio:changed');
    expect(progressChannel).toBe('bulk:progress');

    const event = { sender: 'private' };
    const payload = { done: 1 };
    changedListener(event, payload);
    progressListener(event, payload, 'surplus');
    expect(changed).toHaveBeenCalledExactlyOnceWith();
    expect(progress).toHaveBeenCalledExactlyOnceWith(payload);

    unsubscribeChanged();
    unsubscribeProgress();
    expect(electron.removeListener.mock.calls).toEqual([
      [changedChannel, changedListener],
      [progressChannel, progressListener],
    ]);
  });
});
