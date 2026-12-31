import { afterEach, expect, it, vi } from 'vitest';
const app = vi.hoisted(() => ({ isPackaged: true }));
vi.mock('electron', () => ({
  app,
  safeStorage: {
    isEncryptionAvailable: () => true,
    getSelectedStorageBackend: () => 'basic_text',
    encryptString: () => Buffer.from('unsafe'),
  },
}));
import {
  plaintextCredentialsAllowed,
  safeStorageCipher,
} from './storage/safe-storage-cipher';
afterEach(() => {
  app.isPackaged = true;
  vi.unstubAllEnvs();
});
it('refuses plaintext credential environment overrides outside development', () => {
  vi.stubEnv('DOMBOT_ALLOW_PLAINTEXT_CREDENTIALS', '1');
  expect(plaintextCredentialsAllowed()).toBe(false);
  app.isPackaged = false;
  expect(plaintextCredentialsAllowed()).toBe(true);
});
it('refuses Linux basic_text even when encryption reports available', async () => {
  const platform = Object.getOwnPropertyDescriptor(process, 'platform')!;
  try {
    Object.defineProperty(process, 'platform', { value: 'linux' });
    await expect(safeStorageCipher.seal('fixture')).rejects.toThrow(
      /encryption is unavailable/,
    );
  } finally {
    Object.defineProperty(process, 'platform', platform);
  }
});
it('launches the desktop with only required system and session variables', async () => {
  const { childLaunchEnvironment } = await import('./packaged-environment');
  const child = childLaunchEnvironment({
    HOME: '/Users/local',
    LANG: 'en_US.UTF-8',
    DISPLAY: ':0',
    SystemRoot: 'C:\\Windows',
    PATH: '/untrusted',
    NODE_OPTIONS: 'test',
    ELECTRON_RUN_AS_NODE: '1',
    LD_PRELOAD: 'test',
    DYLD_INSERT_LIBRARIES: 'test',
    DOMBOT_MCP_AUTOAPPROVE: '1',
    DOMBOT_UPDATE_FEED_URL: 'test',
    AWS_SECRET_ACCESS_KEY: 'fixture',
    HTTPS_PROXY: 'test',
    DBUS_SESSION_BUS_ADDRESS: 'unixexec:path=fixture',
  });
  expect(child).toEqual({
    HOME: '/Users/local',
    LANG: 'en_US.UTF-8',
    DISPLAY: ':0',
    SystemRoot: 'C:\\Windows',
  });
});
