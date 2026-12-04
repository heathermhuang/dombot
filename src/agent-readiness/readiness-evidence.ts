import { lookupPublicDns, type ProbeFetch, type readinessProbe } from './scan';

type Probe = Awaited<ReturnType<ReturnType<typeof readinessProbe>>>;
export type Observation = { label: string; value: string; detail?: string };
export type EvidenceGroup = {
  title: string;
  observations: Observation[];
};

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
      {
        label: 'Homepage response',
        value:
          home.status === null ? 'No HTTP response' : 'HTTP ' + home.status,
        detail: home.mediaType || undefined,
      },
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
  words: number,
  markdownWords: number,
): EvidenceGroup {
  const html =
    home.page && /^text\/html(?:;|$)/i.test(home.page.type)
      ? home.page.text
      : '';
  const meta = html.match(/<meta\b[^>]*>/gi) ?? [];
  const description = meta.find(
    (tag) => attr(tag, 'name').toLowerCase() === 'description',
  );
  const canonical = (html.match(/<link\b[^>]*>/gi) ?? []).find((tag) =>
    /\bcanonical\b/i.test(attr(tag, 'rel')),
  );
  let canonicalAddress = 'Not declared';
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
  for (const match of html.matchAll(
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
        label: 'Page title',
        value:
          plain(/<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(html)?.[1] ?? '') ||
          'Not found',
      },
      {
        label: 'Description',
        value: description
          ? plain(attr(description, 'content')) || 'Not found'
          : 'Not found',
      },
      { label: 'Canonical address', value: canonicalAddress },
      {
        label: 'Readable text',
        value: words ? 'Found in the homepage response' : 'None extracted',
        detail: words
          ? 'Approximately ' +
            words +
            ' text units after removing scripts and navigation.'
          : undefined,
      },
      {
        label: 'Markdown response',
        value:
          markdownWords >= 20
            ? 'Served on request'
            : 'Unavailable in this check',
      },
      {
        label: 'Indexing directives',
        value: directives.length
          ? directives.map(plain).join(' · ')
          : 'None found on the homepage',
        detail: directives.some((directive) => /\bnoindex\b/i.test(directive))
          ? 'The response advertises an indexing restriction. Review whether it is intentional.'
          : undefined,
      },
      {
        label: 'Structured data types',
        value: [...types].slice(0, 8).join(' · ') || 'No JSON-LD types found',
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
