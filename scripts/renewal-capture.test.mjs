import { readFileSync } from 'node:fs';
import { it, expect, vi, afterEach } from 'vitest';
import { collect } from '../hosted/renewal-capture/table.js';
import { renewalCaptureZip } from '../hosted/generated-auth';
import { createRequire } from 'node:module';
const { unzipSync } = createRequire(
  new URL('../hosted/package.json', import.meta.url),
)('fflate');
afterEach(() => vi.unstubAllGlobals());
it('ships exactly the reviewed files and no standing access to registrars', () => {
  const archive = unzipSync(Buffer.from(renewalCaptureZip, 'base64'));
  expect(Object.keys(archive).sort()).toEqual([
    'manifest.json',
    'observe.js',
    'popup.html',
    'popup.js',
    'table.js',
    'worker.js',
  ]);
  for (const [name, bytes] of Object.entries(archive))
    expect(
      Buffer.from(bytes).equals(readFileSync('hosted/renewal-capture/' + name)),
    ).toBe(true);
  const manifest = JSON.parse(Buffer.from(archive['manifest.json']).toString());
  expect(manifest.permissions).toEqual(['storage', 'scripting', 'activeTab']);
  expect(manifest.host_permissions).toEqual(['https://domains.domains/*']);
});
it('handles visible USD and EUR rows, refuses duplicate, multi-year and unselected prices', () => {
  const element = (innerText) => ({ innerText, getClientRects: () => [1] });
  const cfg = {
    origin: 'https://www.dynadot.com',
    path: '/names',
    domain: 'Domains',
    price: 'Renewal Cost',
    currency: 'USD',
    names: ['a.app', 'b.page', 'c.ai', 'd.app', 'e.app', 'f.app'],
  };
  const table = {
    ...element(''),
    querySelectorAll: (q) =>
      q.includes('thead')
        ? ['Domains (7)', 'Renewal Cost', 'Other'].map(element)
        : [
            ['a.app', '$1,098.90 - Renew'],
            ['b.page', '$50'],
            ['b.page', '$60'],
            ['c.ai', '$33'],
            ['d.app', '€12'],
            ['e.app', '$44 / 2 years'],
            ['f.app', '45'],
            ['not-selected.page', '$14.50'],
          ].map((row) => ({ cells: row.map(element) })),
  };
  const doc = { visibilityState: 'visible', querySelectorAll: () => [table] };
  vi.stubGlobal('document', doc);
  vi.stubGlobal('getComputedStyle', () => ({ visibility: 'visible' }));
  const run = (conf, loc = new URL(cfg.origin + cfg.path)) => {
    vi.stubGlobal('location', loc);
    return collect(conf);
  };
  expect(run(cfg)).toEqual([{ name: 'a.app', amount: 1098.9 }]);
  expect(run({ ...cfg, currency: 'EUR' })).toEqual([
    { name: 'd.app', amount: 12 },
  ]);
  expect(run(cfg, new URL(cfg.origin + '/other'))).toEqual([]);
  doc.visibilityState = 'hidden';
  expect(run(cfg)).toEqual([]);
});
