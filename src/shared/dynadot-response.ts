export const DYNADOT_MAX_RESPONSE_BYTES = 2 * 1024 * 1024;

interface DynadotEnvelope {
  code?: unknown;
  data?: { domain_info_list?: unknown };
  error?: { description?: unknown };
  Response?: { Error?: unknown };
  RenewResponse?: { Error?: unknown };
}

type InventoryVerdict = 'accepted' | 'provider-refusal' | 'invalid';

interface DynadotResponse {
  text: string;
  envelope?: DynadotEnvelope;
  inventory: InventoryVerdict;
}

/** Decode a bounded response once and preserve explicit provider refusals. */
export function readDynadotResponse(
  status: number,
  bytes: Uint8Array,
): DynadotResponse {
  if (bytes.byteLength > DYNADOT_MAX_RESPONSE_BYTES)
    return { text: '', inventory: 'invalid' };

  const text = new TextDecoder().decode(bytes);
  let envelope: DynadotEnvelope | undefined;
  try {
    const value: unknown = JSON.parse(text);
    if (typeof value === 'object' && value !== null && !Array.isArray(value))
      envelope = value as DynadotEnvelope;
  } catch {
    // Leave the text available for diagnostics and business error pass-through.
  }

  const code = envelope?.code;
  if (status < 200 || status >= 300 || (code !== undefined && code !== 200))
    return { text, envelope, inventory: 'provider-refusal' };

  const domains = envelope?.data?.domain_info_list;
  const valid =
    status === 200 &&
    code === 200 &&
    !envelope?.error &&
    Array.isArray(domains) &&
    domains.every(
      (domain: { domain_name?: unknown } | null) =>
        typeof domain?.domain_name === 'string' &&
        domain.domain_name.length > 0 &&
        domain.domain_name.length <= 253 &&
        !/\s|\//.test(domain.domain_name),
    );
  return { text, envelope, inventory: valid ? 'accepted' : 'invalid' };
}
