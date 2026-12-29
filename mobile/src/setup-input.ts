import punycode from 'punycode/punycode.js';
import Papa from 'papaparse';

export type SetupPage = 'add-domain' | 'import' | 'registrar';
export type Provider = {
  id: string;
  name: string;
  summary: string;
  notice?: string;
  links?: { label: string; url: string }[];
  fields: Array<{
    name: string;
    label: string;
    required: boolean;
    secret: boolean;
    hint?: string;
    initial?: string;
  }>;
};
export type DomainInput = {
  domain: string;
  createdDate?: string;
  expirationDate?: string;
  registrarLabel?: string;
  amount?: string;
  currency?: string;
  autoRenew?: boolean;
};
export type Counts = {
  new: number;
  update: number;
  unchanged: number;
  history: number;
};
export function checkRows(rows: DomainInput[]) {
  if (!rows.length || rows.length > 100)
    throw Error('Enter 1 to 100 domains at a time.');
  const names = new Set<string>();
  return rows.map((row, i) => {
    const domain = row.domain.trim().toLowerCase();
    if (
      domain.length > 253 ||
      !domain.includes('.') ||
      /[\s/@?#:]/.test(domain) ||
      domain.split('.').some((l) => !l || l.startsWith('-') || l.endsWith('-'))
    )
      throw Error(
        'Check the domain on row ' +
          (i + 1) +
          '. Enter just the name, like example.com.',
      );
    if (names.has(domain))
      throw Error(domain + ' appears twice. Remove the duplicate.');
    names.add(domain);
    const expirationDate = row.expirationDate?.trim() || undefined;
    if (
      expirationDate &&
      (!/^\d{4}-\d{2}-\d{2}$/.test(expirationDate) ||
        !Number.isFinite(Date.parse(expirationDate)) ||
        new Date(expirationDate).toISOString().slice(0, 10) !== expirationDate)
    )
      throw Error('Check the expiry date for ' + domain + '. Use YYYY-MM-DD.');
    const amount = row.amount?.trim() || undefined;
    const currency = row.currency?.trim().toUpperCase() || undefined;
    if (
      (amount || currency) &&
      (!amount ||
        !/^\d{1,15}(\.\d{1,3})?$/.test(amount) ||
        !currency ||
        !/^[A-Z]{3}$/.test(currency))
    )
      throw Error(
        'Enter a renewal amount and currency for ' +
          domain +
          ', for example 15.99 and USD.',
      );
    return {
      domain,
      expirationDate,
      registrarLabel: row.registrarLabel?.trim() || undefined,
      amount,
      currency,
      autoRenew: row.autoRenew,
    };
  });
}
// Same identifying columns as the desktop Dynadot export. Keep only the
// phone's supported tracking fields. Folders may contain external domains.
function dynadotRows(header: string[], lines: string[][]) {
  const required = [
    'domain',
    'renewalstatus',
    'punycode',
    'expirationdate',
    'expirationdatetimestamp',
  ];
  if (!required.every((key) => header.includes(key))) return;
  if (
    required.some((key) => header.indexOf(key) !== header.lastIndexOf(key)) ||
    header.includes('domainname')
  )
    throw Error('Check the duplicate columns in this Dynadot export.');
  return checkRows(
    lines.map((line, i) => {
      if (line.length !== header.length)
        throw Error('Check the columns on row ' + (i + 2) + '.');
      const field = (name: string) => line[header.indexOf(name)].trim();
      const status = field('renewalstatus')
        .toLowerCase()
        .replace(/[ _-]+/g, '');
      const autoRenew = [
        'autorenew',
        'autorenewal',
        'yes',
        'on',
        'true',
        '1',
      ].includes(status)
        ? true
        : [
              'donotrenew',
              'manualrenew',
              'manual',
              'no',
              'off',
              'false',
              '0',
            ].includes(status)
          ? false
          : undefined;
      if (status && autoRenew === undefined)
        throw Error('Check the renewal status on row ' + (i + 2) + '.');
      // Use the date printed by Dynadot. Converting its timestamp to UTC
      // may move an expiry to the next calendar day.
      const raw = field('expirationdate');
      const date = raw.match(
        /^(\d{4})[/-](\d{1,2})[/-](\d{1,2})(?:\s+\d{1,2}:\d{2}(?::\d{2})?(?:\s+[A-Z]{2,5})?)?$/i,
      );
      if (!date && (raw || field('expirationdatetimestamp')))
        throw Error('Check the expiration date on row ' + (i + 2) + '.');
      const expirationDate = date
        ? date[1] +
          '-' +
          date[2].padStart(2, '0') +
          '-' +
          date[3].padStart(2, '0')
        : undefined;
      const domain = field('domain');
      const ascii = field('punycode');
      if (
        !domain ||
        (ascii &&
          punycode.toASCII(domain.toLowerCase()) !== ascii.toLowerCase())
      )
        throw Error('Check the domain and Punycode on row ' + (i + 2) + '.');
      return {
        domain: ascii || domain,
        expirationDate,
        autoRenew,
      };
    }),
  );
}

export function parseList(text: string, requireDynadot = false) {
  if (text.length > 65536)
    throw Error('Choose a smaller CSV with up to 100 domains.');
  const data = Papa.parse<string[]>(text.trim(), {
    skipEmptyLines: 'greedy',
    delimiter: text
      .trim()
      .split(/[\r\n]/, 1)[0]
      .includes('\t')
      ? '\t'
      : ',',
  });
  if (data.errors.length)
    throw Error('Check the CSV formatting and quotation marks.');
  const lines = data.data;
  const fields: Record<string, keyof DomainInput> = {
    domain: 'domain',
    domainname: 'domain',
    expiry: 'expirationDate',
    expires: 'expirationDate',
    expirationdate: 'expirationDate',
    expirydate: 'expirationDate',
    registrar: 'registrarLabel',
    renewalprice: 'amount',
    renewalcost: 'amount',
    currency: 'currency',
    autorenew: 'autoRenew',
  };
  const header =
    lines[0]?.map((v) => v.trim().toLowerCase().replace(/[ _-]/g, '')) ?? [];
  const labeled = header.some((h) => h === 'domain' || h === 'domainname');
  if (labeled) lines.shift();
  const dynadot = dynadotRows(header, lines);
  if (dynadot) return dynadot;
  if (requireDynadot)
    throw Error(
      'Choose a Dynadot export with Domain, Renewal Status, Punycode, Expiration Date and Expiration Date Timestamp. For other files use Import a list.',
    );
  const keys = labeled
    ? header.map((h) => (Object.hasOwn(fields, h) ? fields[h] : null))
    : (['domain'] as const);
  if (keys.some((k) => !k) || new Set(keys).size !== keys.length)
    throw Error(
      'Remove duplicate or unsupported CSV columns. Use Domain, Expiration date, Registrar, Auto-renew, Renewal price and Currency.',
    );
  return checkRows(
    lines.map((line, i) => {
      if (line.length !== keys.length)
        throw Error(
          'Check the columns on row ' +
            (i + 1) +
            '. For multiple columns, include a header row.',
        );
      const values = Object.fromEntries(
        keys.map((k, j) => [k, line[j].trim()]),
      );
      const auto = values.autoRenew?.toLowerCase();
      if (
        auto &&
        !['true', 'false', 'yes', 'no', 'on', 'off', '1', '0'].includes(auto)
      )
        throw Error('Use Yes or No for auto-renew on row ' + (i + 1) + '.');
      return {
        ...values,
        domain: values.domain,
        autoRenew: auto ? ['true', 'yes', 'on', '1'].includes(auto) : undefined,
      };
    }),
  );
}
