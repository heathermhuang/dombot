const el = (id) => document.getElementById(id);
const status = (text) => {
  el('status').textContent = text;
};
const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
const url = new URL(tab.url || 'about:blank');
const key = url.origin;
const allowed =
  url.protocol === 'https:' &&
  !url.port &&
  !url.hostname.endsWith('.domains.domains') &&
  url.hostname !== 'domains.domains' &&
  /^\/[a-z0-9/_.-]*$/i.test(url.pathname);
await chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' });
const config = (await chrome.storage.local.get(key))[key];
el('site').textContent = allowed
  ? key + url.pathname
  : 'Open your registrar’s domain list on an HTTPS page.';
el('settings').hidden = !allowed;
el('stop').hidden = !config;
if (config) {
  for (const id of ['currency', 'price', 'domain', 'inbox'])
    el(id).value = config[id];
  el('names').value = config.names.join('\n');
  status(config.status || 'Waiting for a matching table.');
}
el('stop').onclick = async () => {
  if (!config) return;
  await chrome.storage.local.remove(key);
  const existing = await chrome.scripting.getRegisteredContentScripts({
    ids: [config.id],
  });
  if (existing.length)
    await chrome.scripting.unregisterContentScripts({ ids: [config.id] });
  await chrome.permissions.remove({ origins: [key + '/*'] });
  location.reload();
};
el('settings').onsubmit = async (event) => {
  event.preventDefault();
  if (!allowed || !el('confirm').checked) return;
  const values = Object.fromEntries(
    ['domain', 'price', 'currency', 'inbox'].map((id) => [
      id,
      el(id).value.trim(),
    ]),
  );
  values.inbox = values.inbox.toLowerCase();
  values.currency = values.currency.toUpperCase();
  const names = [
    ...new Set(
      el('names')
        .value.toLowerCase()
        .split(/[,\s]+/)
        .filter(Boolean),
    ),
  ];
  if (!/^reply\+r[a-f0-9]{56}@replies\.domains\.domains$/.test(values.inbox))
    return status('Use the private address from Renewals.');
  if (
    !names.length ||
    names.length > 100 ||
    names.some((n) => n.length > 253 || !/^([a-z0-9-]+\.)+[a-z0-9-]+$/.test(n))
  )
    return status('Check the list. Use exact ASCII names, one per line.');
  if (
    !/^[A-Z]{3}$/.test(values.currency) ||
    !values.price ||
    !values.domain ||
    values.price === values.domain
  )
    return status('Check the currency and column names.');
  try {
    if (!(await chrome.permissions.request({ origins: [key + '/*'] })))
      return status('Permission declined. Nothing changed.');
    const id = config?.id || 'capture-' + crypto.randomUUID();
    const options = {
      id,
      matches: [key + url.pathname],
      js: ['observe.js'],
      runAt: 'document_idle',
      persistAcrossSessions: true,
    };
    const prior = await chrome.scripting.getRegisteredContentScripts({
      ids: [id],
    });
    if (prior.length) await chrome.scripting.updateContentScripts([options]);
    else await chrome.scripting.registerContentScripts([options]);
    await chrome.storage.local.set({
      [key]: {
        ...values,
        names,
        id,
        path: url.pathname,
        revision: crypto.randomUUID(),
      },
    });
    el('stop').hidden = false;
    status('Enabled. Checking the visible table…');
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ['observe.js'],
    });
  } catch {
    status('Check the extension permissions and reload the domain list.');
  }
};
chrome.storage.onChanged.addListener((changes, area) => {
  if (area === 'local' && changes[key]?.newValue?.status)
    status(changes[key].newValue.status);
});
