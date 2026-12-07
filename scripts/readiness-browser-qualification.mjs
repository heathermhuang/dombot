import assert from 'node:assert/strict';
import { launchReferralBrowser } from './referral-browser-qualification.mjs';

export async function qualifyPortfolioReadiness({
  origin,
  workspace,
  token,
  request,
  domain,
  salesEditing = true,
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
        await page.goto(origin + '/w/' + workspace + '/#/');
        if (width < 500)
          await page
            .getByText('Page and domain details', { exact: true })
            .filter({ visible: true })
            .first()
            .click();
        const ready = page
          .getByRole('link', { name: 'Agent readiness', exact: true })
          .filter({ visible: true });
        await ready
          .or(
            page.getByRole('button', {
              name: 'Public page actions for ' + domain,
            }),
          )
          .first()
          .waitFor()
          .catch(async (err) => {
            throw new Error(
              String(err) +
                ' ' +
                problems.join(', ') +
                ' ' +
                (await page.locator('body').innerText()).slice(0, 2400),
            );
          });
        if (await ready.count()) await ready.first().click();
        else {
          await page
            .getByRole('button', { name: 'Public page actions for ' + domain })
            .filter({ visible: true })
            .first()
            .click();
          await page
            .getByRole('menuitem', { name: 'Agent readiness', exact: true })
            .filter({ visible: true })
            .first()
            .click();
        }
        if (
          await page.getByRole('link', { name: 'Choose another goal' }).count()
        )
          await page.getByRole('link', { name: 'Choose another goal' }).click();
        await page.getByRole('button', { name: 'Sell this domain' }).click();
        await page
          .getByText(
            salesEditing
              ? 'The public catalog has no current listing for this portfolio.'
              : 'Sales editing is disabled for this portfolio. This domain has no published Sales listing.',
          )
          .waitFor();
      } finally {
        await context.close();
      }
    }
  } finally {
    await browser.close();
  }
}
