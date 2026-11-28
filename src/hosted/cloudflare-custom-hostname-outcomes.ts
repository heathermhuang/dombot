import { z } from 'zod';
import { readBoundedUtf8 } from '../shared/bounded-utf8';

const failureSchema = z.object({
  success: z.literal(false),
  result: z.null().optional(),
  errors: z
    .array(z.object({ code: z.number().int() }))
    .min(1)
    .max(32),
});

// Documented Cloudflare custom hostname input, authentication and entitlement
// errors reject the request before creating the hostname.
const creationRejectionCodes = new Map<number, ReadonlySet<number>>([
  [
    400,
    new Set([
      1400, 1402, 1403, 1407, 1408, 1409, 1410, 1411, 1412, 1432, 1433, 1434,
    ]),
  ],
  [401, new Set([1000, 1001, 1002, 1003, 1004, 1005])],
  [403, new Set([1404, 1405, 1413, 1414])],
]);

function classifyCloudflareCustomHostnameFailure(
  status: number,
  body: unknown,
) {
  const failure = failureSchema.safeParse(body);
  if (!failure.success) return 'unknown';
  const { errors } = failure.data;
  if (status === 404 && errors.length === 1 && errors[0].code === 1436)
    return 'missing';
  const rejected = creationRejectionCodes.get(status);
  return rejected && errors.every(({ code }) => rejected.has(code))
    ? 'rejected'
    : 'unknown';
}

export async function readCloudflareCustomHostnameFailure(response: Response) {
  try {
    const text = await readBoundedUtf8(response.body, 8192);
    return classifyCloudflareCustomHostnameFailure(
      response.status,
      JSON.parse(text),
    );
  } catch {
    return 'unknown';
  }
}

const deletionResultSchema = z.object({ id: z.string().optional() }).strict();
const deletionEnvelopeSchema = z.object({
  success: z.literal(true),
  errors: z.array(z.unknown()).length(0).optional(),
  result: deletionResultSchema.nullish(),
});

export async function readCloudflareCustomHostnameDeletion(
  response: Response,
  retainedId: string,
) {
  if (response.status === 404)
    return (await readCloudflareCustomHostnameFailure(response)) === 'missing'
      ? 'removed'
      : 'unknown';
  if (response.status !== 200) {
    await response.body?.cancel().catch(() => {});
    return 'unknown';
  }
  try {
    const body: unknown = JSON.parse(
      await readBoundedUtf8(response.body, 8192),
    );
    const envelope = deletionEnvelopeSchema.safeParse(body);
    const direct = deletionResultSchema.safeParse(body);
    if (!envelope.success && !direct.success) return 'unknown';
    const id = envelope.success ? envelope.data.result?.id : direct.data?.id;
    return id === undefined
      ? 'verify'
      : id === retainedId
        ? 'removed'
        : 'unknown';
  } catch {
    return 'unknown';
  }
}
