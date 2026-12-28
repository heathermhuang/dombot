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
export function parseList(text: string) {
  if (text.length > 65536)
    throw Error('Choose a smaller CSV with up to 100 domains.');
  const data = Papa.parse<string[]>(text.trim(), {
    skipEmptyLines: 'greedy',
    delimiter: text.includes('\t') ? '\t' : ',',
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
