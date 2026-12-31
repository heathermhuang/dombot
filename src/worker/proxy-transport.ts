import {
  RateLimitError,
  type RegistrarName,
} from '@aoxborrow/registrar-client';
import {
  inspectDynadotRateLimit,
  DYNADOT_RETRY_FALLBACK_SECONDS,
  DYNADOT_SHARED_COOLDOWN_MARKER,
  dynadotRetryAfter,
  encodeDynadotUncertainRecovery,
  readDynadotRateLimit,
  setDynadotCircuitHeader,
} from '../shared/dynadot-rate-limit';
import { describeDynadotRequest } from '../shared/dynadot-request';
import { readDynadotResponse } from '../shared/dynadot-response';
import type {
  DynadotOutcome,
  ProxyQueueReply,
} from '../shared/proxy-scheduler';
import { connect } from 'cloudflare:sockets';
import { Client } from 'tunnelfetch';
import {
  MAX_PROXY_RESPONSE_BYTES,
  proxyFetchAtDispatch,
  type ProxyFetch,
} from '../core/services/proxy-transport';
import {
  PROXY_NETWORK_MS,
  PROXY_QUEUE_WAIT_MS,
} from '../shared/proxy-scheduler';
import {
  acquireProxyLease,
  alternateProxy,
  managedProxy,
  scheduledProxy,
  type ProxySchedulerSettings,
} from './proxy-scheduler';

// Exact upstream hosts from the pinned registrar SDK (including sandbox)
// and market adapters. The independently configured CONNECT proxy is not
// the request destination.
const providerHosts = new Set([
  'api-sandbox.dynadot.com',
  'api.101domain.com',
  'api.afternic.com',
  'api.cloudflare.com',
  'api.dev.name.com',
  'api.dynadot.com',
  'api.gandi.net',
  'api.godaddy.com',
  'api.name.com',
  'api.namebright.com',
  'api.namecheap.com',
  'api.namefi.io',
  'api.ote-godaddy.com',
  'api.porkbun.com',
  'api.sandbox.gandi.net',
  'api.sandbox.namecheap.com',
  'api.sedo.com',
  'api.unstoppabledomains.com',
  'ote.namesilo.com',
  'spaceship.dev',
  'www.atom.com',
  'www.namesilo.com',
]);
function requireProvider(url: string) {
  const target = URL.parse(url);
  if (
    !target ||
    target.protocol !== 'https:' ||
    target.username ||
    target.password ||
    target.port ||
    !providerHosts.has(target.hostname)
  )
    throw new Error('Unsupported provider destination');
}

export function workerProxyPolicy(settings: ProxySchedulerSettings) {
  return (proxy: Parameters<ProxyFetch>[0], registrar?: RegistrarName) =>
    (registrar === 'dynadot' && Boolean(settings.tenant || settings.service)) ||
    scheduledProxy(settings, proxy)
      ? { timeout: PROXY_QUEUE_WAIT_MS + PROXY_NETWORK_MS + 5000, retries: 0 }
      : {};
}

