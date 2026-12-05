import { getDomain } from 'tldts';
import { readinessProbe, type ProbeFetch } from './scan';
import { spaceshipListing } from './marketplace-listings';
import {
  connectionEvidence,
  contentEvidence,
  nameserversFor,
  publicAddress,
  probeUnverified,
  serviceEvidence,
} from './readiness-evidence';

const searchCrawlers = [
  { name: 'ChatGPT Search', agent: 'OAI-SearchBot' },
  { name: 'Claude Search', agent: 'Claude-SearchBot' },
] as const;
type State = 'pass' | 'fix' | 'unknown' | 'skipped';
type CheckEvidence = {
  label: string;
  url: string;
  response: string;
  destination?: string;
};
type Check = {
  title: string;
  state: State;
  detail: string;
  evidence?: CheckEvidence[];
  fix?: {
    label: string;
    steps: string;
    retest: string;
    resource?: string;
    resourceLabel?: string;
  };
};
type Rule = { path: string; allow: boolean };

function readRobots(text: string) {
  const groups: { agents: string[]; rules: Rule[] }[] = [];
  const sitemaps: string[] = [];
  let group: (typeof groups)[number] | undefined;
  let rulesStarted = false;
  for (const line of text.split(/\r?\n/u)) {
    const directive = /^([^:]+):\s*(.*)$/.exec(line.split('#', 1)[0].trim());
    if (!directive) continue;
    const field = directive[1].trim().toLowerCase();
    const value = directive[2].trim();
    if (field === 'sitemap') {
      sitemaps.push(value);
    } else if (field === 'user-agent' && value) {
      if (!group || rulesStarted) {
        group = { agents: [], rules: [] };
        groups.push(group);
        rulesStarted = false;
      }
      group.agents.push(value.toLowerCase());
    } else if (group && (field === 'allow' || field === 'disallow')) {
      rulesStarted = true;
      if (value.startsWith('/'))
        group.rules.push({ path: value, allow: field === 'allow' });
    }
  }
  return { groups, sitemaps };
}

function comparisonPath(raw: string) {
  return raw.replace(/%[a-f0-9]{2}|[^\x20-\x7e]/giu, (value) => {
    if (value.startsWith('%')) {
      const decoded = String.fromCharCode(Number.parseInt(value.slice(1), 16));
      return /^[a-z0-9._~-]$/i.test(decoded) ? decoded : value.toUpperCase();
    }
    return encodeURIComponent(value);
  });
}

function blockedByRobots(
  groups: ReturnType<typeof readRobots>['groups'],
  agent: string,
  path: string,
) {
  const specific = groups.filter((group) =>
    group.agents.includes(agent.toLowerCase()),
  );
  const applicable = specific.length
    ? specific
    : groups.filter((group) => group.agents.includes('*'));
  const target = comparisonPath(path);
  let longest = -1;
  let allowed = true;
  for (const rule of applicable.flatMap((group) => group.rules)) {
    const raw = comparisonPath(rule.path);
    const anchored = raw.endsWith('$');
    const pattern = anchored ? raw.slice(0, -1) : raw;
    const parts = pattern.split('*');
    const weight = parts.join('').length;
    if (!target.startsWith(parts[0])) continue;
    let index = parts[0].length;
    let matches = true;
    for (let i = 1; i < parts.length; i++) {
      const part = parts[i];
      const found =
        anchored && i === parts.length - 1
          ? target.endsWith(part)
            ? target.length - part.length
            : -1
          : target.indexOf(part, index);
      if (found < index) {
        matches = false;
        break;
      }
      index = found + part.length;
    }
    if (!matches || (anchored && index !== target.length)) continue;
    if (weight > longest || (weight === longest && rule.allow)) {
      longest = weight;
      allowed = rule.allow;
    }
  }
  return !allowed;
}

