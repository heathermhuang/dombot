import type { AppSettings } from '../../shared/ipc';
import { isRateCurrency } from '../../shared/currencies';
import {
  DEFAULT_CURRENCY,
  DEFAULT_NUMBER_FORMAT,
  isNumberFormatId,
} from '../../shared/money';
import { Namespace } from '../storage/namespace';
import { SETTINGS_NAMESPACE } from '../storage/names';
import { isMcpEnabled, MCP_ENABLED_KEY } from '../mcp/storage-contract';

// User-adjustable settings, one storage key per setting in the `settings`
// namespace. Like folders and the pricing overrides (and unlike the caches in
// cache.ts), this is user data and is never cleared by "Clear cache".

const DEFAULTS: AppSettings = {
  autoSyncIntervalMinutes: 24 * 60, // 24 hours
  recentNameservers: [],
  [MCP_ENABLED_KEY]: false,
  preferredCurrency: DEFAULT_CURRENCY,
  numberFormat: DEFAULT_NUMBER_FORMAT,
  updateChecks: true,
};

/** How many recent nameserver sets to keep. */
const MAX_RECENT_NAMESERVERS = 3;

const store = new Namespace<unknown>(SETTINGS_NAMESPACE);

/** Merge over defaults and coerce to valid values, defending against a
 *  hand-edited or partial store. */
function normalize(raw: Partial<AppSettings>): AppSettings {
  const minutes = Number(raw.autoSyncIntervalMinutes);
  const recent = Array.isArray(raw.recentNameservers)
    ? raw.recentNameservers
        .filter(
          (set): set is string[] =>
            Array.isArray(set) &&
            set.length > 0 &&
            set.every((h) => typeof h === 'string'),
        )
        .slice(0, MAX_RECENT_NAMESERVERS)
    : DEFAULTS.recentNameservers;
  return {
    autoSyncIntervalMinutes:
      Number.isFinite(minutes) && minutes >= 0
        ? Math.floor(minutes)
        : DEFAULTS.autoSyncIntervalMinutes,
    recentNameservers: recent,
    [MCP_ENABLED_KEY]: isMcpEnabled(raw[MCP_ENABLED_KEY]),
    // One of the 30 DomBot converts; one saved before the limit reads as USD.
    preferredCurrency:
      typeof raw.preferredCurrency === 'string' &&
      isRateCurrency(raw.preferredCurrency.trim().toUpperCase())
        ? raw.preferredCurrency.trim().toUpperCase()
        : DEFAULTS.preferredCurrency,
    numberFormat: isNumberFormatId(raw.numberFormat)
      ? raw.numberFormat
      : DEFAULTS.numberFormat,
    updateChecks:
      typeof raw.updateChecks === 'boolean'
        ? raw.updateChecks
        : DEFAULTS.updateChecks,
  };
}

/** Whether a key has ever been written (vs. showing its default). Lets a host
 *  pick a one-time default for an upgrade, e.g. keep MCP on for an install
 *  that already has paired clients. */
export function isSettingStored(key: keyof AppSettings): boolean {
  return store.has(key);
}

type SettingsListener = (next: AppSettings, prev: AppSettings) => void;
const listeners = new Set<SettingsListener>();

/** Hosts subscribe to react to a change live (start/stop the MCP server). */
export function onSettingsChanged(listener: SettingsListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** The current settings (defaults merged in). */
export function getSettings(): AppSettings {
  return normalize(store.all() as Partial<AppSettings>);
}

/** Patches settings (coercing to valid values) and returns the result. */
export function updateSettings(patch: Partial<AppSettings>): AppSettings {
  const prev = getSettings();
  const next = normalize({ ...prev, ...patch });
  // Persist only the requested fields. An unrelated setting must never
  // restore an older security toggle read by another host/request.
  for (const key of Object.keys(patch) as (keyof AppSettings)[])
    if (Object.prototype.hasOwnProperty.call(next, key))
      void store.set(key, next[key]);
  notifySettingsChanged(next, prev);
  return next;
}

/** Tells listeners settings moved from `prev` to `next` — for changes that
 *  bypass `updateSettings` (a data import replacing the store). */
export function notifySettingsChanged(
  next: AppSettings,
  prev: AppSettings,
): void {
  for (const l of listeners) {
    try {
      l(next, prev);
    } catch (err) {
      console.error('[settings] listener threw', err);
    }
  }
}
