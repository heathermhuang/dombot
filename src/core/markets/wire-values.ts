export type WireRecord = Record<string, unknown>;

/** An object value the provider decoder can inspect for named fields. */
export function isWireRecord(value: unknown): value is WireRecord {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

/** Provider text and finite numeric IDs may use the same field. */
export function wireString(value: unknown): string | null {
  if (typeof value === 'string') return value.trim() || null;
  if (typeof value === 'number' && Number.isFinite(value)) return String(value);
  return null;
}
