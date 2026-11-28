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
    isCurrent: () => authority.isCurrent([enablement]),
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
