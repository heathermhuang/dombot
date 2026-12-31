import { collect } from './table.js';
const busy = new Set();
async function observe(sender) {
  if (!sender.tab || sender.frameId !== 0 || !sender.documentId || !sender.url)
    return;
  const url = new URL(sender.url),
    origin = url.origin;
  if (url.protocol !== 'https:' || busy.has(origin)) return;
  busy.add(origin);
  try {
    const get = async () => (await chrome.storage.local.get(origin))[origin];
    const config = await get();
    if (!config || url.pathname !== config.path) return;
    const { names, path, currency, domain, price } = config;
    const [{ result: rows }] = await chrome.scripting.executeScript({
      target: { tabId: sender.tab.id, documentIds: [sender.documentId] },
      func: collect,
      args: [{ origin, names, path, currency, domain, price }],
    });
    const now = Date.now(),
      last = config.last || {};
    const changed = rows.filter(
      (r) =>
        last[r.name]?.amount !== r.amount ||
        now - last[r.name].at >= 7 * 86400000,
    );
    let status =
      'No matching annual fees visible. Check page, column names, currency and term.';
    if (rows.length) status = 'Prices already submitted for review.';
    if (changed.length) {
      if ((await get())?.revision !== config.revision) return;
      const response = await fetch(
        'https://domains.domains/api/renewal-capture',
        {
          method: 'POST',
          credentials: 'omit',
          redirect: 'error',
          referrerPolicy: 'no-referrer',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            inbox: config.inbox,
            at: now,
            currency,
            years: 1,
            rows: changed,
          }),
          signal: AbortSignal.timeout(15000),
        },
      );
      if (response.status === 202) {
        for (const row of changed)
          last[row.name] = { at: now, amount: row.amount };
        status =
          changed.length + ' submitted. Review matching holdings in Renewals.';
      } else
        status =
          'Submission declined. Check your private address, currency and inbox capacity.';
    }
    if ((await get())?.revision === config.revision)
      await chrome.storage.local.set({ [origin]: { ...config, last, status } });
  } finally {
    busy.delete(origin);
  }
}
chrome.runtime.onMessage.addListener((message, sender) => {
  if (sender.id !== chrome.runtime.id || message?.action !== 'visible') return;
  observe(sender).catch(() =>
    chrome.action.setBadgeText({ tabId: sender.tab?.id, text: '!' }),
  );
});
