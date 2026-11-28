import { z } from 'zod';
import { readBoundedUtf8 } from '../shared/bounded-utf8';

const routeCreateReplySchema = z.object({
  success: z.literal(true),
  errors: z.array(z.unknown()).length(0).optional(),
  result: z.object({
    id: z.string().min(1).max(32),
    pattern: z.string(),
    script: z.string(),
  }),
});

/** The Worker route create endpoint documents HTTP 200 with one exact receipt. */
export async function readCloudflareWorkerRouteReceipt(response: Response) {
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {});
    return null;
  }
  try {
    const body = await readBoundedUtf8(response.body, 8192);
    const reply = routeCreateReplySchema.safeParse(JSON.parse(body));
    return reply.success ? reply.data.result : null;
  } catch {
    return null;
  }
}
