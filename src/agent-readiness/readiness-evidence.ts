import { lookupPublicDns, type ProbeFetch, type readinessProbe } from './scan';

type Probe = Awaited<ReturnType<ReturnType<typeof readinessProbe>>>;
export type Observation = {
  label: string;
  value: string;
  detail?: string;
  href?: string;
};
export type EvidenceGroup = {
  title: string;
  observations: Observation[];
};

export function probeUnverified(probe: Probe) {
  return (
    probe.status === null ||
    probe.challenge ||
    Boolean(probe.stoppedRedirect) ||
    [401, 403, 408, 429].includes(probe.status) ||
    probe.status >= 500
  );
}

export async function nameserversFor(domain: string, send: ProbeFetch) {
  try {
    const { answers } = await lookupPublicDns(domain, 'NS', send);
    return [
      ...new Set(
        answers.flatMap(({ data, name }) =>
          name?.replace(/[.]$/, '').toLowerCase() === domain &&
          /^[a-z0-9.-]+[.]?$/i.test(data)
            ? [data.replace(/[.]$/, '')]
            : [],
        ),
      ),
    ].slice(0, 6);
  } catch {
    return null;
  }
}

export function publicAddress(url: URL) {
  const clean = new URL(url);
  clean.search = '';
  clean.hash = '';
  return clean.href;
}

export function connectionEvidence(
  home: Probe,
  markdown: Probe,
  nameservers: string[] | null,
  initial: string,
): EvidenceGroup {
  const href = home.url ? publicAddress(home.url) : null;
  return {
    title: 'Connection',
    observations: [
      { label: 'Requested address', value: initial },
      {
        label: 'Final address',
        value: home.stoppedRedirect?.hostname
          ? 'Redirect stopped at ' + home.stoppedRedirect.hostname
          : (href ?? 'Not reached'),
        detail:
          !home.stoppedRedirect && href && href !== initial
            ? 'Followed a public redirect.'
            : undefined,
      },
      ...(
        [
          ['HTML homepage request', home],
          ['Markdown homepage request', markdown],
        ] as const
      ).map(([label, probe]) => ({
        label,
        value:
          probe.status === null ? 'No HTTP response' : 'HTTP ' + probe.status,
        detail:
          [
            probe.mediaType,
            probe.challenge ? 'Browser challenge' : '',
            probe.stoppedRedirect
              ? 'Redirect stopped at ' + probe.stoppedRedirect.hostname
              : '',
            probe.url && publicAddress(probe.url) !== initial
              ? publicAddress(probe.url)
              : '',
          ]
            .filter(Boolean)
            .join(' · ') || undefined,
      })),
      {
        label: 'Nameservers in public DNS',
        value:
          nameservers === null
            ? 'Could not verify'
            : nameservers.join(' · ') || 'None returned for this hostname',
      },
    ],
  };
}

function attr(tag: string, name: string) {
  const match = new RegExp(
    '\\s' + name + '\\s*=\\s*(?:"([^"]*)"|\\x27([^\\x27]*)\\x27|([^\\s>]+))',
    'i',
  ).exec(tag);
  return match?.[1] ?? match?.[2] ?? match?.[3] ?? '';
}

function plain(value: string) {
  // This normalizes layout only. The report escapes observations when rendering HTML.
  return value.replace(/\s+/gu, ' ').trim().slice(0, 200);
}

function json(probe: Probe) {
  if (
    !probe.page ||
    !/^application\/(?:json|[\w.-]+\+json)(?:;|$)/i.test(probe.page.type)
  )
    return null;
  try {
    return object(JSON.parse(probe.page.text));
  } catch {
    return null;
  }
}