function contentWords(body: string, html: boolean) {
  const text = html
    ? body
        .replace(/<!--[\s\S]*?-->/g, ' ')
        .replace(
          /<(head|script|style|template|noscript|svg|nav|footer)\b[^>]*>[\s\S]*?<\/\1\s*>/gi,
          ' ',
        )
        .replace(/<[^>]+>/g, ' ')
        .replace(/&(?:[a-z]+|#[a-f0-9]+);/gi, ' ')
    : body;
  const words = text.match(/\p{L}[\p{L}\p{M}\p{N}]*/gu)?.length ?? 0;
  const cjk =
    text.match(
      /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/gu,
    )?.length ?? 0;
  return Math.max(words, Math.floor(cjk / 2));
}

type Probe = Awaited<ReturnType<ReturnType<typeof readinessProbe>>>;

function sitemapCoverage(probe: Probe, base: URL) {
  if (
    !probe.page ||
    !/^(?:application|text)\/xml(?:;|$)/i.test(probe.page.type)
  )
    return null;
  const xml = probe.page.text.replace(/<!--[\s\S]*?-->/g, '');
  const root = /<(urlset|sitemapindex)(?:\s|>)/i.exec(xml)?.[1]?.toLowerCase();
  const locations = [
    ...new Set(
      Array.from(
        xml.matchAll(/<loc>\s*(https?:\/\/[^<]+?)\s*<\/loc>/gi),
        (match) => match[1],
      ),
    ),
  ];
  if (!root || !locations.length) return null;
  if (root === 'sitemapindex') return 'Sitemap index found';
  if (locations.length === 1 && sameSiteUrl(locations[0], base) === base.href)
    return 'Lists the homepage only';
  return (
    'Lists ' + locations.length + (locations.length === 1 ? ' page' : ' pages')
  );
}

const validGuide = (probe: Probe) =>
  Boolean(
    probe.page &&
    /^text\/(?:plain|markdown)(?:;|$)/i.test(probe.page.type) &&
    /^#\s+\S/m.test(probe.page.text) &&
    /\[[^\]\r\n]+\]\((?:https?:\/\/|\/)[^)\s]+\)/.test(probe.page.text),
  );

function sameSiteUrl(raw: string, base: URL) {
  try {
    const url = new URL(raw, base);
    return url.origin === base.origin && !url.username && !url.password
      ? url.href
      : null;
  } catch {
    return null;
  }
}

function evidenceFor(label: string, url: string, probe: Probe): CheckEvidence {
  return {
    label,
    url: publicAddress(new URL(url)),
    response:
      probe.status === null ? 'No HTTP response' : 'HTTP ' + probe.status,
    destination: probe.stoppedRedirect?.hostname || undefined,
  };
}

function homepageRedirectAllowed(domain: string, target: URL) {
  if (target.hostname === domain) return true;
  const bare = domain.replace(/^www\./, '');
  if (target.hostname !== (bare === domain ? 'www.' + bare : bare))
    return false;
  const registrable = getDomain(domain, { allowPrivateDomains: true });
  return (
    registrable !== null &&
    registrable === getDomain(target.hostname, { allowPrivateDomains: true })
  );
}

