import type { registrarRouteSnapshot } from './accounts';
import { captureRegistrarConnection } from './credentials';
import { registrarEnablementWriteCheck } from './registrar-state';
import { sha256Hex } from '../../shared/sha256';

export async function captureRoutedRegistrarAuthority(
  accountId: string,
  route: ReturnType<typeof registrarRouteSnapshot>,
) {
  const authority = await captureRegistrarConnection(
    accountId,
    route.checks,
    route.isHostCurrent,
  );
  if (!authority) return null;
  const enablement = registrarEnablementWriteCheck(accountId);
  return {
    ...authority,
    routeIsCurrent: authority.isCurrent,
    async isCurrent() {
      if (await authority.isCurrent([enablement])) return true;
      // A sibling toggle can replace the shared enablement row while the
      // predicates are being assembled. Refresh the projections once, with
      // the original credential version still pinned.
      return authority.condition ? authority.isCurrent([enablement]) : false;
    },
    async version(): Promise<string | null> {
      const credentials = await authority.version();
      return credentials
        ? sha256Hex(
            JSON.stringify(['registrar-route-v1', credentials, route.identity]),
          )
        : null;
    },
  };
}
