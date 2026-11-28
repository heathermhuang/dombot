import { z } from 'zod';

export const salesRateLimitCodeSchema = z.enum([
  'E_RATE_LIMIT_EXCEEDED',
  'E_DAILY_LIMIT_EXCEEDED',
]);
export const SALES_RATE_LIMIT_RETRY_MS = 3600_000;

const salesSuppressionCodeSchema = z.literal('E_RECIPIENT_SUPPRESSED');
const salesFailureCodeSchema = z.enum([
  'E_VALIDATION_ERROR',
  'E_FIELD_MISSING',
  'E_TOO_MANY_RECIPIENTS',
  'E_TOO_MANY_ATTACHMENTS',
  'E_SENDER_NOT_VERIFIED',
  'E_RECIPIENT_NOT_ALLOWED',
  'E_SENDER_DOMAIN_NOT_AVAILABLE',
  'E_CONTENT_TOO_LARGE',
  'E_HEADER_NOT_ALLOWED',
  'E_HEADER_USE_API_FIELD',
  'E_HEADER_VALUE_INVALID',
  'E_HEADER_VALUE_TOO_LONG',
  'E_HEADER_NAME_INVALID',
  'E_HEADERS_TOO_LARGE',
  'E_HEADERS_TOO_MANY',
]);

const suppressed = z.strictObject({
  state: z.literal('suppressed'),
  receipt: salesSuppressionCodeSchema,
});
const failed = z.strictObject({
  state: z.literal('failed'),
  receipt: salesFailureCodeSchema,
});
export const SALES_SUPPRESSED_BEFORE_SEND = 'suppressed-before-send';
export const salesGatewaySuppressionSchema = z.strictObject({
  state: z.literal('suppressed'),
  receipt: z.null(),
  admissionDecision: z.literal(SALES_SUPPRESSED_BEFORE_SEND),
});
export const salesTerminalOutcomeSchema = z.union([
  suppressed,
  failed,
  salesGatewaySuppressionSchema,
]);
export const salesRecoverableOutcomeSchema = z.discriminatedUnion('state', [
  z.strictObject({
    state: z.literal('accepted'),
    receipt: z.string().min(1).max(200),
  }),
  z.strictObject({
    state: z.literal('retryable'),
    receipt: salesRateLimitCodeSchema,
  }),
  suppressed,
  failed,
]);
export type SalesRecoverableOutcome = z.infer<
  typeof salesRecoverableOutcomeSchema
>;
export type SalesClaimOutcome =
  SalesRecoverableOutcome | z.infer<typeof salesGatewaySuppressionSchema>;

export function salesProviderFailure(
  error: unknown,
):
  | Exclude<SalesRecoverableOutcome, { state: 'accepted' }>
  | { state: 'unknown'; receipt: null } {
  const code =
    error && typeof error === 'object' && 'code' in error ? error.code : null;
  const rateLimit = salesRateLimitCodeSchema.safeParse(code);
  if (rateLimit.success) return { state: 'retryable', receipt: rateLimit.data };
  const suppression = salesSuppressionCodeSchema.safeParse(code);
  if (suppression.success)
    return { state: 'suppressed', receipt: suppression.data };
  const failure = salesFailureCodeSchema.safeParse(code);
  if (failure.success) return { state: 'failed', receipt: failure.data };
  return { state: 'unknown', receipt: null };
}
