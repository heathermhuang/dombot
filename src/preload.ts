// Preload script: the only bridge between the sandboxed renderer and the main
// process. With contextIsolation enabled, nothing here leaks into the page
// except the explicitly exposed `window.api` object.
// https://www.electronjs.org/docs/latest/tutorial/process-model#preload-scripts

import { contextBridge, ipcRenderer } from 'electron';
import {
  IpcEvents,
  type ApiMethodName,
  type BulkJob,
  type BulkProgress,
  type DombotApi,
} from './shared/ipc';

import { IpcRequests } from './shared/ipc-requests';

const requests = Object.fromEntries(
  Object.entries(IpcRequests).map(([method, [channel, count]]) => [
    method,
    (...args: unknown[]) =>
      ipcRenderer.invoke(
        channel,
        ...(count === 'provided'
          ? args
          : Array.from({ length: count }, (_, index) => args[index])),
      ),
  ]),
) as Pick<DombotApi, ApiMethodName>;

const api: DombotApi = {
  ...requests,
  onBulkProgress: (callback) => {
    const listener = (_e: unknown, p: BulkProgress) => callback(p);
    ipcRenderer.on(IpcEvents.bulkProgress, listener);
    return () => ipcRenderer.removeListener(IpcEvents.bulkProgress, listener);
  },
  onBulkFinished: (callback) => {
    const listener = (_e: unknown, job: BulkJob) => callback(job);
    ipcRenderer.on(IpcEvents.bulkFinished, listener);
    return () => ipcRenderer.removeListener(IpcEvents.bulkFinished, listener);
  },
  onApprovalsChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on(IpcEvents.approvalsChanged, listener);
    return () =>
      ipcRenderer.removeListener(IpcEvents.approvalsChanged, listener);
  },
  onPortfolioChanged: (callback) => {
    const listener = () => callback();
    ipcRenderer.on(IpcEvents.portfolioChanged, listener);
    return () =>
      ipcRenderer.removeListener(IpcEvents.portfolioChanged, listener);
  },
  onSyncRequested: (callback) => {
    const listener = () => callback();
    ipcRenderer.on(IpcEvents.syncRequested, listener);
    return () => ipcRenderer.removeListener(IpcEvents.syncRequested, listener);
  },
  onNavigateRequested: (callback) => {
    const listener = (_e: unknown, route: string) => callback(route);
    ipcRenderer.on(IpcEvents.navigateRequested, listener);
    return () =>
      ipcRenderer.removeListener(IpcEvents.navigateRequested, listener);
  },
};

contextBridge.exposeInMainWorld('api', api);