function homepageCheck(home: Probe, initial: string): Check {
  const evidence = [evidenceFor('HTML request', initial, home)];
  const retest =
    'Request ' +
    initial +
    ' with Accept: text/html over HTTPS without signing in. Expect an HTTP 200 response for the intended public homepage.';
  if (home.stoppedRedirect)
    return {
      title: 'Open the homepage',
      state: 'fix',
      detail: 'The homepage redirects to a different site.',
      evidence,
      fix: {
        label: 'Review the redirect on your domain',
        steps:
          'Check the redirect configured on your domain and ask the owner whether it is intentional. If this domain should serve its own site, repair its redirect or routing in the original host configuration.',
        retest:
          'Request ' +
          initial +
          ' and inspect where its redirect goes. If this domain should host its own site, confirm the request stays on this domain or its www address and opens the intended homepage.',
        resource: initial,
        resourceLabel: 'Open homepage',
      },
    };
  if (home.challenge || home.status === 403 || home.status === 401)
    return {
      title: 'Open the homepage',
      state: 'fix',
      detail: home.challenge
        ? 'The homepage returned a browser challenge.'
        : 'The homepage returned HTTP ' + home.status + '.',
      evidence,
      fix: {
        label: 'Make the public homepage accessible',
        steps:
          'Check the homepage in a signed-out browser and review the access rules on your host or CDN. If the homepage is intended to be public, serve it over HTTPS without an interactive challenge or a sign-in. Keep protected pages behind their existing access controls.',
        retest,
        resource: initial,
        resourceLabel: 'Open homepage',
      },
    };
  if (home.status === null || home.status < 200 || home.status >= 300)
    return {
      title: 'Open the homepage',
      state:
        home.status === null || home.status === 429 || home.status >= 500
          ? 'unknown'
          : 'fix',
      detail:
        home.status === null
          ? 'The HTTPS request could not complete.'
          : 'The homepage returned HTTP ' + home.status + '.',
      evidence,
      fix: {
        label: 'Check the public HTTPS address',
        steps:
          'Open the domain over HTTPS in a private browser window. If the page fails, check that the domain points to the right host, the certificate covers the domain, and the homepage returns HTTP 200.',
        retest,
        resource: initial,
        resourceLabel: 'Open homepage',
      },
    };
  return {
    title: 'Open the homepage',
    state: 'pass',
    detail:
      'Reached ' +
      (home.url ? publicAddress(home.url) : initial) +
      ' over HTTPS.',
  };
}

