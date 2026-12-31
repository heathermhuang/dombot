// This function is serialized into an isolated world. Only the configured
// columns are read and only exact opted-in names can leave the page.
export function collect(config) {
  if (
    location.origin !== config.origin ||
    location.pathname !== config.path ||
    document.visibilityState !== 'visible'
  )
    return [];
  const visible = (e) =>
    e.getClientRects().length > 0 &&
    getComputedStyle(e).visibility === 'visible';
  const normalize = (text) => text.replace(/\s+/g, ' ').trim().toLowerCase();
  const prices = new Map(),
    duplicates = new Set();
  for (const table of document.querySelectorAll('table')) {
    if (!visible(table)) continue;
    const headers = [...table.querySelectorAll('thead tr:last-child th')].map(
      (th) => normalize(th.innerText).replace(/\s*\(\d[\d,]*\)$/, ''),
    );
    const col = normalize(config.domain),
      fee = normalize(config.price);
    const d = headers.indexOf(col),
      r = headers.indexOf(fee);
    if (
      d === -1 ||
      r === -1 ||
      d === r ||
      headers.lastIndexOf(col) !== d ||
      headers.lastIndexOf(fee) !== r
    )
      continue;
    for (const row of table.querySelectorAll('tbody tr')) {
      const cells = row.cells;
      if (!cells[d] || !cells[r] || !visible(cells[d]) || !visible(cells[r]))
        continue;
      const name = normalize(cells[d].innerText);
      if (!config.names.includes(name)) continue;
      if (prices.has(name)) duplicates.add(name);
      const text = normalize(cells[r].innerText);
      const match =
        /^(?:([a-z]{3})\s*)?([$€£])?((?:\d{1,3}(?:,\d{3})+|\d+)(?:\.\d{1,3})?)(?:\s*([a-z]{3}))?(?:\s*(?:-\s*renew|\/\s*(?:1\s*)?year))?$/i.exec(
          text,
        );
      if (!match) continue;
      const [, prefix, symbol, amount, suffix] = match;
      if (
        (prefix && suffix) ||
        [prefix, suffix].some(
          (code) => code && code.toUpperCase() !== config.currency,
        )
      )
        continue;
      if (
        symbol &&
        { $: 'USD', '€': 'EUR', '£': 'GBP' }[symbol] !== config.currency
      )
        continue;
      if (!prefix && !suffix && !symbol) continue;
      if (/(^|\.)dynadot\.com$/.test(location.hostname) && name.endsWith('.ai'))
        continue;
      const value = Number(amount.replaceAll(',', ''));
      if (value > 0 && value <= 1e10) prices.set(name, value);
    }
  }
  return [...prices]
    .filter(([name]) => !duplicates.has(name))
    .map(([name, amount]) => ({ name, amount }));
}
