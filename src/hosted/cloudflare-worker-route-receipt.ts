import { z } from 'zod';
import { readBoundedUtf8 } from '../shared/bounded-utf8';

const routeId = z.string().min(1).max(32);
const successReplySchema = z.object({
  success: z.literal(true),
  errors: z.array(z.unknown()).length(0).optional(),
});
const routeCreateReplySchema = successReplySchema.extend({
  result: z.object({
    id: routeId,
    pattern: z.string(),
    script: z.string(),
  }),
});
const routeListItem = z.object({
  id: routeId,
  pattern: z.string(),
  script: z.string().nullish(),
});
const routeListReplySchema = successReplySchema.extend({
  result: z.array(routeListItem).max(2000),
  result_info: z
    .object({
      count: z.number().int().nonnegative().optional(),
      total_count: z.number().int().nonnegative().optional(),
      page: z.literal(1).optional(),
      total_pages: z.number().int().min(0).max(1).optional(),
      per_page: z.number().int().positive().optional(),
    })
    .strict()
    .optional(),
});
const routeDeleteReplySchema = successReplySchema.extend({
  result: z.object({ id: routeId.optional() }).nullish(),
});

async function readRouteReply(
  response: Response,
  byteLimit: number,
): Promise<unknown> {
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  try {
    return JSON.parse(await readBoundedUtf8(response.body, byteLimit));
  } catch {
    return null;
  }
}

/** The Worker route create endpoint documents HTTP 200 with one exact receipt. */
export async function readCloudflareWorkerRouteReceipt(response: Response) {
  const reply = routeCreateReplySchema.safeParse(
    await readRouteReply(response, 8192),
  );
  return reply.success ? reply.data.result : null;
}

export async function readCloudflareWorkerRoutes(response: Response) {
  const reply = routeListReplySchema.safeParse(
    await readRouteReply(response, 1000000),
  );
  if (!reply.success) return null;
  const { result, result_info } = reply.data;
  if (
    (result_info?.count !== undefined && result_info.count !== result.length) ||
    (result_info?.total_count !== undefined &&
      result_info.total_count !== result.length) ||
    (result_info?.per_page !== undefined &&
      result_info.per_page < result.length) ||
    new Set(result.map(({ id }) => id)).size !== result.length
  )
    return null;
  return result;
}

export async function removeCloudflareWorkerRoute(
  expected: { id: string; pattern: string; script: string },
  readRoutes: () => Promise<z.infer<typeof routeListItem>[]>,
  sendDelete: (path: string) => Promise<Response>,
) {
  const match = (routes: z.infer<typeof routeListItem>[]) =>
    routes.find(({ id }) => id === expected.id);
  const current = match(await readRoutes());
  if (!current) return 'removed';
  if (
    current.pattern !== expected.pattern ||
    current.script !== expected.script
  )
    return 'mismatch';
  const response = await sendDelete(
    '/workers/routes/' + encodeURIComponent(expected.id),
  );
  const reply = routeDeleteReplySchema.safeParse(
    await readRouteReply(response, 8192),
  );
  if (!reply.success) return 'unknown';
  const id = reply.data.result?.id;
  if (id !== undefined) return id === expected.id ? 'removed' : 'unknown';
  return match(await readRoutes()) ? 'unknown' : 'removed';
}
