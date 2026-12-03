import { publicPageStyles } from '../shared/public-page-style';
import {
  salesEscape as escape,
  salesHeaders,
} from '../shared/render-sales-lander';
import { brandFontPath, brandFontResponse } from '../shared/brand-font';
import { scanDomain, scanReadiness } from './scan';
import { readBoundedUtf8 } from '../shared/bounded-utf8';

type Result = Awaited<ReturnType<typeof scanReadiness>>;
type ScanEnv = {
  SCAN_LIMIT: { limit(input: { key: string }): Promise<{ success: boolean }> };
};
const maxDomains = 5;
const headers = {
  ...salesHeaders,
  'Cache-Control': 'no-store, no-transform',
  'Referrer-Policy': 'same-origin',
};
const home = 'https://domains.domains';
const scannerCss = `
:root{color-scheme:light;--paper:#fbefda;--surface:#fff9ed;--ink:#193729;--accent:#193729;--on-accent:#fff9ed;--muted:#46574a;--line:#c9cbb8;--focus:#b3421b}
.public-header,main,.public-footer{max-width:1100px}.public-header{gap:20px}.public-header nav{display:flex;gap:18px;align-items:center;font-size:14px;font-weight:650}.wordmark{color:var(--ink);text-decoration:none}
.scan-intro{padding:clamp(28px,5vw,62px) 0 26px}.scan-intro h1{font-size:clamp(40px,6.5vw,76px);line-height:1.02;letter-spacing:-.045em;margin:8px 0 18px;font-weight:800}.scan-intro em{color:#ad3d18;font-style:normal}.scan-intro p{max-width:61ch;margin:0;color:var(--muted);font-size:18px;line-height:1.5}
.scan-intro .eyebrow{font-size:12px;letter-spacing:.1em;color:#884025;font-weight:700}.scan-grid{display:grid;grid-template-columns:minmax(0,1.5fr) minmax(230px,.8fr);gap:clamp(20px,5vw,65px);align-items:start}
.scan-form,.portfolio-help,.scan-result{border:1px solid var(--line);border-radius:10px;background:var(--surface);padding:clamp(20px,3vw,32px)}
.scan-form label,.portfolio-help h2{display:block;font-size:21px;letter-spacing:-.035em;font-weight:750;margin:0 0 6px}.scan-form textarea{display:block;width:100%;color:var(--ink);background:#fffdf6;line-height:1.5;resize:vertical;min-height:104px;margin:14px 0}.note{font-size:14px;color:var(--muted);margin:0}.scan-form button,.action{display:inline-flex;align-items:center;background:var(--ink);border:0;border-radius:6px;color:#fff8e9;font-weight:700;min-height:44px;padding:10px 18px;text-decoration:none}
.portfolio-help{background:var(--ink);color:#fff4db}.portfolio-help h2{color:inherit}.portfolio-help p{font-size:15px;line-height:1.5;margin:10px 0 17px}.portfolio-help a{color:#ffae89;font-weight:700}.error{color:#943517;font-weight:650}
.scan-output{margin:0 0 36px}.scan-output h2{font-size:clamp(25px,3.5vw,40px);margin:0 0 8px;line-height:1.15;letter-spacing:-.04em}.scan-result{margin:14px 0;padding:15px 20px}.scan-result summary{cursor:pointer;overflow-wrap:anywhere;min-height:44px;padding:8px 0}.scan-result summary strong{font-size:19px}.scan-result summary small{display:block;color:var(--muted);margin-left:15px}.scan-result ul{list-style:none;padding:0;margin:10px 0}.scan-result li{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:4px 12px;padding:12px 0;border-top:1px solid var(--line)}.scan-result li p{grid-column:1/-1;margin:0;font-size:14px;color:var(--muted)}.scan-result li span{font-size:13px;font-weight:650}.result-next{display:flex;align-items:center;flex-wrap:wrap;gap:12px 20px;margin-top:18px}.result-next p{margin:4px 0 8px}
@media(max-width:700px){.scan-grid{grid-template-columns:1fr}.public-header{flex-wrap:wrap;padding-block:15px}.scan-intro{padding-top:26px}.scan-result{padding-inline:14px}}
`;