export async function checkWebsiteReadiness(
  domain: string,
  send: ProbeFetch = fetch,
) {
  const probe = readinessProbe(send);
  const initial = 'https://' + domain + '/';
  const allowHomepageRedirect = (target: URL) =>
    homepageRedirectAllowed(domain, target);
  const [home, markdown, nameservers] = await Promise.all([
    probe(initial, 'text/html', allowHomepageRedirect),
    probe(initial, 'text/markdown', allowHomepageRedirect),
    nameserversFor(domain, send),
  ]);
  const connection = connectionEvidence(home, markdown, nameservers, initial);
  const publicSpaceshipListing = spaceshipListing(domain, nameservers, home);
  const access = homepageCheck(home, initial);
  const checkedAt = () => new Date().toISOString();
  const skipped = (title: string): Check => ({
    title,
    state: 'skipped',
    detail: 'Check the homepage first.',
  });
  if (access.state !== 'pass' || !home.url)
    return {
      domain,
      url: home.url ? publicAddress(home.url) : initial,
      checkedAt: checkedAt(),
      homepageRedirect: home.stoppedRedirect,
      spaceshipListing: publicSpaceshipListing,
      nameservers,
      evidence: [connection],
      checks: [
        access,
        skipped('Read the homepage'),
        skipped('Allow AI search crawlers'),
        skipped('Check page discovery'),
      ],
    };
  const base = home.url;
  const at = (path: string) => new URL(path, base).href;
  const probeHere = (address: string, accept: string) =>
    probe(address, accept, (target) => target.origin === base.origin);
  const [robots, sitemap, guide, catalog, mcp, a2a] = await Promise.all([
    probeHere(at('/robots.txt'), 'text/plain'),
    probeHere(at('/sitemap.xml'), 'application/xml, text/xml'),
    probeHere(at('/llms.txt'), 'text/plain, text/markdown'),
    probeHere(
      at('/.well-known/api-catalog'),
      'application/linkset+json, application/json',
    ),
    probeHere(at('/.well-known/mcp/server-card.json'), 'application/json'),
    probeHere(at('/.well-known/agent-card.json'), 'application/json'),
  ]);
  const markdownWords =
    markdown.page &&
    /^text\/markdown(?:;|$)/i.test(markdown.page.type) &&
    !markdown.challenge
      ? contentWords(markdown.page.text, false)
      : 0;
  const hasHtml = /^text\/html(?:;|$)/i.test(home.page?.type ?? '');
  const words =
    home.page && /^text\/(?:html|plain|markdown)(?:;|$)/i.test(home.page.type)
      ? contentWords(home.page.text, hasHtml)
      : 0;
  const readable: Check =
    words >= 20 || markdownWords >= 20
      ? {
          title: 'Read the homepage',
          state: 'pass',
          detail:
            hasHtml && words >= 20 && markdownWords >= 20
              ? 'HTML and Markdown both contain readable public content.'
              : markdownWords >= 20
                ? 'The site serves readable Markdown on request.'
                : 'Found public text in the homepage response without running JavaScript.',
        }
      : {
          title: 'Read the homepage',
          state: home.page ? 'fix' : 'unknown',
          detail: home.page
            ? 'The public response contains little readable text.'
            : 'The request opened the homepage, but its content could not be checked.',
          evidence: [
            evidenceFor(
              'HTML request · ' + words + ' text units',
              initial,
              home,
            ),
            evidenceFor(
              'Markdown request · ' + markdownWords + ' text units',
              initial,
              markdown,
            ),
          ],
          fix: {
            label: 'Put your key information in the page response',
            steps:
              'Add a visible heading and a short description of what the site does in the HTML served by your host. If your current site loads this content only after JavaScript runs, render those sections on the server or serve an equivalent Markdown response.',
            retest:
              'Request ' +
              initial +
              ' twice without running JavaScript, once with Accept: text/html and once with Accept: text/markdown. At least one request should return HTTP 200 with a main heading and a readable description in the response body.',
            resource: publicAddress(base),
            resourceLabel: 'Open homepage',
          },
        };
  const robotsFile =
    robots.page &&
    !robots.challenge &&
    /^text\/plain(?:;|$)/i.test(robots.page.type)
      ? readRobots(robots.page.text)
      : null;
  const absent = robots.status === 404 || robots.status === 410;
  const blocked = robotsFile
    ? searchCrawlers.filter(({ agent }) =>
        blockedByRobots(robotsFile.groups, agent, base.pathname + base.search),
      )
    : [];
  const policy: Check = blocked.length
    ? {
        title: 'Allow AI search crawlers',
        state: 'fix',
        detail:
          blocked.map(({ name }) => name).join(' and ') +
          (blocked.length === 1 ? ' is' : ' are') +
          ' blocked by the homepage rules in robots.txt.',
        evidence: [evidenceFor('Crawler rules', at('/robots.txt'), robots)],
        fix: {
          label: 'Review the blocked search crawlers',
          steps:
            'If you want the homepage in ' +
            blocked.map(({ name }) => name).join(' and ') +
            ', update the rules for ' +
            blocked.map(({ agent }) => agent).join(' and ') +
            ' so they can fetch this URL. Keep unrelated crawl and training rules in place.',
          retest:
            'Fetch ' +
            at('/robots.txt') +
            ' and evaluate the rules for ' +
            blocked.map(({ agent }) => agent).join(' and ') +
            ' against ' +
            publicAddress(base) +
            '. Confirm the owner-approved access policy is in effect.',
          resource: at('/robots.txt'),
          resourceLabel: 'Open robots.txt',
        },
      }
    : robotsFile || absent
      ? {
          title: 'Allow AI search crawlers',
          state: 'pass',
          detail: absent
            ? 'No robots.txt restrictions were found at the site.'
            : 'The homepage rules allow ChatGPT Search and Claude Search.',
        }
      : {
          title: 'Allow AI search crawlers',
          state: 'unknown',
          detail: robots.stoppedRedirect
            ? 'The robots.txt address redirects away from this site.'
            : 'The public robots.txt rules could not be read.',
          evidence: [evidenceFor('Crawler rules', at('/robots.txt'), robots)],
          fix: {
            label: 'Check your public robots.txt file',
            steps:
              'Open the robots.txt URL below. If your site uses crawler rules, serve them as a plain-text response at that address. Check that the URL is reachable without signing in.',
            retest:
              'Request ' +
              at('/robots.txt') +
              ' without signing in and confirm the public plain-text crawler rules can be read on this site.',
            resource: at('/robots.txt'),
            resourceLabel: 'Open robots.txt',
          },
        };
  const declared = robotsFile?.sitemaps
    .map((entry) => sameSiteUrl(entry, base))
    .find((entry) => entry && entry !== at('/sitemap.xml'));
  const defaultCoverage = sitemapCoverage(sitemap, base);
  const guideFound = validGuide(guide);
  const extra =
    declared && !defaultCoverage && !guideFound
      ? await probeHere(declared, 'application/xml, text/xml')
      : null;
  const coverage = defaultCoverage ?? (extra && sitemapCoverage(extra, base));
  const sitemapUrl = coverage ? (defaultCoverage ? sitemap : extra)?.url : null;
  const discoveryUnverified = [sitemap, guide, ...(extra ? [extra] : [])].some(
    probeUnverified,
  );
  const discovery: Check =
    coverage || guideFound
      ? {
          title: 'Check page discovery',
          state: 'pass',
          detail:
            coverage === 'Lists the homepage only'
              ? 'The sitemap lists only the homepage.' +
                (guideFound ? ' An llms.txt guide is also published.' : '')
              : coverage && guideFound
                ? 'Found a sitemap and an llms.txt page guide.'
                : coverage
                  ? 'Found a sitemap with page URLs.'
                  : 'Found an llms.txt guide with links.',
        }
      : {
          title: 'Check page discovery',
          state: discoveryUnverified ? 'unknown' : 'fix',
          detail: discoveryUnverified
            ? 'Couldn’t verify a sitemap or an llms.txt guide with page links.'
            : 'We could not find a sitemap or an llms.txt guide with public page links.',
          evidence: [
            evidenceFor('Sitemap', at('/sitemap.xml'), sitemap),
            evidenceFor('Page guide', at('/llms.txt'), guide),
            ...(extra && declared
              ? [evidenceFor('Sitemap declared in robots.txt', declared, extra)]
              : []),
          ],
          fix: {
            label: 'Publish a sitemap with your important pages',
            steps:
              'Enable sitemap generation in your site builder or publish a sitemap.xml file listing the canonical URLs of the public pages you want agents to find. If your sitemap uses a different path, add its full HTTPS URL as a Sitemap line in robots.txt.',
            retest:
              'Fetch ' +
              at('/sitemap.xml') +
              ' or its replacement advertised in robots.txt. Expect HTTP 200, sitemap XML, and the canonical URLs of the intended public pages. If you use ' +
              at('/llms.txt') +
              ' instead, expect HTTP 200 with a heading and links to those pages.',
            resource: 'https://www.sitemaps.org/protocol.html',
            resourceLabel: 'Read the sitemap guide',
          },
        };
  return {
    domain,
    url: publicAddress(base),
    checkedAt: checkedAt(),
    homepageRedirect: null,
    spaceshipListing: publicSpaceshipListing,
    nameservers,
    checks: [access, readable, policy, discovery],
    evidence: [
      connection,
      contentEvidence(home, markdown, words, markdownWords),
      {
        title: 'Page discovery',
        observations: [
          {
            label: 'robots.txt',
            value: robotsFile
              ? 'Read successfully'
              : absent
                ? 'No file returned'
                : 'Could not read',
            detail: robots.url?.pathname,
            href: robots.url ? publicAddress(robots.url) : undefined,
          },
          {
            label: 'Sitemap',
            value: coverage ?? 'No valid sitemap found',
            detail: sitemapUrl?.pathname,
            href: sitemapUrl ? publicAddress(sitemapUrl) : undefined,
          },
          {
            label: 'llms.txt guide',
            value: guideFound ? 'Published' : 'No guide with page links found',
            detail: guideFound ? guide.url?.pathname : undefined,
            href:
              guideFound && guide.url ? publicAddress(guide.url) : undefined,
          },
        ],
      },
      serviceEvidence(catalog, mcp, a2a),
    ],
  };
}
