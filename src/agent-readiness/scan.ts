import { canonicalDomain } from '../shared/publication';
import { isPublicIpv4 } from '../shared/proxy';
import { readBoundedUtf8 } from '../shared/bounded-utf8';

const types = { A: 1, AAAA: 28, CNAME: 5, TXT: 16, NS: 2, HTTPS: 65, SVCB: 64 };
type DnsType = keyof typeof types;
type DnsAnswer = { type: number; data: string; name?: string; TTL?: number };
export type ProbeFetch = typeof fetch;

export function scanDomain(raw: string) {
  const value = raw.trim().replace(/\.$/, '');
  if (!value || /[/:?@#\\%\s]/u.test(value))
    throw new Error('Enter a domain name.');
  const domain = canonicalDomain(value);
  if (
    domain.split('.').some((part) => part.length > 63) ||
    /(?:^|\.)(?:localhost|local|internal|home|lan|test|invalid|onion|arpa)$/i.test(
      domain,
    )
  )
    throw new Error('Enter a publicly resolvable domain name.');
  return domain;
}

export type ListingTarget = {
  domain: string;
  source: 'website' | 'hosted';
};

export const hostedOrigin = 'https://domains.domains';

export function listingTarget(raw: string): ListingTarget {
  const hosted = /^https:\/\/domains\.domains\/([^/]+)\/?$/i.exec(raw);
  return hosted
    ? { domain: scanDomain(hosted[1]), source: 'hosted' }
    : { domain: scanDomain(raw), source: 'website' };
}

export function listingAddress({ domain, source }: ListingTarget) {
  return source === 'hosted'
    ? hostedOrigin + '/' + domain
    : 'https://' + domain;
}

export async function lookupPublicDns(
  name: string,
  type: DnsType,
  send: ProbeFetch = fetch,
  signal = AbortSignal.timeout(4000),
) {
  const url = new URL('https://cloudflare-dns.com/dns-query');
  url.searchParams.set('name', name);
  url.searchParams.set('type', type);
  const response = await send(url.href, {
    headers: { Accept: 'application/dns-json' },
    redirect: 'manual',
    signal,
  });
  if (!response.ok) {
    await response.body?.cancel();
    throw new Error('Public DNS unavailable');
  }
  const data = JSON.parse(await readBoundedUtf8(response.body, 32768)) as {
    Status?: number;
    Answer?: DnsAnswer[];
    AD?: boolean;
    CD?: boolean;
    TC?: boolean;
  };
  if (data.TC || (data.Status !== 0 && data.Status !== 3))
    throw new Error('Public DNS returned an error');
  return {
    authenticated: data.AD === true && data.CD !== true,
    answers:
      data.Status === 3
        ? []
        : (data.Answer ?? []).filter(
            (item) =>
              item?.type === types[type] && typeof item.data === 'string',
          ),
  };
}

export async function lookup(
  name: string,
  type: DnsType,
  send?: ProbeFetch,
  signal?: AbortSignal,
) {
  return (await lookupPublicDns(name, type, send, signal)).answers;
}

export function mcpDiscoveryUrl(raw: string): string | null {
  // A DoH TXT answer can contain multiple character strings from one record.
  const chunks = [...raw.matchAll(/"((?:[^"\\]|\\.)*)"/g)];
  const fields = (chunks.length ? chunks.map((part) => part[1]).join('') : raw)
    .split(';')
    .map((field) => field.trim());
  if (fields.shift() !== 'v=mcp1') return null;
  const urls = fields.filter((field) => field.startsWith('url='));
  if (urls.length !== 1) return null;
  try {
    const url = new URL(urls[0].slice(4));
    return url.protocol === 'https:' &&
      !url.username &&
      !url.password &&
      !url.hash
      ? url.href
      : null;
  } catch {
    return null;
  }
}

type Page = { text: string; url: URL; type: string; links: string };
function publicV6(ip: string) {
  // Admit global unicast only. Exclude IETF special assignments, documentation and 6to4.
  return (
    /^(?:[23][0-9a-f]{3}):[0-9a-f:]+$/i.test(ip) &&
    !/^(?:2001:(?:[0-9a-f]{1,2}:|db8:|:)|2002:|3fff:)/i.test(ip)
  );
}

async function readPage(
  initial: URL,
  send: ProbeFetch,
  signal: AbortSignal,
  dns: Map<string, Promise<boolean>>,
  options?: {
    accept?: string;
    allowRedirect?: (url: URL) => boolean;
    stoppedRedirect?: (url: URL) => void;
    observe?: (response: Response, url: URL) => void;
  },
): Promise<Page | null> {
  let url = initial;
  for (let redirects = 0; redirects <= 2; redirects++) {
    const hostname = scanDomain(url.hostname);
    if (url.protocol !== 'https:' || url.port || url.username || url.password)
      return null;
    if (!dns.has(hostname)) {
      dns.set(
        hostname,
        Promise.all([
          lookup(hostname, 'A', send, signal),
          lookup(hostname, 'AAAA', send, signal),
        ]).then(
          ([a, aaaa]) =>
            a.length + aaaa.length > 0 &&
            a.every((item) => isPublicIpv4(item.data)) &&
            aaaa.every((item) => publicV6(item.data)),
        ),
      );
    }
    if (!(await dns.get(hostname))) return null;
    const response = await send(url.href, {
      headers: {
        Accept:
          options?.accept ??
          'text/html, text/plain, text/markdown, application/json',
      },
      redirect: 'manual',
      signal,
    });
    const location = response.headers.get('Location');
    if ([301, 302, 303, 307, 308].includes(response.status) && location) {
      await response.body?.cancel();
      const target = new URL(location, url);
      if (options?.allowRedirect && !options.allowRedirect(target)) {
        options.observe?.(response, url);
        options.stoppedRedirect?.(target);
        return null;
      }
      url = target;
      continue;
    }
    options?.observe?.(response, url);
    const type = response.headers.get('Content-Type') ?? '';
    const conventional =
      /^(?:text\/(?:html|plain|markdown)|application\/(?:json|[^;]+\+json))(?:;|$)/i.test(
        type,
      );
    const xml =
      options?.observe && /^(?:application|text)\/xml(?:;|$)/i.test(type);
    if (!response.ok || (!conventional && !xml)) {
      await response.body?.cancel();
      return null;
    }
    return {
      url,
      type,
      text: await readBoundedUtf8(response.body, 768 * 1024),
      links: response.headers.get('Link') ?? '',
    };
  }
  return null;
}

export function readinessProbe(
  send: ProbeFetch = fetch,
  options?: { sameOriginOnly?: boolean },
) {
  const dns = new Map<string, Promise<boolean>>();
  const signal = AbortSignal.timeout(7500);
  return async (
    address: string,
    accept?: string,
    allowRedirect?: (target: URL) => boolean,
  ) => {
    const initial = new URL(address);
    const observation = {
      status: null as number | null,
      url: null as URL | null,
      challenge: false,
      indexPolicy: '',
      mediaType: '',
      stoppedRedirect: null as URL | null,
    };
    let page: Page | null = null;
    try {
      page = await readPage(initial, send, signal, dns, {
        accept,
        allowRedirect: options?.sameOriginOnly
          ? (target) => target.origin === initial.origin
          : allowRedirect,
        stoppedRedirect(target) {
          observation.stoppedRedirect = target;
        },
        observe(response, url) {
          observation.status = response.status;
          observation.indexPolicy = response.headers.get('x-robots-tag') ?? '';
          observation.mediaType =
            response.headers.get('content-type')?.split(';', 1)[0] ?? '';
          observation.url = url;
          observation.challenge =
            response.headers.get('cf-mitigated') === 'challenge';
        },
      });
    } catch {
      // A timeout, TLS error, or oversized response is incomplete evidence.
    }
    return { ...observation, page };
  };
}

function objects(input: unknown, depth = 0): Record<string, unknown>[] {
  if (!input || typeof input !== 'object' || depth > 5) return [];
  if (Array.isArray(input))
    return input.slice(0, 30).flatMap((item) => objects(item, depth + 1));
  const item = input as Record<string, unknown>;
  return [
    item,
    ...[
      '@graph',
      'mainEntity',
      'offers',
      'priceSpecification',
      'askingPrice',
      'publicPrice',
    ].flatMap((key) => objects(item[key], depth + 1)),
  ];
}
function structuredAskingPrice(input: unknown) {
  for (const item of objects(input)) {
    const amount = item.price ?? item.amount;
    const currency = item.priceCurrency ?? item.currency;
    if (
      (typeof amount === 'string' || typeof amount === 'number') &&
      /^\d{1,16}(?:\.\d{1,8})?$/.test(String(amount)) &&
      Number(amount) > 0 &&
      typeof currency === 'string' &&
      /^[A-Z]{3}$/.test(currency)
    )
      return { amount: String(amount), currency };
  }
  return null;
}
function parseJson(value: string): unknown {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}
function attr(tag: string, key: string) {
  const match = tag.match(
    new RegExp(
      '\\s' + key + '\\s*=\\s*(?:"([^"]*)"|\'([^\']*)\'|([^\\s>]+))',
      'i',
    ),
  );
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? '';
}
function pricingUrl(page: Page): URL | null {
  const links = page.text.match(/<link\b[^>]*>/gi) ?? [];
  const alternate = links.find(
    (tag) =>
      /\b(?:alternate|describedby)\b/i.test(attr(tag, 'rel')) &&
      /^application\/(?:[^;]+\+)?json$/i.test(attr(tag, 'type')),
  );
  const linkHeader = [...page.links.matchAll(/<([^>]+)>([^,]*)/g)].find(
    (link) =>
      /rel="?\b(?:alternate|describedby)\b/i.test(link[2]) &&
      /type="?application\/(?:[^;"]+\+)?json/i.test(link[2]),
  );
  try {
    const href = (alternate && attr(alternate, 'href')) || linkHeader?.[1];
    return href ? new URL(href, page.url) : null;
  } catch {
    return null;
  }
}

