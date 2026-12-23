import { app } from 'electron';

/** Only a confirmed development Electron process may enable test shortcuts. */
export function developmentSetting(
  key:
    | 'DOMBOT_MCP_TOKEN'
    | 'DOMBOT_MCP_AUTOAPPROVE'
    | 'DOMBOT_ALLOW_PLAINTEXT_CREDENTIALS',
): string | undefined {
  return app.isPackaged === false ? process.env[key] : undefined;
}

/** The stdio process inherits the AI client's environment. Never forward its
 * credentials, runtime injection settings, executable search path or proxies. */
export function childLaunchEnvironment(
  source: NodeJS.ProcessEnv = process.env,
): NodeJS.ProcessEnv {
  const child: NodeJS.ProcessEnv = {};
  for (const key of [
    'HOME',
    'USER',
    'LOGNAME',
    'LANG',
    'LC_ALL',
    'LC_CTYPE',
    'TMPDIR',
    'TMP',
    'TEMP',
    'DISPLAY',
    'WAYLAND_DISPLAY',
    'XAUTHORITY',
    'XDG_RUNTIME_DIR',
    'XDG_SESSION_TYPE',
    'SystemRoot',
    'WINDIR',
    'USERPROFILE',
    'APPDATA',
    'LOCALAPPDATA',
    'HOMEDRIVE',
    'HOMEPATH',
  ]) {
    const value = source[key];
    if (value !== undefined) child[key] = value;
  }
  // Preserve the Linux desktop keyring connection without inheriting an
  // executable or remote D-Bus transport.
  const address = source.DBUS_SESSION_BUS_ADDRESS;
  if (address && /^unix:path=\/[a-zA-Z0-9/_.-]+$/.test(address))
    child.DBUS_SESSION_BUS_ADDRESS = address;
  return child;
}
