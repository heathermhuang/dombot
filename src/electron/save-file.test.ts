import { expect, it, vi } from 'vitest';
import { electronApi } from './api';
const dialog = vi.hoisted(() => ({
  showSaveDialog: vi.fn(async () => ({ canceled: true })),
}));
vi.mock('electron', () => ({
  app: { getVersion: () => 'test' },
  dialog,
  BrowserWindow: { getFocusedWindow: () => null, getAllWindows: () => [] },
}));

it.each([
  ['folder/report.csv', 'report.csv'],
  ['C:\\folder\\data.json', 'data.json'],
  ['..', 'export.json'],
  ['NUL.csv', 'export.csv'],
  ['report.csv', 'report.csv'],
])('uses only a safe suggested filename for %s', async (name, expected) => {
  expect(await electronApi.saveTextFile.handler('', name)).toEqual({
    saved: false,
  });
  expect(dialog.showSaveDialog).toHaveBeenLastCalledWith(
    expect.objectContaining({ defaultPath: expected }),
  );
});
