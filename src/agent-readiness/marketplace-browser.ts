import { readBoundedUtf8 } from '../shared/bounded-utf8';
import {
  askingPrice,
  exactDomain,
  record,
  sedoBuyNowPrice,
} from './marketplace-prices';
import type { AskingPrice } from './sale-signal';

export type MarketplaceScrapeOptions = {
  url: string;
  allowRequestPattern: string[];
  gotoOptions: { waitUntil: 'domcontentloaded'; timeout: number };
  waitForSelector: { selector: string; visible: true; timeout: number };
  actionTimeout: number;
  waitForTimeout: number;
  cacheTTL: number;
  elements: { selector: string }[];
};

export type MarketplaceBrowserBinding = {
  quickAction(
    action: 'scrape',
    options: MarketplaceScrapeOptions,
  ): Promise<Response>;
};

export type MarketplaceBudgetDatabase = {
  prepare(sql: string): {
    bind(...values: (string | number)[]): {
      first<T = unknown>(): Promise<T | null>;
      run(): Promise<unknown>;
    };
  };
};

type BrowserMarketplace = 'GoDaddy / Afternic' | 'Sedo';
type BrowserFinding =
  | { status: 'active'; price: AskingPrice; checkedAt: string }
  | { status: 'not-shown'; checkedAt: string };
export type MarketplaceBrowser = (
  marketplace: BrowserMarketplace,
  domain: string,
) => Promise<BrowserFinding | null>;

const dailyBrowserLimit = 36;
const offerLifetimeMs = 5 * 60_000;

const afternicButton =
  'a[data-testid="domain-buy-button"]:not([aria-disabled="true"])';
const providers = {
  'GoDaddy / Afternic': {
    page: (domain: string) =>
      'https://www.afternic.com/domain/' + encodeURIComponent(domain),
    origins: [
      '^https://([a-z0-9-]+\\.)?afternic\\.com/',
      '^https://([a-z0-9-]+\\.)?wsimg\\.com/',
      '^https://api\\.godaddy\\.com/',
    ],
    heading: 'h1',
    price: '[data-testid="domain-buy-radio-button"]:enabled',
    action: afternicButton,
  },
  Sedo: {
    page: (domain: string) =>
      'https://sedo.com/api/domain-details/information/' +
      encodeURIComponent(domain),
    origins: ['^https://([a-z0-9-]+\\.)*sedo\\.com/'],
    heading: 'pre',
    price: 'pre',
    action: 'pre',
  },
};

type Element = {
  text: string;
  width: number;
  height: number;
  attributes?: { name: string; value: string }[];
};
type Scrape = {
  success?: boolean;
  meta?: { status?: number; finalUrl?: string };
  result?: { selector: string; results: Element[] }[];
};

function visible(data: Scrape, selector: string) {
  return data.result
    ?.find((row) => row.selector === selector)
    ?.results.find(
      (element) =>
        element.width > 0 &&
        element.height > 0 &&
        typeof element.text === 'string',
    );
}

function sedoListingNotShown(data: Scrape, url: string) {
  // The outer response is from Browser Run. Its navigation metadata and
  // the rendered Sedo response together identify an exact listing miss.
  if (
    data.success !== true ||
    data.meta?.status !== 404 ||
    data.meta.finalUrl !== url
  )
    return false;
  const body = visible(data, 'pre')?.text;
  if (!body) return false;
  const problem = record(JSON.parse(body));
  return problem?.status === 404 && problem.detail === 'Not Found';
}

function afternicCheckoutMatches(action: Element, domain: string) {
  const href = action.attributes?.find(({ name }) => name === 'href')?.value;
  if (!href) return false;
  const url = new URL(href);
  return (
    url.origin === 'https://checkoutlink.godaddy.com' &&
    !url.username &&
    !url.password &&
    url.pathname === '/lander/' + encodeURIComponent(domain)
  );
}

