import assert from 'node:assert/strict';
import { launchReferralBrowser } from './referral-browser-qualification.mjs';

export async function qualifyWorkspaceTheme({
  origin,
  workspace,
  token,
  request,
}) {
  const browser = await launchReferralBrowser(process.env.DOMBOT_UI_QA_TOOLS);
  try {
    const context = await browser.newContext({ colorScheme: 'dark' });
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
      const req = route.request();
      const url = new URL(req.url());
      if (url.origin !== origin) return route.abort();
      const res = await request(url.pathname + url.search, {
        method: req.method(),
        headers: await req.allHeaders(),
        body: req.postDataBuffer() ?? undefined,
      });
      await route.fulfill({
        status: res.status,
        headers: Object.fromEntries(res.headers),
        body: Buffer.from(await res.arrayBuffer()),
      });
    });
    const page = await context.newPage();
    page.setDefaultTimeout(12000);
    const digest = origin + '/account/readiness/digest';
    const mode = async (name) =>
      page.locator('html[data-workspace-theme="' + name + '"]').waitFor();
    const choose = async (name) => {
      await page
        .getByRole('radio', { name, exact: true })
        .filter({ visible: true })
        .first()
        .click();
      assert.equal(
        await page.evaluate(() => localStorage.getItem('dombot-theme')),
        name.toLowerCase(),
      );
    };
    await page.goto(digest);
    await mode('light');
    const domains = () =>
      page
        .getByRole('navigation', { name: 'Portfolio navigation' })
        .getByRole('link', { name: 'Domains', exact: true });
    await domains().click();
    await choose('Dark');
    await page.goto(digest);
    await mode('dark');
    const rgb = async (selector) =>
      page
        .locator(selector)
        .first()
        .evaluate((el) => getComputedStyle(el).backgroundColor);
    assert.equal(await rgb('body'), 'rgb(20, 28, 23)');
    assert.equal(await rgb('.check-surface'), 'rgb(28, 39, 32)');
    await domains().click();
    await page.locator('html.dark').waitFor();
    await choose('Auto');
    await page.goto(digest);
    await mode('dark');
    await page.emulateMedia({ colorScheme: 'light' });
    await mode('light');
    await page.emulateMedia({ colorScheme: 'dark' });
    await mode('dark');
    await page.goto(origin + '/security');
    assert.equal(
      await page
        .locator('[data-workspace-theme], script[src*="workspace-theme"]')
        .count(),
      0,
    );
    await page.addInitScript(() =>
      Object.defineProperty(window, 'localStorage', {
        get() {
          throw new DOMException('Storage blocked', 'SecurityError');
        },
      }),
    );
    await page.goto(digest);
    await mode('light');
    assert.equal(
      await page
        .locator('body')
        .evaluate((el) => getComputedStyle(el).colorScheme),
      'light',
    );
    await context.close();
  } finally {
    await browser.close();
  }
}