export function createWorkerProxyFetch(
  settings: ProxySchedulerSettings,
): ProxyFetch {
  return proxyFetchAtDispatch(async (proxy, url, init, admit) => {
    requireProvider(url);
    const { url: target, route } = describeDynadotRequest(url, init.method);
    const dynadot = target.hostname === 'api.dynadot.com';
    const purpose = route.endpoint === 'account' ? 'other' : route.endpoint;
    if (
      !(dynadot && (settings.tenant || settings.service)) &&
      !scheduledProxy(settings, proxy)
    ) {
      await admit?.();
      init.signal?.throwIfAborted();
      return workerProxyFetch(proxy, url, init);
    }
    const relayUrl = managedProxy(settings, proxy)
      ? settings.relayUrl
      : undefined;
    if (relayUrl && new URL(relayUrl).protocol !== 'https:')
      throw Object.assign(new Error('A secure relay is required'), {
        code: 'PROXY_QUEUE_UNAVAILABLE',
      });
    let retryAfterMs: number | undefined;
    const release = await acquireProxyLease(
      {
        ...settings,
        relayUrl,
        ...(alternateProxy(settings, proxy)
          ? { queueRoute: 'alternate' as const }
          : {}),
        ...(dynadot
          ? {
              provider: 'dynadot' as const,
              purpose,
              scope: managedProxy(settings, proxy)
                ? ('managed' as const)
                : ('unknown' as const),
            }
          : {}),
      },
      init.signal,
    ).catch((error: unknown) => {
      if (error instanceof RateLimitError) return error;
      throw error;
    });
    if (release instanceof RateLimitError)
      return new Response(
        readDynadotRateLimit(release)
          ? release.message
          : DYNADOT_SHARED_COOLDOWN_MARKER,
        {
          status: 429,
          headers: {
            'Retry-After': String(
              release.retryAfter ?? DYNADOT_RETRY_FALLBACK_SECONDS,
            ),
          },
        },
      );
    let response: Response | undefined;
    let failure: { error: unknown } | undefined;
    let attempted = false;
    let outcome: DynadotOutcome = 'uncertain';
    let report: ProxyQueueReply | undefined;
    const requireNotAborted = () => {
      if (init.signal?.aborted)
        throw Object.assign(
          new Error('Queued request cancelled before sending'),
          { code: 'PROXY_QUEUE_CANCELLED' },
        );
    };
    try {
      requireNotAborted();
      await admit?.();
      requireNotAborted();
      if (!release.hasNetworkWindow())
        throw Object.assign(
          new Error('The queued lease has insufficient time to send'),
          {
            code: 'PROXY_QUEUE_UNAVAILABLE',
          },
        );
      const selected = relayUrl ? { ...proxy, url: relayUrl } : proxy;
      attempted = true;
      response = await workerProxyFetch(selected, url, {
        ...init,
        signal: AbortSignal.any([
          ...(init.signal ? [init.signal] : []),
          AbortSignal.timeout(PROXY_NETWORK_MS),
        ]),
      });
      if (dynadot && response.status === 429)
        retryAfterMs =
          dynadotRetryAfter(response.headers.get('Retry-After')).seconds * 1000;
      if (dynadot && (response.status === 429 || purpose === 'inventory')) {
        const bytes = new Uint8Array(await response.clone().arrayBuffer());
        if (
          response.status === 429 &&
          inspectDynadotRateLimit(route.endpoint, response.headers, bytes)
            .reason === 'failed_request_ip'
        )
          outcome = 'failed_request_ip';
        else if (
          purpose === 'inventory' &&
          readDynadotResponse(response.status, bytes).inventory === 'accepted'
        )
          outcome = 'inventory_success';
      }
    } catch (error) {
      failure = { error };
    } finally {
      // A failed release never opens another connection: the durable lease
      // remains held until its conservative expiry and cooldown.
      report = await release(
        retryAfterMs,
        dynadot && attempted ? outcome : undefined,
      ).catch(() => undefined);
    }
    if (failure) {
      if (attempted && dynadot && report?.circuit)
        throw new RateLimitError(
          'Dynadot recovery probe outcome uncertain. ' +
            encodeDynadotUncertainRecovery(report.circuit, 'empty'),
        );
      throw failure.error;
    }
    if (!response) throw new Error('Missing proxy response');
    setDynadotCircuitHeader(
      response.headers,
      dynadot ? report?.circuit : undefined,
    );
    return response;
  });
}

export const workerProxyFetch: ProxyFetch = async (proxy, url, init) => {
  requireProvider(url);
  const sockets: ReturnType<typeof connect>[] = [];
  const client = new Client({
    connect: (address, options) => {
      const socket = connect(address, {
        ...options,
        allowHalfOpen: options?.allowHalfOpen ?? false,
      });
      sockets.push(socket);
      return socket;
    },
    proxy: proxy.url,
    trust: { mode: 'system' },
    http2: false,
    maxBodyBytes: MAX_PROXY_RESPONSE_BYTES,
    timeouts: {
      connectMs: 10000,
      handshakeMs: 15000,
      headersMs: 15000,
      idleMs: 15000,
      totalMs: 30000,
    },
  });
  // Bound the real socket lifetime even if an outer request stops waiting.
  const timer = setTimeout(() => {
    for (const socket of sockets) void socket.close().catch(() => {});
  }, PROXY_NETWORK_MS);
  try {
    const response = await client.fetch(url, { ...init, redirect: 'manual' });
    const body = await response.arrayBuffer();
    const headers = new Headers(response.headers);
    headers.delete('content-encoding');
    headers.delete('content-length');
    headers.delete('transfer-encoding');
    return new Response(
      [204, 205, 304].includes(response.status) ? null : body,
      { status: response.status, headers },
    );
  } finally {
    // A cached registrar must never retain sockets owned by an earlier Worker invocation.
    try {
      await client.close();
    } finally {
      await Promise.allSettled(sockets.map((socket) => socket.close()));
      clearTimeout(timer);
    }
  }
};
