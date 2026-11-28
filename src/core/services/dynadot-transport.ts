import {
  scopedRequestFetch,
  withRequestAdmission,
  type AdmissionAwareFetch,
  type RequestAdmission,
} from './request-admission';
import { sha256 } from '../../shared/sha256';
import { encodeHex } from '../../shared/hex';
import { tldOf } from '../../shared/tlds';
import {
  describeDynadotRequest,
  type DynadotRequest,
} from '../../shared/dynadot-request';
import { collectBoundedBytes } from '../../shared/bounded-bytes';
import {
  RateLimitError,
  InvalidResponseError,
} from '@aoxborrow/registrar-client';
import { dynadotResponseStatus } from '../markets/dynadot/wire';
import type { RateLimiter } from '../markets/rate-limit';
import { Namespace, type NamespaceDeleteScope } from '../storage/namespace';
import {
  DYNADOT_RETRY_FALLBACK_SECONDS,
  dynadotRetryAfter,
  DYNADOT_LOCAL_COOLDOWN_MARKER,
  readDynadotCooldownSource,
  takeDynadotCircuitHeader,
  encodeDynadotRateLimit,
  encodeDynadotUncertainRecovery,
  inspectDynadotRateLimit,
} from '../../shared/dynadot-rate-limit';
import {
  DYNADOT_MAX_RESPONSE_BYTES,
  readDynadotResponse,
} from '../../shared/dynadot-response';
const CAPABILITY_TTL_MS = 24 * 60 * 60_000;
interface PricingCapabilities {
  fingerprint: string;
  classicRejectedUntil?: number;
  unsupportedTlds?: Record<string, number>;
}
const pricingCapabilities = new Namespace<PricingCapabilities>(
  'dynadot-pricing-capabilities',
  // Proven rejections are configuration evidence, not disposable inventory cache.
  { local: true },
);
export interface DynadotPricingContext {
  accountId: string;
  apiKey: string;
  routeKey: string;
}
export async function clearDynadotPricingCapabilities(
  accountId: string,
  scope?: NamespaceDeleteScope,
): Promise<void> {
  await prepareDynadotPricingReset(accountId, scope)?.write();
}

export function prepareDynadotPricingReset(
  accountId: string,
  scope?: NamespaceDeleteScope,
) {
  return pricingCapabilities.loaded
    ? pricingCapabilities.prepareDelete(accountId, scope)
    : undefined;
}
async function pricingRequest(
  { url, method, route }: DynadotRequest,
  input: RequestInfo | URL,
  init: RequestInit | undefined,
  context?: DynadotPricingContext,
): Promise<{ fingerprint: string; classic: boolean; tld?: string } | null> {
  if (!context?.apiKey || !pricingCapabilities.loaded) return null;
  if (
    url.protocol !== 'https:' ||
    !['api.dynadot.com', 'api-sandbox.dynadot.com'].includes(url.hostname) ||
    method !== 'GET' ||
    route.endpoint !== 'pricing'
  )
    return null;
  const classic =
    route.source === 'classic' &&
    url.searchParams.get('key') === context.apiKey;
  const encodedName = route.source === 'search' ? route.encodedName : undefined;
  const headers = new Headers(
    input instanceof Request ? input.headers : undefined,
  );
  new Headers(init?.headers).forEach((v, k) => headers.set(k, v));
  const rest = Boolean(
    encodedName &&
    url.searchParams.get('show_price') === 'true' &&
    headers.get('Authorization') === `Bearer ${context.apiKey}`,
  );
  if (!classic && !rest) return null;
  const digest = await sha256(
    JSON.stringify([context.apiKey, context.routeKey, url.hostname]),
  );
  const fingerprint = encodeHex(digest);
  const name = encodedName ? decodeURIComponent(encodedName) : '';
  return {
    fingerprint,
    classic,
    ...(rest
      ? { tld: name.includes('.') ? tldOf(name) : name.toLowerCase() }
      : {}),
  };
}
function cachedCapability(
  meta: PricingCapabilities | undefined,
  request: { fingerprint: string; classic: boolean; tld?: string },
): Response | null {
  if (meta?.fingerprint !== request.fingerprint) return null;
  const until = request.classic
    ? meta.classicRejectedUntil
    : meta.unsupportedTlds?.[request.tld ?? ''];
  // Keep the legacy deadline fields readable, but elapsed time alone cannot
  // regenerate known rejected calls. Key changes/explicit refresh clear them.
  if (typeof until !== 'number' || !Number.isFinite(until) || until <= 0)
    return null;
  return request.classic
    ? new Response('Cached classic pricing authentication rejection', {
        status: 401,
        headers: { 'X-DomBot-Pricing-Capability': 'cached-rejection' },
      })
    : Response.json(
        {
          code: 400,
          error: { description: "This TLD isn't supported via the API." },
        },
        {
          status: 400,
          headers: { 'X-DomBot-Pricing-Capability': 'cached-rejection' },
        },
      );
}