function object(value: unknown): Record<string, unknown> | null {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function typesIn(value: unknown, depth = 0): string[] {
  if (depth > 4) return [];
  if (Array.isArray(value))
    return value.slice(0, 30).flatMap((item) => typesIn(item, depth + 1));
  const node = object(value);
  if (!node) return [];
  const declared = Array.isArray(node['@type'])
    ? node['@type']
    : [node['@type']];
  return [
    ...declared
      .filter((type): type is string => typeof type === 'string')
      .map((type) => plain(type))
      .filter(Boolean),
    ...typesIn(node['@graph'], depth + 1),
  ];
}

export function contentEvidence(
  home: Probe,
  markdown: Probe,
  words: number,
  markdownWords: number,
): EvidenceGroup {
  const html =
    home.page && !home.challenge && /^text\/html(?:;|$)/i.test(home.page.type)
      ? home.page.text
      : null;
  const htmlSource = html ?? '';
  const markdownUnverified =
    probeUnverified(markdown) ||
    (!markdown.page && markdown.mediaType.toLowerCase() === 'text/markdown');
  const markdownServed =
    markdown.page && /^text\/markdown(?:;|$)/i.test(markdown.page.type);
  const htmlUnavailable = 'HTML could not be inspected';
  const meta = htmlSource.match(/<meta\b[^>]*>/gi) ?? [];
  const description = meta.find(
    (tag) => attr(tag, 'name').toLowerCase() === 'description',
  );
  const canonical = (htmlSource.match(/<link\b[^>]*>/gi) ?? []).find((tag) =>
    /\bcanonical\b/i.test(attr(tag, 'rel')),
  );
  let canonicalAddress = html !== null ? 'Not declared' : htmlUnavailable;
  if (canonical && home.url) {
    try {
      const url = new URL(attr(canonical, 'href'), home.url);
      if (
        (url.protocol === 'https:' || url.protocol === 'http:') &&
        !url.username &&
        !url.password
      )
        canonicalAddress = publicAddress(url);
    } catch {
      canonicalAddress = 'Could not read the declared address';
    }
  }
  const index = meta.find(
    (tag) => attr(tag, 'name').toLowerCase() === 'robots',
  );
  const directives = [
    home.indexPolicy,
    index ? attr(index, 'content') : '',
  ].filter(Boolean);
  const types = new Set<string>();
  for (const match of htmlSource.matchAll(
    /<script\b([^>]*)>([\s\S]*?)<\/script(?=[\s/>])[^>]*>/gi,
  )) {
    if (
      attr('<script ' + match[1], 'type').toLowerCase() !==
      'application/ld+json'
    )
      continue;
    try {
      for (const kind of typesIn(JSON.parse(match[2]))) types.add(kind);
    } catch {
      // Only show types from parseable JSON-LD.
    }
    if (types.size >= 8) break;
  }
  return {
    title: 'Public content',
    observations: [
      {
        label: 'HTML text excerpt',
        value: html
          ? plain(
              html
                .replace(/<!--[\s\S]*?-->/g, ' ')
                .replace(
                  /<(head|script|style|template|noscript|svg)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
                  ' ',
                )
                .replace(/<[^>]+>/g, ' '),
            ) || 'No text found'
          : htmlUnavailable,
      },
      ...(markdownServed && markdown.page
        ? [{ label: 'Markdown text excerpt', value: plain(markdown.page.text) }]
        : []),
      {
        label: 'Page title',
        value:
          html !== null
            ? plain(
                /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(htmlSource)?.[1] ??
                  '',
              ) || 'Not found'
            : htmlUnavailable,
      },
      {
        label: 'Description',
        value:
          html !== null
            ? plain(description ? attr(description, 'content') : '') ||
              'Not found'
            : htmlUnavailable,
      },
      { label: 'Canonical address', value: canonicalAddress },
      {
        label: 'Readable text from the HTML request',
        value: words
          ? 'Approximately ' + words + ' text units'
          : 'None extracted',
      },
      {
        label: 'Markdown response',
        value: markdownUnverified
          ? 'Couldn’t verify Markdown'
          : markdownServed
            ? markdownWords >= 20
              ? 'Readable Markdown served'
              : 'Markdown returned with little readable text'
            : 'Markdown was not served',
        detail: markdownWords
          ? 'Approximately ' + markdownWords + ' text units'
          : undefined,
      },
      {
        label: 'Indexing directives',
        value: directives.length
          ? directives.map(plain).join(' · ')
          : html !== null
            ? 'None found in the HTML response'
            : 'No HTTP directive found. HTML could not be inspected.',
        detail: directives.some((directive) => /\bnoindex\b/i.test(directive))
          ? 'The response advertises an indexing restriction. Review whether it is intentional.'
          : undefined,
      },
      ...(markdown.indexPolicy
        ? [
            {
              label: 'Markdown indexing header',
              value: plain(markdown.indexPolicy),
            },
          ]
        : []),
      {
        label: 'Structured data types',
        value:
          html !== null
            ? [...types].slice(0, 8).join(' · ') || 'No JSON-LD types found'
            : htmlUnavailable,
      },
    ],
  };
}

function service(probe: Probe, valid: boolean, hint: string): Observation {
  return {
    label: hint,
    value: valid
      ? 'Published'
      : probe.status === null || probe.status === 429 || probe.status >= 500
        ? 'Could not verify'
        : 'No recognized descriptor found',
    detail: probe.url?.pathname,
    href: probe.url ? publicAddress(probe.url) : undefined,
  };
}

export function serviceEvidence(
  catalog: Probe,
  mcp: Probe,
  a2a: Probe,
): EvidenceGroup {
  const apis = json(catalog);
  const card = json(mcp);
  const agent = json(a2a);
  return {
    title: 'Agent services',
    observations: [
      service(
        catalog,
        Array.isArray(apis?.linkset) && apis.linkset.length > 0,
        'API catalog',
      ),
      service(
        mcp,
        typeof object(card?.serverInfo)?.name === 'string' &&
          Boolean(card?.transport),
        'MCP server card',
      ),
      service(
        a2a,
        typeof agent?.name === 'string' &&
          (Array.isArray(agent?.skills) ||
            Array.isArray(agent?.supportedInterfaces)),
        'A2A agent card',
      ),
    ],
  };
}
