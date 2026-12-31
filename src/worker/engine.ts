import { refreshPortalQuotes } from './dynadot-portal';
import worker, { readAdminInventory, enrolledPrices } from './index';
import { readSyncMonitor } from './sync-monitor';
import { maintenanceState } from './maintenance';
import type { DomBotEngine, DomBotEnvironment } from './engine-contract';
import { mcpPreflight as admitMcp } from './mcp-preflight';

const engine: DomBotEngine = {
  refreshPortalQuotes,
  enrolledPrices,
  maintenanceState,
  syncMonitor: readSyncMonitor,
  adminInventory: readAdminInventory,
  fetch: async (request, env, context) =>
    worker.fetch(request, env, {
      waitUntil: (work) => context.waitUntil(work),
      passThroughOnException() {},
      props: {},
    }),
  scheduled: (event, env) => worker.scheduled(event, env),
};
export default engine;
export const mcpPreflight = (request: Request, env: DomBotEnvironment) =>
  admitMcp(request, env);
export type {
  DomBotEngine,
  DomBotEnvironment,
  DomBotContext,
  DomBotSchedule,
} from './engine-contract';
