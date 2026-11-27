import { describe, expect, it } from 'vitest';
import { marketId } from '../../api/schemas';
import { isMarketId, marketCatalog, marketInfo } from './registry';

describe('market catalog', () => {
  it('admits exactly the API market IDs and assigns each catalog entry its own ID', () => {
    expect(marketId.options).toEqual([
      'afternic',
      'atom',
      'dynadot',
      'sedo',
      'spaceship',
    ]);
    expect(
      marketCatalog()
        .map(({ id }) => id)
        .sort(),
    ).toEqual(marketId.options);
    for (const id of marketId.options) {
      expect(isMarketId(id)).toBe(true);
      expect(marketInfo(id).id).toBe(id);
    }
    expect(isMarketId('constructor')).toBe(false);
    expect(marketId.safeParse('constructor').success).toBe(false);
  });

  it('has each market’s nameservers, with unique keys and lowercase hosts', () => {
    const catalog = marketCatalog();
    // SellerHub has none: it verifies by TXT record only.
    for (const m of catalog.filter((m) => m.id !== 'spaceship')) {
      expect(m.nameservers.length).toBeGreaterThan(0);
    }
    const keys = catalog.flatMap((m) => m.nameservers.map((s) => s.key));
    expect(new Set(keys).size).toBe(keys.length);
    for (const s of catalog.flatMap((m) => m.nameservers)) {
      for (const h of s.hosts) expect(h).toBe(h.toLowerCase());
    }
  });
});