function priceFromPage(
  data: Scrape,
  marketplace: BrowserMarketplace,
  domain: string,
): AskingPrice | null {
  if (marketplace === 'Sedo') {
    const publicData = visible(data, 'pre')?.text;
    return publicData ? (sedoBuyNowPrice(publicData, domain) ?? null) : null;
  }
  const { heading, price, action } = providers[marketplace];
  const name = visible(data, heading)?.text;
  const buy = visible(data, action);
  const amount = visible(data, price)?.text.trim();
  if (
    !name ||
    !exactDomain(name.trim(), domain) ||
    !buy ||
    !/^buy\s+now$/i.test(buy.text.trim()) ||
    !amount
  )
    return null;
  if (!afternicCheckoutMatches(buy, domain)) return null;
  // Read price and currency from the visible buy-now control, never from
  // site-wide marketing text, a valuation, or an offer minimum.
  const match =
    /^(?:Buy\s+now\s*)?\$?((?:\d{1,3}(?:,\d{3})+|\d{1,14})(?:\.\d{1,2})?)\s+(USD|EUR|GBP)$/i.exec(
      amount,
    );
  if (!match) return null;
  const value = match[1].replace(/,/g, '');
  return askingPrice(match[2].toUpperCase(), value) ?? null;
}

export function marketplaceBrowser(
  browser: MarketplaceBrowserBinding | undefined,
  database: MarketplaceBudgetDatabase | undefined,
  reserveBrowser?: (host: string) => Promise<boolean>,
): MarketplaceBrowser | undefined {
  if (!browser || !database) return undefined;
  return async (marketplace, domain) => {
    const now = Date.now();
    const day = new Date(now).toISOString().slice(0, 10);
    try {
      const cached = await database
        .prepare(
          'SELECT checked_at, currency, amount FROM marketplace_browser_offers WHERE marketplace = ? AND domain = ? AND checked_at > ?',
        )
        .bind(marketplace, domain, now - offerLifetimeMs)
        .first<AskingPrice & { checked_at: number }>();
      if (cached)
        return {
          status: 'active',
          price: { currency: cached.currency, amount: cached.amount },
          checkedAt: new Date(cached.checked_at).toISOString(),
        };
      const { page, origins, heading, price, action } = providers[marketplace];
      const url = page(domain);
      if (reserveBrowser && !(await reserveBrowser(new URL(url).hostname)))
        return null;
      // A shared atomic reservation caps usage across Worker locations,
      // including checks that time out or return an inaccessible page.
      const slot = await database
        .prepare(
          'INSERT INTO marketplace_browser_budget (day, attempts) VALUES (?, 1) ON CONFLICT (day) DO UPDATE SET attempts = attempts + 1 WHERE attempts < ? RETURNING attempts',
        )
        .bind(day, dailyBrowserLimit)
        .first();
      if (!slot) return null;

      const response = await browser.quickAction('scrape', {
        url,
        allowRequestPattern: origins,
        gotoOptions: { waitUntil: 'domcontentloaded', timeout: 6500 },
        waitForSelector: { selector: action, visible: true, timeout: 7000 },
        actionTimeout: 8000,
        waitForTimeout: 2200,
        cacheTTL: 0,
        elements: [...new Set([heading, price, action])].map((selector) => ({
          selector,
        })),
      });
      if (!response.ok) {
        await response.body?.cancel();
        return null;
      }
      const parsed = JSON.parse(
        await readBoundedUtf8(response.body, 64 * 1024),
      ) as Scrape;
      if (marketplace === 'Sedo' && sedoListingNotShown(parsed, url))
        return { status: 'not-shown', checkedAt: new Date().toISOString() };

      const verifiedPrice = priceFromPage(parsed, marketplace, domain);
      if (!verifiedPrice) return null;

      const checkedAt = Date.now();
      await database
        .prepare(
          'INSERT INTO marketplace_browser_offers (marketplace, domain, checked_at, currency, amount) VALUES (?, ?, ?, ?, ?) ON CONFLICT (marketplace, domain) DO UPDATE SET checked_at = excluded.checked_at, currency = excluded.currency, amount = excluded.amount WHERE excluded.checked_at >= marketplace_browser_offers.checked_at',
        )
        .bind(
          marketplace,
          domain,
          checkedAt,
          verifiedPrice.currency,
          verifiedPrice.amount,
        )
        .run();
      return {
        status: 'active',
        price: verifiedPrice,
        checkedAt: new Date(checkedAt).toISOString(),
      };
    } catch {
      // A browser challenge, provider markup change, or quota-store outage
      // cannot promote an unverified listing.
      return null;
    }
  };
}