function structuredPayloads(text: string) {
  return [
    ...text.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script(?=[\s/>])[^>]*>/gi),
  ]
    .filter(
      (match) =>
        attr('<script ' + match[1], 'type').toLowerCase() ===
        'application/ld+json',
    )
    .map((match) => parseJson(match[2]));
}

export function structuredPageData(text: string): Record<string, unknown>[] {
  return structuredPayloads(text).flatMap((item) => objects(item));
}

function pageFacts(page: Page) {
  const payloads = structuredPayloads(page.text);
  const structuredSale = payloads
    .flatMap((item) => objects(item))
    .some(
      (item) => item.additionalType === 'DomainName' && item.forSale === true,
    );
  const markup = page.text
    .replace(
      /<(script|style|template)\b[^>]*>[\s\S]*?<\/\1(?=[\s/>])[^>]*>/gi,
      ' ',
    )
    .replace(/<!--[^]*?-->/g, ' ');
  const visible = markup.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ');

  const offer =
    structuredSale ||
    /(?:domain (?:name )?(?:is )?for sale|buy this domain|domain inquiries|make an offer on this domain)/i.test(
      visible,
    );
  const action =
    /<(?:form|a)\b[^>]*(?:action|href)\s*=\s*["'][^"']*(?:\/inquiries|\/offers|\/checkout|\/provider|\/broker)(?:[/?#"']|$)/i.test(
      markup,
    );
  const price = offer
    ? (payloads.map(structuredAskingPrice).find((amount) => amount !== null) ??
      null)
    : null;
  return { offer, action, price };
}