const SPACING_MS = 1100;

async function pause(ms: number, signal?: AbortSignal | null): Promise<void> {
  signal?.throwIfAborted();
  if (ms <= 0) return;
  await new Promise<void>((resolve, reject) => {
    const cleanup = () => signal?.removeEventListener('abort', abort);
    const abort = () => {
      clearTimeout(timer);
      cleanup();
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      cleanup();
      resolve();
    }, ms);
    signal?.addEventListener('abort', abort, { once: true });
  });
  signal?.throwIfAborted();
}

/** Keep Dynadot's regular-account limit across all calls on this provider.
 * Buffer the bounded JSON body before releasing the lane: fetch itself resolves
 * at the headers, while Dynadot permits only one request in flight.
 * Linked registrar and market clients use the account limiter for both
 * admission and cooldown. Standalone transports own a private lane. */
export function createDynadotFetch(
  send: AdmissionAwareFetch,
  pricingContext?: DynadotPricingContext,
  limiter?: RateLimiter,
) {
  let pending: Promise<Response> | null = null;
  let nextAt = 0;
  let limitedUntil = 0;
  const dispatch = (
    input: RequestInfo | URL,
    init?: RequestInit,
    admit?: RequestAdmission,
  ): Promise<Response> => {
    const run = async (): Promise<Response> => {
      const signal = init?.signal;
      signal?.throwIfAborted();
      const operation = describeDynadotRequest(input, init?.method);
      const request = await pricingRequest(
        operation,
        input,
        init,
        pricingContext,
      );
      if (request && pricingContext) {
        const cached = cachedCapability(
          pricingCapabilities.get(pricingContext.accountId),
          request,
        );
        if (cached) return cached;
      }
      // Let registrar-client wait outside its per-request timeout. Queued calls
      // share the cooldown without sending another request to Dynadot.
      if (!limiter && limitedUntil > Date.now())
        return new Response(DYNADOT_LOCAL_COOLDOWN_MARKER, {
          status: 429,
          headers: {
            'Retry-After': String(
              Math.ceil((limitedUntil - Date.now()) / 1000),
            ),
          },
        });
      await pause(nextAt - Date.now(), signal);
      signal?.throwIfAborted();
      const scoped = withRequestAdmission(send, async () => {
        if (admit) await admit();
        signal?.throwIfAborted();
        nextAt = Date.now() + SPACING_MS;
      });
      const response = await scoped(input, init);
      const headers = new Headers(response.headers);
      if (response.status === 429) {
        const { seconds } = dynadotRetryAfter(headers.get('Retry-After'));
        if (limiter) limiter.pause(seconds * 1000);
        else limitedUntil = Date.now() + seconds * 1000;
        // The library converts a missing header with Number(null), yielding 0.
        // Supply a positive delay, including for dates and invalid headers.
        headers.set('Retry-After', String(seconds));
      }
      const reader = response.body?.getReader();
      let body = new Uint8Array();
      if (reader) {
        try {
          const bytes = await collectBoundedBytes(
            reader,
            DYNADOT_MAX_RESPONSE_BYTES,
          );
          if (!bytes) {
            await reader.cancel();
            throw new Error('Dynadot response exceeds the size limit.');
          }
          body = bytes;
        } finally {
          reader.releaseLock();
        }
      }
      const {
        text: responseText,
        envelope,
        inventory,
      } = readDynadotResponse(response.status, body);
      if (
        limiter &&
        response.ok &&
        dynadotResponseStatus(response, envelope) === 429
      )
        limiter.pauseForRetryAfter(
          headers,
          DYNADOT_RETRY_FALLBACK_SECONDS * 1000,
        );
      if (request && pricingContext) {
        const rawError =
          envelope?.Response?.Error ?? envelope?.RenewResponse?.Error;
        const rejected =
          request.classic &&
          (response.status === 401 ||
            (typeof rawError === 'string' &&
              rawError.trim().toLowerCase() === 'invalid key'));
        const unsupported =
          !request.classic &&
          request.tld &&
          (response.status === 400 || Number(envelope?.code) === 400) &&
          typeof envelope?.error?.description === 'string' &&
          /This TLD isn't supported via the API/i.test(
            envelope.error.description,
          );
        if (rejected || unsupported) {
          const prior = pricingCapabilities.get(pricingContext.accountId);
          const next: PricingCapabilities =
            prior?.fingerprint === request.fingerprint
              ? { ...prior }
              : { fingerprint: request.fingerprint };
          if (rejected)
            next.classicRejectedUntil = Date.now() + CAPABILITY_TTL_MS;
          if (unsupported && request.tld)
            next.unsupportedTlds = {
              ...next.unsupportedTlds,
              [request.tld]: Date.now() + CAPABILITY_TTL_MS,
            };
          await pricingCapabilities.set(pricingContext.accountId, next);
        }
      }
      const sharedCooldown =
        readDynadotCooldownSource(responseText) === 'shared';
      const circuit = takeDynadotCircuitHeader(headers);
      if (
        !sharedCooldown &&
        response.status !== 429 &&
        operation.route.endpoint === 'inventory' &&
        inventory !== 'accepted'
      ) {
        if (circuit)
          throw new RateLimitError(
            'Dynadot inventory recovery outcome uncertain. ' +
              encodeDynadotUncertainRecovery(circuit, 'json'),
          );
        if (inventory === 'invalid')
          throw new InvalidResponseError(
            'Dynadot inventory payload is invalid. Cached domains are preserved.',
          );
      }
      let safeBody = body;
      if (response.status === 429 && !sharedCooldown) {
        const diagnostic = inspectDynadotRateLimit(
          operation.route.endpoint,
          response.headers,
          body,
        );
        safeBody = new TextEncoder().encode(
          encodeDynadotRateLimit({
            ...diagnostic,
            ...(circuit
              ? {
                  circuit,
                  outcome:
                    diagnostic.reason === 'failed_request_ip'
                      ? ('failed_request_ip' as const)
                      : ('uncertain' as const),
                }
              : {}),
          }),
        );
        headers.set('Content-Type', 'text/plain; charset=utf-8');
      }
      headers.delete('Content-Encoding');
      headers.delete('Content-Length');
      return new Response(
        response.status === 429
          ? safeBody
          : response.body === null
            ? null
            : body,
        {
          status: response.status,
          statusText: response.statusText,
          headers,
        },
      );
    };
    if (limiter) return limiter.run(run);
    const result = pending ? pending.catch(() => undefined).then(run) : run();
    pending = result;
    const clear = () => {
      if (pending === result) pending = null;
    };
    // Keep request-associated promises only while their lane is active.
    // Workers reuse this provider across separate HTTP requests.
    void result.then(clear, clear);
    return result;
  };
  return scopedRequestFetch(dispatch);
}
