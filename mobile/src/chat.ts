import type { Answer, Criteria, Holding } from './portfolio';
import { forecast, formatMoney, daysLeft, prompts } from './portfolio.ts';

export function describe({ total, criteria: f, rows }: Answer) {
  const count = total.toLocaleString();
  const scope = [
    f.tld && '.' + f.tld,
    f.source === 'imported'
      ? 'imported'
      : f.source === 'registrar'
        ? 'registrar-synced'
        : '',
  ]
    .filter(Boolean)
    .join(' ');
  const conditions = [
    f.nameContains && 'containing “' + f.nameContains + '”',
    f.registrar && 'at ' + f.registrar,
    f.days &&
      'expiring in the next ' + f.days + (f.days === 1 ? ' day' : ' days'),
    f.pastReportedExpiry && 'past the reported expiry date',
    f.autoRenew !== undefined &&
      'with auto-renew ' + (f.autoRenew ? 'on' : 'off'),
    f.renewalPriceAge === 'unavailable' && 'without a renewal estimate',
    f.renewalPriceAge === 'stale' && 'with outdated estimates',
  ]
    .filter(Boolean)
    .join(' ');
  const result =
    [
      'I found',
      total ? count : 'no',
      scope,
      total === 1 ? 'domain' : 'domains',
      conditions,
    ]
      .filter(Boolean)
      .join(' ') + '.';
  if (!total) return result;
  if (total > rows.length)
    return result + ' Showing ' + rows.length + ' of ' + count + '.';
  const { totals, unpriced } = forecast(
    rows.map(({ domainName, accountId, renewalPrice: p }) => ({
      name: domainName,
      accountId,
      price: p && { ...p, age: p.priceAge ?? 'current' },
    })),
  );
  if (!totals.length) return result;
  return (
    result +
    ' Estimated renewal cost' +
    (unpriced ? ' for ' + (total - unpriced) + ' of ' + count : '') +
    ' is ' +
    totals
      .map(([currency, amount]) => formatMoney(currency, amount))
      .join(' and ') +
    '.'
  );
}

// Preview never opens an account or sends a question to the service.
export function sampleAnswer(
  question: string,
  holdings: Holding[],
  previous?: Criteria,
): Answer {
  const q = question
    .toLowerCase()
    .trim()
    .replace(/[?!.]+$/, '');
  const days = q.match(/(\d{1,3}) days?/);
  const tld = q.match(/\.([a-z]{2,})/);
  const f: Criteria = /^(only|what about|and |just |how much|show only)/.test(q)
    ? { ...previous }
    : {};
  if (days) f.days = Number(days[1]);
  else if (q.includes('auto-renew off')) f.autoRenew = false;
  else if (q.includes('auto-renew on')) f.autoRenew = true;
  else if (tld) f.tld = tld[1];
  else if (question === prompts[2]) f.renewalPriceAge = 'unavailable';
  else if (question === prompts[3]) f.pastReportedExpiry = true;
  else if (q.includes('how many domains')) f.sort = 'domainName';
  else if (!(q.startsWith('how much') && previous))
    throw Error('In the sample, try “What expires in the next 30 days?”');
  const rows = holdings
    .filter(
      (r) =>
        (!f.days || (daysLeft(r) >= 0 && daysLeft(r) <= Number(f.days))) &&
        (!f.tld || r.name.endsWith('.' + f.tld)) &&
        (f.autoRenew === undefined || r.auto === f.autoRenew) &&
        (!f.renewalPriceAge || !r.price) &&
        (!f.pastReportedExpiry || daysLeft(r) < 0),
    )
    .map((r) => ({
      domainName: r.name,
      accountId: r.accountId,
      expirationDate: r.expires,
      autoRenew: r.auto,
      renewalPrice: r.price && { ...r.price, priceAge: r.price.age },
    }));
  return {
    criteria: f,
    filters: f,
    total: rows.length,
    rows,
    incomplete: false,
    tool: 'sample',
  };
}
