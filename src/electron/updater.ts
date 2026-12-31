import { app, autoUpdater } from 'electron';
import type { UpdaterState } from '../shared/ipc';
import { RELEASE_REPOSITORY } from '../shared/releases';

declare const __DOMBOT_MACOS_UPDATE_SIGNED__: boolean;

// Squirrel.Mac verifies the replacement against the installed application's
// signing requirement. Only signed releases can opt in, and the launching
// environment cannot redirect the updater to a different publisher or feed.
const FEED = `https://update.electronjs.org/${RELEASE_REPOSITORY}/darwin-${process.arch}/${encodeURIComponent(app.getVersion())}`;

let state: Omit<UpdaterState, 'supported' | 'unsupportedReason'> = {
  status: 'idle',
  error: null,
};
let wired = false;
let pending: ((s: UpdaterState) => void)[] = [];

/** Why this build can't update itself: null when it can, '' for a dev
 *  build (not worth a message), else a sentence for the user. */
function unsupportedReason(): string | null {
  if (!app.isPackaged) return '';
  if (process.platform === 'darwin') {
    if (!__DOMBOT_MACOS_UPDATE_SIGNED__)
      return 'This Mac build requires a manual download. In-place updates need a Developer ID signed release.';
    // Squirrel.Mac replaces the .app where it is; run from the disk image or a
    // quarantined location, that fails.
    return app.isInApplicationsFolder()
      ? null
      : 'Move DomBot to your Applications folder to update it in place.';
  }
  if (process.platform === 'win32')
    return 'Windows updates require a manual download until publisher verification is available.';
  return 'Linux packages update through a new download.';
}

function settle(next: Partial<typeof state>): void {
  state = { ...state, ...next };
  if (state.status === 'downloading') return;
  const waiting = pending;
  pending = [];
  for (const resolve of waiting) resolve(getUpdaterState());
}

function wire(): void {
  if (wired) return;
  wired = true;
  autoUpdater.setFeedURL({ url: FEED });
  autoUpdater.on('update-downloaded', () =>
    settle({ status: 'ready', error: null }),
  );
  autoUpdater.on('update-not-available', () =>
    settle({
      status: 'error',
      error: 'No newer build is published for this platform yet.',
    }),
  );
  autoUpdater.on('error', (err) =>
    settle({ status: 'error', error: err?.message || String(err) }),
  );
}

export function getUpdaterState(): UpdaterState {
  const reason = unsupportedReason();
  return {
    ...state,
    supported: reason === null,
    unsupportedReason: reason || null,
  };
}

/** Downloads the newest release; resolves when it's ready to install (or
 *  failed). A second call while downloading waits on the same download. */
export function downloadUpdate(): Promise<UpdaterState> {
  const current = getUpdaterState();
  if (!current.supported || state.status === 'ready')
    return Promise.resolve(current);
  const done = new Promise<UpdaterState>((resolve) => pending.push(resolve));
  if (state.status !== 'downloading') {
    wire();
    state = { ...state, status: 'downloading', error: null };
    // Squirrel checks the feed and, when there's an update, downloads it;
    // the events above report the outcome.
    try {
      autoUpdater.checkForUpdates();
    } catch (error) {
      settle({
        status: 'error',
        error: error instanceof Error ? error.message : String(error),
      });
    }
  }
  return done;
}

/** Quits and relaunches into the downloaded version. */
export function installUpdate(): void {
  if (unsupportedReason() !== null || state.status !== 'ready')
    throw new Error('No update is ready yet.');
  autoUpdater.quitAndInstall();
}