export function listingPageProbe(send: ProbeFetch = fetch) {
  const dns = new Map<string, Promise<boolean>>();
  const signal = AbortSignal.timeout(7000);
  const pages = new Map<string, Promise<BuyerPage>>();
  async function inspect(address: string): Promise<BuyerPage> {
    try {
      const page = await readPage(new URL(address), send, signal, dns, {
        accept: 'text/html',
      });
      if (page && /^text\/html(?:;|$)/i.test(page.type))
        return { address, finalAddress: page.url.href, ...pageFacts(page) };
    } catch {
      // Unreachable pages don't establish whether the domain is for sale.
    }
    return {
      address,
      finalAddress: null,
      offer: false,
      action: false,
      price: null,
    };
  }
  return (address: string) => {
    const url = new URL(address).href;
    let pending = pages.get(url);
    if (!pending) {
      pending = inspect(url);
      pages.set(url, pending);
    }
    return pending;
  };
}

export type BuyerPage = ReturnType<typeof pageFacts> & {
  address: string;
  finalAddress: string | null;
};

export const readinessChecks = [
  {
    id: 'lander',
    label: 'For-sale landing page',
    points: 20,
    fix: 'Publish a landing page that clearly invites a domain purchase, offer, or inquiry.',
  },
  {
    id: 'structuredPrice',
    label: 'Machine-readable price',
    points: 20,
    fix: 'Advertise an asking amount and ISO currency in structured data or a linked JSON listing.',
  },
  {
    id: 'mcp',
    label: 'MCP DNS discovery',
    points: 15,
    fix: 'Publish a valid _mcp TXT record with a v=mcp1 HTTPS endpoint.',
  },
  {
    id: 'llms',
    label: 'Agent discovery file',
    points: 10,
    fix: 'Serve a domain listing index at /llms.txt or advertise an equivalent discovery file.',
  },
  {
    id: 'anonymousPrice',
    label: 'Anonymous pricing API',
    points: 15,
    fix: 'Link a public JSON listing whose price can be read without credentials.',
  },
  {
    id: 'completion',
    label: 'Purchase or offer route',
    points: 15,
    fix: 'Advertise a checkout, offer, or broker inquiry route.',
  },
  {
    id: 'dns',
    label: 'Machine-parseable DNS discovery',
    points: 5,
    fix: 'Publish an agent discovery record, such as a DNS-AID service binding at _index._agents.',
  },
] as const;
type CheckId = (typeof readinessChecks)[number]['id'];
type Evidence = Partial<Record<CheckId, string>>;
export function scoreReadiness(evidence: Evidence, unknown: CheckId[] = []) {
  const checks = readinessChecks.map((check) => ({
    ...check,
    status: evidence[check.id]
      ? ('pass' as const)
      : unknown.includes(check.id)
        ? ('unverified' as const)
        : ('missing' as const),
    detail: evidence[check.id] ?? check.fix,
  }));
  return {
    score: checks.reduce(
      (total, check) => total + (check.status === 'pass' ? check.points : 0),
      0,
    ),
    checks,
  };
}

