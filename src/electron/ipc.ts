import { BrowserWindow, ipcMain } from 'electron';
import { IpcEvents, type ApiMethodName } from '../shared/ipc';
import { IpcRequests } from '../shared/ipc-requests';
import { invoke } from '../core/api';
import { onCoreEvent } from '../core/events';
import { electronApi } from './api';

/**
 * Registers every `ipcMain.handle` responder from the API table: one loop,
 * using the same channel registry as the preload bridge. Arguments are
 * validated against the method's schema before the handler runs (an ApiValidationError
 * rejects the invoke, which the renderer sees as a thrown error).
 * Call once, after the app is ready and storage is hydrated.
 */
export function registerIpcHandlers(
  renderers: Pick<WeakSet<Electron.WebContents>, 'has'>,
  allowed: (url: string) => boolean,
): void {
  for (const name of Object.keys(electronApi) as ApiMethodName[]) {
    ipcMain.handle(IpcRequests[name][0], (event, ...args: unknown[]) => {
      const { sender, senderFrame } = event;
      if (
        !senderFrame ||
        !renderers.has(sender) ||
        sender.isDestroyed() ||
        senderFrame !== sender.mainFrame ||
        !allowed(senderFrame.url)
      )
        throw new Error('Untrusted IPC sender');
      return invoke(name, electronApi[name], args);
    });
  }

  // When a new MCP connection needs approval, surface the app window and tell
  // the renderer to refresh its pending list.
  onCoreEvent('approvalsChanged', () => {
    const windows = BrowserWindow.getAllWindows();
    if (windows.length > 0) {
      const win = windows[0];
      if (win.isMinimized()) win.restore();
      win.show();
      win.focus();
    }
    for (const win of windows) {
      win.webContents.send(IpcEvents.approvalsChanged);
    }
  });
}