function page(domains = '', results: Result[] = [], error = '', status = 200) {
  const reports = results
    .map((item) => {
      const found = item.checks.filter((c) => c.status === 'pass').length;
      const unknown = item.checks.filter(
        (c) => c.status === 'unverified',
      ).length;
      const first = item.checks.find((c) => c.id === 'lander');
      const contact = item.checks.find((c) => c.id === 'completion');
      const next =
        first?.status === 'missing'
          ? 'If you want inquiries for this name, publish its listing and scan again.'
          : contact?.status === 'missing'
            ? 'Add an inquiry or broker link to your public listing, then check it again.'
            : unknown
              ? 'Some sources could not be verified. Retry this listing before changing its settings.'
              : 'Review the signals below against the price and inquiry options you want buyers to see.';
      return `<details class="scan-result" ${results.length === 1 ? 'open' : ''}><summary><strong>${escape(item.domain)}</strong><small>${found} of ${item.checks.length} signals found${unknown ? ` · ${unknown} unverified` : ''}</small></summary>
      <p>${next}</p><ul>${item.checks.map((check) => `<li><strong>${escape(check.label)}</strong><span>${check.status === 'pass' ? 'Found' : check.status === 'unverified' ? 'Unverified' : 'Not found'}</span><p>${check.status === 'unverified' ? 'This check could not be confirmed from public evidence.' : escape(check.detail)}</p></li>`).join('')}</ul></details>`;
    })
    .join('');
  const html = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
    <title>Public listing check · Domains.Domains</title><meta name="description" content="Check the price, inquiry route and discovery signals buyers’ assistants can read on your published domain listings.">
    <style>${publicPageStyles}${scannerCss}</style></head><body><a class="skip-link" href="#main-content">Skip to content</a><header class="public-header"><a class="wordmark" href="${home}/">domains.domains</a><nav aria-label="Product"><a href="${home}/#readiness">Connect your AI</a><a href="${home}/app">My portfolio</a></nav></header>
    <main id="main-content"><section class="scan-intro"><p class="eyebrow">PUBLIC LISTINGS</p><h1>What can a buyer’s AI <em>see?</em></h1><p>Choose which domains to publish from your Domains.Domains portfolio. For each public listing, see whether a buyer’s assistant can find the name, read a price, and reach you.</p></section>
    ${results.length ? `<section class="scan-output"><h2>Your listing results</h2><p class="note">These checks read public pages and DNS. A price check applies when you want to publish a numeric asking price.</p>${reports}<div class="result-next"><a class="action" href="${home}/account/agent-listings">View my published listings</a> <a href="${home}/connect-agent">Connect an AI to the buyer catalog</a></div></section>` : ''}
    <div class="scan-grid"><form class="scan-form" method="post" action="/" id="listing-check"><label for="domains">Check a published listing</label><p id="scan-hint" class="note">Enter up to ${maxDomains} public domain names, one per line or separated by commas.</p>
    <textarea id="domains" name="domains" rows="3" required maxlength="1300" aria-describedby="scan-hint${error ? ' scan-error' : ''}"${error ? ' aria-invalid="true"' : ''}>${escape(domains)}</textarea>
    ${error ? `<p class="error" id="scan-error" role="alert">${escape(error)}</p>` : ''}<button type="submit">Check public listing signals</button></form>
    <aside class="portfolio-help"><h2>Using AI with your own domains?</h2><p>Connect your registrars to Domains.Domains, then give your assistant access through MCP. Your holdings can stay private.</p><a href="${home}/#readiness">Set up portfolio access →</a></aside></div></main>
    <footer class="public-footer"><a href="${home}/source">Source · AGPL</a><p class="attribution">domains.domains is a hosted, multi-tenant version of <a href="https://github.com/aoxborrow/dombot">aoxborrow/dombot</a>.</p></footer></body></html>`;
  const responseHeaders = new Headers(headers);
  responseHeaders.set('Content-Type', 'text/html; charset=utf-8');
  if (!domains && !results.length && !error)
    responseHeaders.delete('X-Robots-Tag');
  return new Response(html, { status, headers: responseHeaders });
}

export default {
  async fetch(request: Request, env: ScanEnv) {
    const url = new URL(request.url);
    if (url.pathname === brandFontPath && request.method === 'GET')
      return brandFontResponse();
    if (url.pathname !== '/' && url.pathname !== '/api/scan')
      return new Response('Not found', { status: 404, headers });
    const json = url.pathname === '/api/scan';
    if (!json && request.method === 'GET') return page();
    if (request.method !== 'POST')
      return new Response('Method not allowed', { status: 405, headers });
    const error = (message: string, status: number, values = '') =>
      json
        ? Response.json({ error: message }, { status, headers })
        : page(values, [], message, status);
    if (!json && request.headers.get('origin') !== url.origin)
      return error('Open the scanner and submit the form again.', 403);
    const ip = request.headers.get('cf-connecting-ip') ?? 'local';
    if (!(await env.SCAN_LIMIT.limit({ key: ip })).success)
      return error('Scan limit reached. Try again in a minute.', 429);
    let values = '';
    let domains: string[];
    try {
      const raw = await readBoundedUtf8(request.body, 4096);
      const list: unknown = json
        ? JSON.parse(raw)?.domains
        : new URLSearchParams(raw).get('domains');
      if (json) {
        if (
          !Array.isArray(list) ||
          list.length > maxDomains ||
          list.some((item) => typeof item !== 'string')
        )
          return error('Provide an array of up to five domain names.', 400);
        values = list.join('\n');
      } else {
        if (typeof list !== 'string')
          return error('Enter at least one domain.', 400);
        values = list;
      }
      if (values.length > 1300)
        return error('The domain list is too long.', 400);
      domains = [
        ...new Set(
          values
            .split(/[\s,]+/)
            .filter(Boolean)
            .map(scanDomain),
        ),
      ];
      if (!domains.length || domains.length > maxDomains)
        return error('Enter between one and five domains.', 400, values);
    } catch {
      return error(
        'Enter valid public domain names.',
        400,
        values.slice(0, 1300),
      );
    }
    const results = await Promise.all(
      domains.map((domain) => scanReadiness(domain)),
    );
    return json
      ? Response.json(
          { results, fixUrl: 'https://domains.domains/' },
          { headers },
        )
      : page(values, results);
  },
};
