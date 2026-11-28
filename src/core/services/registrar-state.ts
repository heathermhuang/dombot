import { captureNamespaceCondition, Namespace } from '../storage/namespace';

// Absence means enabled. The persisted list keeps existing settings and
// backups compatible while individual changes merge by account identity.
const store = new Namespace<string[]>('registrars');
const DISABLED_KEY = 'disabled';

function isEnabled(disabled: unknown, accountId: string): boolean {
  return (
    disabled === null ||
    (Array.isArray(disabled) && !disabled.includes(accountId))
  );
}

/** Request-local projection for account resolution and portfolio reads. */
export function isRegistrarEnabled(accountId: string): boolean {
  return isEnabled(store.get(DISABLED_KEY) ?? null, accountId);
}

/** Check committed enablement before an external registrar operation. */
export async function isRegistrarEnabledForDispatch(
  accountId: string,
): Promise<boolean> {
  const checked = captureNamespaceCondition(
    registrarEnablementWriteCheck(accountId),
  );
  if (checked) return (await checked) !== null;
  return isEnabled(
    (await store.readPersistedKey(DISABLED_KEY)) ?? null,
    accountId,
  );
}

export function registrarEnablementWriteCheck(accountId: string) {
  return store.writeCheck(DISABLED_KEY, (disabled) =>
    isEnabled(disabled, accountId),
  );
}

/** Reevaluate the selected account at publication, using the latest list. */
export function registrarEnablementCheck(accountId: string) {
  return store.collectionCheck((values) =>
    isEnabled(
      Object.hasOwn(values, DISABLED_KEY) ? values[DISABLED_KEY] : null,
      accountId,
    ),
  );
}

/** Refresh the projection after observing a concurrent toggle. */
export function refreshRegistrarEnablement(): Promise<void> {
  return store.load();
}

/** Change only this account, preserving concurrent changes to other accounts. */
export function setRegistrarEnabled(
  accountId: string,
  enabled: boolean,
): Promise<void> {
  return store.update(DISABLED_KEY, (current) => {
    const disabled = new Set(current);
    if (enabled) disabled.delete(accountId);
    else disabled.add(accountId);
    return [...disabled];
  });
}