export async function scanReadiness(
  domain: string,
  send: ProbeFetch = fetch,
  source: ListingTarget['source'] = 'website',
) {
  const dns = new Map<string, Promise<boolean>>();
  const signal = AbortSignal.timeout(8000);
  const name = scanDomain(domain);
  const home = new URL(listingAddress({ domain: name, source }));
  const discoveryPage = new URL(
    source === 'hosted' ? home.pathname + '/llms.txt' : '/llms.txt',
    home,
  );
  const inspect = (url: URL) => readPage(url, send, signal, dns);
  const indexName = '_index._agents.' + name;
  const [landing, llms, txt, https, aid, indexSvcb, indexHttps] =
    await Promise.allSettled([
      readPage(home, send, signal, dns, { accept: 'text/html' }),
      inspect(discoveryPage),
      lookup('_mcp.' + name, 'TXT', send, signal),
      lookup(name, 'HTTPS', send, signal),
      lookup('_agent.' + name, 'SVCB', send, signal),
      lookup(indexName, 'SVCB', send, signal),
      lookup(indexName, 'HTTPS', send, signal),
    ]);
  const evidence: Evidence = {};
  const unknown: CheckId[] = [];
  const discovery =
    txt.status === 'fulfilled'
      ? txt.value.map((item) => mcpDiscoveryUrl(item.data)).find(Boolean)
      : null;
  if (discovery) evidence.mcp = 'A valid _mcp discovery record was found.';
  else if (txt.status === 'rejected') unknown.push('mcp');
  const hasBinding = (result: PromiseSettledResult<DnsAnswer[]>) =>
    result.status === 'fulfilled' &&
    result.value.some((record) => /^\d+\s+\S+/.test(record.data));
  if ([indexSvcb, indexHttps].some(hasBinding))
    evidence.dns = 'A DNS-AID service binding was found at ' + indexName + '.';
  else if (discovery || [https, aid].some(hasBinding))
    evidence.dns = 'A parseable public discovery record was found.';
  else if (
    [txt, https, aid, indexSvcb, indexHttps].some(
      (result) => result.status === 'rejected',
    )
  )
    unknown.push('dns');

  const page = landing.status === 'fulfilled' ? landing.value : null;
  if (
    llms.status === 'fulfilled' &&
    llms.value &&
    /^text\/(plain|markdown)/i.test(llms.value.type) &&
    /^#\s+\S.+/m.test(llms.value.text)
  )
    evidence.llms = 'Found a readable /llms.txt file.';
  else if (page) {
    const equivalent = (page.text.match(/<link\b[^>]*>/gi) ?? []).find((tag) =>
      /\b(?:llms-txt|agent-discovery)\b/i.test(attr(tag, 'rel')),
    );
    try {
      const document =
        equivalent &&
        (await inspect(new URL(attr(equivalent, 'href'), page.url)));
      if (
        document &&
        /^text\/(plain|markdown)/i.test(document.type) &&
        /^#\s+\S.+/m.test(document.text)
      )
        evidence.llms = 'Found a linked agent discovery file.';
    } catch {
      unknown.push('llms');
    }
  }
  if (!evidence.llms && llms.status === 'rejected') unknown.push('llms');

  if (page) {
    const landingFacts = pageFacts(page);
    if (landingFacts.offer)
      evidence.lander =
        'The public landing page advertises a domain transaction.';
    if (landingFacts.price)
      evidence.structuredPrice =
        'The lander publishes a structured asking amount and currency.';
    if (landingFacts.offer && landingFacts.action)
      evidence.completion =
        'The lander advertises a transaction or inquiry route.';
    const endpoint = pricingUrl(page);
    if (endpoint) {
      try {
        const result = await inspect(endpoint);
        if (
          result &&
          /^application\/(?:[^;]+\+)?json/i.test(result.type) &&
          structuredAskingPrice(parseJson(result.text))
        ) {
          evidence.anonymousPrice =
            'The advertised JSON endpoint returned a price without credentials.';
          evidence.structuredPrice ??=
            'The JSON listing contains an asking amount and currency.';
        }
      } catch {
        unknown.push('anonymousPrice');
      }
    }
  } else {
    unknown.push('lander', 'structuredPrice', 'anonymousPrice', 'completion');
  }
  return { domain: name, ...scoreReadiness(evidence, unknown) };
}
