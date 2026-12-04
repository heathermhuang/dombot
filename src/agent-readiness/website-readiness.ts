import { readinessProbe, type ProbeFetch } from './scan';
import {
  connectionEvidence,
  contentEvidence,
  nameserversFor,
  publicAddress,
  serviceEvidence,
} from './readiness-evidence';

const searchCrawlers = [
  { name: 'ChatGPT Search', agent: 'OAI-SearchBot' },
  { name: 'Claude Search', agent: 'Claude-SearchBot' },
] as const;
type State = 'pass' | 'fix' | 'unknown' | 'skipped';
type Check = {
  title: string;
  state: State;
  detail: string;
  fix?: {
    label: string;
    steps: string;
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

const validSitemap = (probe: Probe) =>
  Boolean(
    probe.page &&
    /^(?:application|text)\/xml(?:;|$)/i.test(probe.page.type) &&
    /<(?:urlset|sitemapindex)(?:\s|>)/i.test(probe.page.text) &&
    /<loc>\s*https?:\/\/[^<]+\s*<\/loc>/i.test(probe.page.text),
  );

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

function homepageCheck(home: Probe, initial: string): Check {
  if (home.challenge || home.status === 403 || home.status === 401)
    return {
      title: 'Open the homepage',
      state: 'fix',
      detail: home.challenge
        ? 'The homepage returned a browser challenge.'
        : 'The homepage returned HTTP ' + home.status + '.',
      fix: {
        label: 'Make the public homepage accessible',
        steps:
          'Check the homepage in a signed-out browser and review the access rules on your host or CDN. If the homepage is intended to be public, serve it over HTTPS without an interactive challenge or a sign-in. Keep protected pages behind their existing access controls.',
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
      fix: {
        label: 'Check the public HTTPS address',
        steps:
          'Open the domain over HTTPS in a private browser window. If the page fails, check that the domain points to the right host, the certificate covers the domain, and the homepage returns HTTP 200. Then run the check again.',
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
  const [home, nameservers] = await Promise.all([
    probe(initial, 'text/html, text/plain, text/markdown'),
    nameserversFor(domain, send),
  ]);
  const connection = connectionEvidence(home, nameservers, initial);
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
      evidence: [connection],
      checks: [
        access,
        skipped('Read the homepage'),
        skipped('Allow AI search crawlers'),
        skipped('Find other pages'),
      ],
    };
  const base = home.url;
  const at = (path: string) => new URL(path, base).href;
  const [markdown, robots, sitemap, guide, catalog, mcp, a2a] =
    await Promise.all([
      probe(base.href, 'text/markdown'),
      probe(at('/robots.txt'), 'text/plain'),
      probe(at('/sitemap.xml'), 'application/xml, text/xml'),
      probe(at('/llms.txt'), 'text/plain, text/markdown'),
      probe(
        at('/.well-known/api-catalog'),
        'application/linkset+json, application/json',
      ),
      probe(at('/.well-known/mcp/server-card.json'), 'application/json'),
      probe(at('/.well-known/agent-card.json'), 'application/json'),
    ]);
  const markdownWords =
    markdown.page &&
    /^text\/markdown(?:;|$)/i.test(markdown.page.type) &&
    !markdown.challenge
      ? contentWords(markdown.page.text, false)
      : 0;
  const words =
    home.page && /^text\/(?:html|plain|markdown)(?:;|$)/i.test(home.page.type)
      ? contentWords(home.page.text, /^text\/html/i.test(home.page.type))
      : 0;
  const readable: Check =
    words >= 20 || markdownWords >= 20
      ? {
          title: 'Read the homepage',
          state: 'pass',
          detail:
            markdownWords >= 20
              ? 'The site serves readable Markdown on request.'
              : 'Found public text in the response without running JavaScript.',
        }
      : {
          title: 'Read the homepage',
          state: home.page ? 'fix' : 'unknown',
          detail: home.page
            ? 'The public response contains little readable text.'
            : 'The request opened the homepage, but its content could not be checked.',
          fix: {
            label: 'Put your key information in the page response',
            steps:
              'Add a visible heading and a short description of what the site does in the HTML served by your host. If your current site loads this content only after JavaScript runs, render those sections on the server or serve an equivalent Markdown response.',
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
        fix: {
          label: 'Review the blocked search crawlers',
          steps:
            'If you want the homepage in ' +
            blocked.map(({ name }) => name).join(' and ') +
            ', update the rules for ' +
            blocked.map(({ agent }) => agent).join(' and ') +
            ' so they can fetch this URL. Keep unrelated crawl and training rules in place.',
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
          detail: 'The public robots.txt rules could not be read.',
          fix: {
            label: 'Check your public robots.txt file',
            steps:
              'Open the robots.txt URL below. If your site uses crawler rules, serve them as a plain-text response at that address. Check that the URL is reachable without signing in.',
            resource: at('/robots.txt'),
            resourceLabel: 'Open robots.txt',
          },
        };
  const declared = robotsFile?.sitemaps
    .map((entry) => sameSiteUrl(entry, base))
    .find((entry) => entry && entry !== at('/sitemap.xml'));
  const extra =
    declared && !validSitemap(sitemap) && !validGuide(guide)
      ? await probe(declared, 'application/xml, text/xml')
      : null;
  const sitemapFound =
    validSitemap(sitemap) || Boolean(extra && validSitemap(extra));
  const guideFound = validGuide(guide);
  const discovery: Check =
    sitemapFound || guideFound
      ? {
          title: 'Find other pages',
          state: 'pass',
          detail:
            sitemapFound && guideFound
              ? 'Found a sitemap and an llms.txt page guide.'
              : sitemapFound
                ? 'Found a sitemap with public page links.'
                : 'Found an llms.txt guide with public page links.',
        }
      : {
          title: 'Find other pages',
          state: [sitemap, guide, ...(extra ? [extra] : [])].some(
            (file) =>
              file.status === null || file.status === 429 || file.status >= 500,
          )
            ? 'unknown'
            : 'fix',
          detail:
            'We could not find a sitemap or an llms.txt guide with public page links.',
          fix: {
            label: 'Publish a sitemap with your important pages',
            steps:
              'Enable sitemap generation in your site builder or publish a sitemap.xml file listing the canonical URLs of the public pages you want agents to find. If your sitemap uses a different path, add its full HTTPS URL as a Sitemap line in robots.txt.',
            resource: 'https://www.sitemaps.org/protocol.html',
            resourceLabel: 'Read the sitemap guide',
          },
        };
  return {
    domain,
    url: publicAddress(base),
    checkedAt: checkedAt(),
    checks: [access, readable, policy, discovery],
    evidence: [
      connection,
      contentEvidence(home, words, markdownWords),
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
          },
          {
            label: 'Sitemap',
            value: sitemapFound ? 'Published' : 'No valid sitemap found',
            detail: sitemapFound
              ? validSitemap(sitemap)
                ? sitemap.url?.pathname
                : extra?.url?.pathname
              : undefined,
          },
          {
            label: 'llms.txt guide',
            value: guideFound ? 'Published' : 'No guide with page links found',
            detail: guideFound ? guide.url?.pathname : undefined,
          },
        ],
      },
      serviceEvidence(catalog, mcp, a2a),
    ],
  };
}
