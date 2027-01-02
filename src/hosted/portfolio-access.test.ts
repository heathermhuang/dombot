import { expect, it } from 'vitest';
import { inPortfolioScope, portfolioScope } from './portfolio-access';
import { domainControlWorkspaces } from './sales-domain-control';
import { parkioEnabled } from './parkio-connector';
import { legacyPortfolioUrl } from './launch';
import { catalogAgentCard } from './agent-a2a';

it('applies feature eligibility across unrelated portfolios and still fails closed on invalid setup', () => {
  const primary = crypto.randomUUID(),
    other = crypto.randomUUID();
  const env = {
    PARKIO_LOGIN: {},
    PARKIO_BROWSER: {},
    PARKIO_LOGIN_SECRET: 'a'.repeat(34),
    PARKIO_CONNECTOR_ENABLED: 'true',
    PARKIO_CONNECTOR_WORKSPACES: '["*"]',
    SALES_DOMAIN_CONTROL_ENABLED: 'true',
    SALES_DOMAIN_CONTROL_WORKSPACES: '["*"]',
  } as unknown as HostedEnv;
  for (const id of [primary, other]) {
    expect(parkioEnabled(env, id)).toBe(true);
    expect(inPortfolioScope(domainControlWorkspaces(env), id)).toBe(true);
    expect(parkioEnabled({ ...env, PARKIO_LOGIN_SECRET: '' }, id)).toBe(false);
  }
  for (const raw of [undefined, 'bad', '[]', '["*","bad"]']) {
    expect(inPortfolioScope(portfolioScope(raw), primary)).toBe(false);
  }
  expect(
    inPortfolioScope(portfolioScope(JSON.stringify([primary])), other),
  ).toBe(false);
});
it('uses a configured secure legacy bookmark and generic agent discovery prompts', () => {
  expect(legacyPortfolioUrl('https://seller.example')).toBe(
    'https://seller.example/',
  );
  for (const link of [
    'http://seller.example',
    'https://a@b.test',
    '//other',
    'https://seller.example/path',
  ])
    expect(legacyPortfolioUrl(link)).toBeNull();
  expect(
    catalogAgentCard('https://catalog.example').skills[0].examples.every(
      (q) => !q.includes('.'),
    ),
  ).toBe(true);
});
