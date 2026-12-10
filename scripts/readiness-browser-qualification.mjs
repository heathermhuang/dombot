import assert from 'node:assert/strict';
import { launchReferralBrowser } from './referral-browser-qualification.mjs';

export async function qualifyPortfolioReadiness({
  origin,
  workspace,
  token,
  request,
  domain,
  salesEditing = true,
  dashboardOnly = false,
}) {
  assert.equal(origin, 'https://catalog.example.com');
  const browser = await launchReferralBrowser(process.env.DOMBOT_UI_QA_TOOLS);
  try {
    for (const width of [1440, 390]) {
      const context = await browser.newContext({
        viewport: { width, height: 900 },
        hasTouch: width < 500,
        isMobile: width < 500,
      });
      try {
        await context.addCookies([
          {
            name: '__Host-dd_session',
            value: token,
            url: origin,
            secure: true,
            httpOnly: true,
          },
        ]);
        await context.route('**/*', async (route) => {
          const req = route.request(),
            url = new URL(req.url());
          if (url.origin !== origin) return route.abort();
          const response = await request(url.pathname + url.search, {
            method: req.method(),
            headers: await req.allHeaders(),
            body: req.postDataBuffer() ?? undefined,
          });
          await route.fulfill({
            status: response.status,
            headers: Object.fromEntries(response.headers),
            body: Buffer.from(await response.arrayBuffer()),
          });
        });
        const page = await context.newPage();
        const problems = [];
        page.on('pageerror', (error) => problems.push(error.message));
        page.on('response', (response) => {
          if (response.status() >= 400)
            problems.push(
              response.status() + ' ' + new URL(response.url()).pathname,
            );
        });
        page.setDefaultTimeout(12000);
        let checksStarted = 0;
        page.on('request', (req) => {
          if (
            req.method() === 'POST' &&
            /action=table-/.test(req.postData() ?? '')
          )
            checksStarted++;
        });
        await page.goto(origin + '/w/' + workspace + '/#/');
        if (dashboardOnly) {
          const addFilter = async (name, value) => {
            await page
              .getByRole('button', { name: 'Filters', exact: true })
              .filter({ visible: true })
              .first()
              .click();
            await page
              .getByRole('menuitemcheckbox', { name, exact: true })
              .click();
            await page
              .getByRole('menuitemcheckbox', { name: value, exact: true })
              .click();
            await page.keyboard.press('Escape');
          };
          const cell = (kind, target) =>
            page
              .getByRole('button', {
                name: new RegExp(
                  '^' + kind + ' for ' + target.replaceAll('.', '\\.') + ':',
                ),
              })
              .filter({ visible: true })
              .first();
          await addFilter('For-sale DNS', 'Invalid record');
          await cell('For-sale DNS', 'zzz-filter-sample.example').waitFor();
          await page
            .getByRole('button', { name: 'Clear For-sale DNS filter' })
            .filter({ visible: true })
            .first()
            .click();
          await addFilter('AI readiness', '2/4 passed');
          await cell('AI readiness', 'zzz-filter-sample.example').waitFor();
          assert.equal(await cell('AI readiness', domain).count(), 0);
          await page
            .getByRole('button', { name: 'Clear AI readiness filter' })
            .filter({ visible: true })
            .first()
            .click();
          assert.equal(checksStarted, 0);
          await page
            .getByRole('searchbox', { name: /Search/ })
            .filter({ visible: true })
            .first()
            .fill(domain);
          const target = cell('AI readiness', domain);
          const before = await target.getAttribute('aria-label');
          await target.click();
          if (!before.includes('Not checked'))
            await page
              .getByRole('button', { name: 'Check again', exact: true })
              .filter({ visible: true })
              .first()
              .click();
          await page
            .getByText('3/4 website checks passed.', { exact: true })
            .waitFor();
          assert.equal(checksStarted, 1);
          continue;
        }

        const websiteCell = page
          .getByRole('button', {
            name: new RegExp(
              '^AI readiness for ' + domain.replaceAll('.', '\\.'),
            ),
          })
          .filter({ visible: true })
          .first();
        const dnsCell = page
          .getByRole('button', {
            name: new RegExp(
              '^For-sale DNS for ' + domain.replaceAll('.', '\\.'),
            ),
          })
          .filter({ visible: true })
          .first();
        await websiteCell.waitFor();
        await dnsCell.waitFor();
        if (width < 500 && salesEditing)
          await page
            .getByText('Page and domain details', { exact: true })
            .filter({ visible: true })
            .first()
            .click();
        if (salesEditing) {
          await page
            .getByRole('button', {
              name: new RegExp(
                '^Sales page for ' + domain.replaceAll('.', '\\.'),
              ),
            })
            .filter({ visible: true })
            .first()
            .click();
          await page
            .getByRole('menuitem', { name: 'Check sales listing', exact: true })
            .click();
          await page
            .getByRole('navigation', { name: 'Domain checks' })
            .getByRole('link', { name: 'Sales listing', current: 'page' })
            .waitFor()
            .catch(async (e) => {
              throw new Error(
                e.message +
                  ' ' +
                  page.url() +
                  ' ' +
                  problems.join(',') +
                  ' ' +
                  (await page.locator('body').innerText()).slice(0, 900),
              );
            });
          await page.getByText('No listing in the public catalog.').waitFor();
        } else {
          const status = page
            .getByRole('button', {
              name: new RegExp(
                '^AI readiness for ' + domain.replaceAll('.', '\\.'),
              ),
            })
            .filter({ visible: true })
            .first();
          await status.click();
          const check = page.getByRole('button', {
            name: 'Check again',
            exact: true,
          });
          await check.waitFor();
          await page.getByRole('link', { name: 'Open website report' }).click();
          await page
            .getByRole('navigation', { name: 'Domain checks' })
            .getByRole('link', { name: 'Website readability', current: 'page' })
            .waitFor();
        }
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}
