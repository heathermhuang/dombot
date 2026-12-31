import { confirmedImport } from './import-receipt';
import { importProgress } from './import-progress';
import {
  readTable,
  guessSetup,
  buildRows,
  MAX_IMPORT_ROWS,
  type ImportTable,
  type ImportSetup,
} from '../src/shared/domain-import';
import { FIELD_INFO, type ImportField } from '../src/shared/import-columns';
import { RATE_CURRENCIES } from '../src/shared/currencies';
import type { ImportRow } from '../src/shared/ipc';
import { typedSpelling } from '../src/shared/domain-spelling';
import { submitFirstImport, importBatchSize } from './submit-first-import';
import { assertDomainName } from '../src/shared/domain-name';

const form = document.querySelector<HTMLFormElement>('[data-first-import]');
if (form) start(form);
const single = document.querySelector<HTMLFormElement>('[data-add-one-domain]');
if (single) addOne(single);

async function saveImport(
  form: HTMLFormElement,
  rows: ImportRow[],
  importId: string,
) {
  const response = await submitFirstImport(form.action, rows, importId, () => {
    form.querySelector<HTMLElement>('[role=status]')!.textContent =
      'Your portfolio is still being prepared. We’ll retry automatically.';
  });
  if (response.status === 428 || response.status === 401) {
    const link = document.createElement('a');
    link.href = '/account/reauth?next=%2Faccount';
    link.textContent = 'Confirm your identity in a new tab';
    link.target = '_blank';
    link.rel = 'noopener';
    form.querySelector('[data-reauth]')?.remove();
    link.dataset.reauth = 'true';
    form.append(link);
    throw Error('Confirm your identity, then return here and retry.');
  }
  const result = await response.json().catch(() => null);
  if (!result || (!result.error && !Object.hasOwn(result, 'result')))
    throw Error('Save unconfirmed. Check your portfolio before retrying.');
  if (response.status === 503 && response.headers.has('X-Setup-Reference'))
    throw Error(
      'Setup is still pending. Retry in a moment. Support reference ' +
        response.headers.get('X-Setup-Reference') +
        '.',
    );
  if (!response.ok || result.error)
    throw Error(result.error || 'Import could not complete. Please retry.');
  confirmedImport(result.result, rows, importId);
}

function addOne(form: HTMLFormElement) {
  const input = form.querySelector<HTMLInputElement>('input[name=domain]')!;
  const button = form.querySelector<HTMLButtonElement>('button[type=submit]')!;
  const status = form.querySelector<HTMLElement>('[role=status]')!;
  let lastDomain = '',
    importId = '';
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (button.disabled) return;
    let domain: string;
    try {
      domain = assertDomainName(input.value.trim());
    } catch {
      status.textContent =
        'Enter a valid domain name, such as your-domain.com.';
      return;
    }
    if (domain !== lastDomain) {
      lastDomain = domain;
      importId = crypto.randomUUID();
    }
    button.disabled = input.disabled = true;
    status.textContent = 'Saving your domain…';
    try {
      const spelling = typedSpelling(domain, input.value);
      await saveImport(
        form,
        [{ line: 1, domain, spelling: spelling ?? undefined }],
        importId,
      );
      const destination = form.dataset.continueMcp
        ? '/#/settings?tab=mcp'
        : '/#/?q=' + encodeURIComponent(domain);
      const target = form.dataset.base + destination;
      // The workspace URL serves both the empty form and the provisioned app.
      // A fragment-only navigation would leave the disabled form on screen.
      if (location.pathname === form.dataset.base + '/' && !location.search) {
        history.replaceState(null, '', target);
        location.reload();
      } else location.assign(target);
    } catch (error) {
      status.textContent =
        error instanceof Error
          ? error.message
          : 'Save unconfirmed. Check your portfolio before retrying.';
      button.disabled = input.disabled = false;
    }
  });
  // Enable submission only after we can stop native form POSTs and validate.
  button.disabled = false;
}

function start(form: HTMLFormElement) {
  const find = <T extends Element>(selector: string) =>
    form.querySelector<T>(selector)!;
  const text = find<HTMLTextAreaElement>('[data-import-text]');
  const file = find<HTMLInputElement>('[data-import-file]');
  const currency = find<HTMLSelectElement>('[data-import-currency]');
  const dateOrder = find<HTMLSelectElement>('[data-import-date]');
  const mapping = find<HTMLDivElement>('[data-import-mapping]');
  const preview = find<HTMLElement>('[data-import-preview]');
  const status = find<HTMLElement>('[role=status]');
  const submit = find<HTMLButtonElement>('[data-import-submit]');
  const review = find<HTMLButtonElement>('[data-import-review]');
  const issues = find<HTMLUListElement>('[data-import-issues]');
  let table: ImportTable | null = null,
    setup: ImportSetup | null = null;
  let rows: ImportRow[] = [],
    importId = '',
    busy = false,
    revision = 0;
  for (const code of RATE_CURRENCIES) currency.add(new Option(code, code));
  currency.value = 'USD';
  const context = () => ({
    preferredCurrency: currency.value,
    numberFormat: 'us' as const,
    registrars: JSON.parse(form.dataset.registrars ?? '[]'),
    today: new Date().toISOString().slice(0, 10),
  });
  let checkpoint:
    ReturnType<typeof importProgress<ImportRow, void>> | undefined;
  const invalidate = () => {
    checkpoint = undefined;
    review.disabled = false;
    submit.textContent = 'Save domains';
    revision++;
    rows = [];
    importId = '';
    submit.disabled = true;
    preview.hidden = true;
    issues.replaceChildren();
    status.textContent = '';
  };
  function load() {
    invalidate();
    review.disabled = false;
    table = readTable(text.value);
    setup = guessSetup(table, context());
    dateOrder.value = setup.dateOrder;
    mapping.replaceChildren();
    find<HTMLElement>('[data-import-columns]').hidden = !table.rows.length;
    table.headers.forEach((header, index) => {
      const label = document.createElement('label');
      label.textContent = header || `Column ${index + 1}`;
      const select = document.createElement('select');
      select.setAttribute('aria-label', `Import column ${header || index + 1}`);
      select.add(new Option('Don’t import', ''));
      for (const [key, field] of Object.entries(FIELD_INFO))
        select.add(new Option(field.label, key));
      select.value = setup!.columns[index] ?? '';
      select.addEventListener('change', () => {
        invalidate();
        const field = (select.value || null) as ImportField | null;
        setup!.columns = setup!.columns.map((old, i) =>
          i === index ? field : field && old === field ? null : old,
        );
        mapping
          .querySelectorAll('select')
          .forEach((item, i) => (item.value = setup!.columns[i] ?? ''));
      });
      label.append(select);
      mapping.append(label);
    });
  }
  // Recovery is opt-in and scoped to this tab and immutable workspace. Never submit restored text.
  const keep = find<HTMLInputElement>('[data-keep-draft]');
  const key = 'portfolio-import:' + form.dataset.base;
  type Resume = { fingerprint: string; importId: string; confirmed: number };
  let resume: Resume | undefined;
  let fingerprint = '';
  const checkSaved = document.createElement('a');
  checkSaved.href = '/account/health';
  checkSaved.target = '_blank';
  checkSaved.rel = 'noopener';
  checkSaved.textContent = 'Check saved domains in a new tab';
  checkSaved.hidden = true;
  status.after(checkSaved);
  function clearDraft() {
    try {
      sessionStorage.removeItem(key);
    } catch {
      /* storage unavailable */
    }
  }
  function remember() {
    clearDraft();
    if (!keep.checked || !text.value) return;
    try {
      sessionStorage.setItem(
        key,
        JSON.stringify({
          value: text.value,
          until: Date.now() + 1800000,
          currency: currency.value,
          dateOrder: dateOrder.value,
          columns: setup?.columns,
          resume,
        }),
      );
    } catch {
      keep.checked = false;
      status.textContent =
        'This tab cannot store the draft. Keep the original file and leave this page open.';
    }
  }
  keep.addEventListener('change', remember);
  try {
    const draft = JSON.parse(sessionStorage.getItem(key) ?? 'null');
    if (text.value || file.files?.length) {
      // Keep current input private even if a prior draft opted in.
      keep.checked = false;
    } else if (
      draft &&
      typeof draft.value === 'string' &&
      draft.until > Date.now()
    ) {
      text.value = draft.value;
      keep.checked = true;
      if (RATE_CURRENCIES.some((c) => c === draft.currency))
        currency.value = draft.currency;
      load();
      if (draft.dateOrder === 'mdy' || draft.dateOrder === 'dmy')
        dateOrder.value = draft.dateOrder;
      const loaded = setup as ImportSetup | null;
      if (
        loaded &&
        Array.isArray(draft.columns) &&
        draft.columns.length === loaded.columns.length &&
        draft.columns.every(
          (c: unknown) =>
            c === null ||
            (typeof c === 'string' && Object.hasOwn(FIELD_INFO, c)),
        )
      ) {
        loaded.columns = draft.columns;
        mapping
          .querySelectorAll('select')
          .forEach((select, i) => (select.value = loaded.columns[i] ?? ''));
      }
      resume = draft.resume;
      checkSaved.hidden = false;
      status.textContent =
        'Restored your list. Check saved domains, columns and currency before reviewing again.';
    } else clearDraft();
  } catch {
    clearDraft();
  }
  text.addEventListener('input', () => {
    resume = undefined;
    file.value = '';
    load();
    remember();
  });
  async function loadFile() {
    const selected = file.files?.[0];
    if (!selected) return;
    invalidate();
    review.disabled = true;
    const current = revision;
    const restore = () => {
      if (current !== revision) return;
      review.disabled = false;
      file.value = '';
      status.textContent = text.value
        ? 'The new file was not loaded. The previous list is still shown.'
        : 'Choose a readable CSV or paste a list.';
    };
    if (selected.size > 8 * 1024 * 1024) {
      restore();
      status.textContent += ' Choose a file smaller than 8 MB.';
      return;
    }
    try {
      const value = await selected.text();
      if (current !== revision) return;
      resume = undefined;
      text.value = value;
      load();
      remember();
    } catch {
      restore();
    }
  }
  file.addEventListener('change', loadFile);
  // File selection and paste can finish before this deferred module loads.
  // A current selection wins over a restored tab draft, but never auto-saves.
  if (file.files?.length) void loadFile();
  else if (text.value && !setup) load();
  for (const option of [currency, dateOrder, mapping])
    option.addEventListener('change', () => {
      if (option !== mapping) invalidate();
      remember();
    });
  if (!file.files?.length) review.disabled = false;
  review.addEventListener('click', async () => {
    invalidate();
    if (!table || !setup || !table.rows.length) {
      status.textContent = 'Choose a file or paste at least one domain.';
      return;
    }
    if (!setup.columns.includes('domain') && !setup.columns.includes('idn')) {
      status.textContent = 'Match a column to Domain before reviewing.';
      return;
    }
    if (table.rows.length > MAX_IMPORT_ROWS) {
      status.textContent = `Import up to ${MAX_IMPORT_ROWS.toLocaleString('en-US')} rows at a time.`;
      return;
    }
    setup.defaults.currency = currency.value;
    setup.dateOrder = dateOrder.value as 'mdy' | 'dmy';
    try {
      const built = buildRows(table, setup, context());
      for (const issue of built.issues.slice(0, 100)) {
        const li = document.createElement('li');
        li.textContent = `Line ${issue.line}: ${issue.message}`;
        issues.append(li);
      }
      if (built.issues.some((i) => i.level === 'error')) {
        status.textContent =
          'Correct the invalid rows before saving. Nothing has been submitted.';
        return;
      }
      if (!built.rows.length) {
        status.textContent =
          'No valid domains were found. Check your list and column matching.';
        return;
      }
      const current = revision;
      const digest = await crypto.subtle.digest(
        'SHA-256',
        new TextEncoder().encode(JSON.stringify(built.rows)),
      );
      if (current !== revision) return;
      fingerprint = Array.from(new Uint8Array(digest), (x) =>
        x.toString(16).padStart(2, '0'),
      ).join('');
      const chunkSize = importBatchSize(built.rows);
      const saved =
        resume?.fingerprint === fingerprint &&
        typeof resume.importId === 'string' &&
        /^[a-f0-9-]{36}$/.test(resume.importId) &&
        Number.isSafeInteger(resume.confirmed) &&
        resume.confirmed >= 0 &&
        resume.confirmed < built.rows.length &&
        resume.confirmed % chunkSize === 0
          ? resume
          : null;
      rows = built.rows;
      importId = saved?.importId ?? crypto.randomUUID();
      checkpoint = importProgress(
        rows,
        importId,
        chunkSize,
        saved?.confirmed ?? 0,
      );
      const body = find<HTMLTableSectionElement>('[data-import-rows]');
      body.replaceChildren();
      for (const row of rows.slice(
        checkpoint.confirmed,
        checkpoint.confirmed + 100,
      )) {
        const tr = document.createElement('tr'),
          domain = document.createElement('td'),
          details = document.createElement('td');
        domain.textContent = row.spelling ?? row.domain;
        const values = [
          row.registration?.registrar &&
            `Registrar: ${row.registration.registrar}`,
          row.registration?.registrarLabel &&
            `Registrar: ${row.registration.registrarLabel}`,
          row.registration?.createdDate &&
            `Registered: ${row.registration.createdDate}`,
          row.registration?.expirationDate &&
            `Expires: ${row.registration.expirationDate}`,
          row.registration?.autoRenew !== undefined &&
            `Auto-renew: ${row.registration.autoRenew ? 'Yes' : 'No'}`,
          row.renewal &&
            `Renewal: ${row.renewal.amount} ${row.renewal.currency}`,
          row.listPrice?.amount &&
            `BIN: ${row.listPrice.amount} ${row.listPrice.currency}`,
          row.listPrice?.minOffer &&
            `Minimum offer: ${row.listPrice.minOffer} ${row.listPrice.currency}`,
          row.listPrice?.floor &&
            `Floor: ${row.listPrice.floor} ${row.listPrice.currency}`,
          row.purchase &&
            `Purchase: ${[row.purchase.type, row.purchase.date, row.purchase.amount, row.purchase.currency, row.purchase.years && `${row.purchase.years} years`].filter(Boolean).join(' ')}`,
          row.sale &&
            `Sale: ${[row.sale.date, row.sale.amount, row.sale.currency].filter(Boolean).join(' ')}`,
          row.status && `Status: ${row.status}`,
          row.folder && `Folder: ${row.folder}`,
          row.notes && `Notes: ${row.notes}`,
        ].filter(Boolean);
        details.textContent = values.join(' · ') || 'Domain name only';
        tr.append(domain, details);
        body.append(tr);
      }
      find<HTMLElement>('[data-import-summary]').textContent =
        `${rows.length.toLocaleString('en-US')} domain${rows.length === 1 ? '' : 's'} ready to save. ${built.merged} duplicate rows merged; ${built.skipped} blank or non-domain rows skipped.${rows.length > 100 ? ' Showing the first 100 domains.' : ''}`;
      if (saved) {
        find<HTMLElement>('[data-import-summary]').textContent =
          `${saved.confirmed} rows already confirmed. ${rows.length - saved.confirmed} unconfirmed. Showing up to 100 of those rows.`;
        submit.textContent = 'Resume import';
        checkSaved.hidden = false;
      }
      preview.hidden = false;
      submit.disabled = false;
      status.textContent = saved
        ? 'Check saved domains before resuming. An interrupted request may have finished.'
        : 'Review complete. Save domains to finish your import.';
    } catch (error) {
      status.textContent =
        error instanceof Error
          ? error.message +
            ' Your list is still here; retrying keeps any saved rows.'
          : 'Check the import fields and try again.';
    }
  });
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (busy || !rows.length || !importId || submit.disabled) return;
    busy = true;
    submit.disabled = true;
    review.disabled = true;
    const inputs = Array.from(
      form.querySelectorAll<
        HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement
      >('input,textarea,select'),
    );
    resume = { fingerprint, importId, confirmed: checkpoint!.confirmed };
    remember();
    const guard = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = true;
    };
    window.addEventListener('beforeunload', guard);
    inputs.forEach((input) => (input.disabled = true));
    status.textContent = 'Saving your domains…';
    try {
      await checkpoint!.resume(async (chunk, id, offset) => {
        status.textContent = `Saving domains ${offset + 1}–${offset + chunk.length} of ${rows.length}…`;
        await saveImport(form, chunk, id);
        resume = {
          fingerprint,
          importId: id,
          confirmed: offset + chunk.length,
        };
        if (resume.confirmed < rows.length) remember();
      });
      clearDraft();
      const receipt = document.createElement('section');
      const heading = document.createElement('h1');
      heading.textContent = 'Import complete';
      heading.tabIndex = -1;
      const summary = document.createElement('p');
      summary.textContent = `${rows.length.toLocaleString()} domain ${rows.length === 1 ? 'row' : 'rows'} processed.`;
      const portfolio = document.createElement('a');
      portfolio.className = 'button';
      portfolio.href =
        form.dataset.base +
        (form.dataset.continueMcp ? '/#/settings?tab=mcp' : '/');
      portfolio.textContent = form.dataset.continueMcp
        ? 'Continue to AI settings'
        : 'Open my portfolio';
      if (form.dataset.continueSetup) {
        portfolio.href = '/account/setup';
        portfolio.textContent = 'Continue portfolio setup';
      }
      const details = document.createElement('p');
      const today = context().today;
      const cutoff = new Date(Date.now() + 30 * 86400000)
        .toISOString()
        .slice(0, 10);
      const expiries = rows.flatMap((row) =>
        row.registration?.expirationDate
          ? [row.registration.expirationDate]
          : [],
      );
      details.textContent = `From your file, ${expiries.filter((d) => d < today).length} past expiry, ${expiries.filter((d) => d >= today && d <= cutoff).length} due within 30 days and ${rows.length - expiries.length} without an expiry date. Connect a registrar to check current dates and renewal costs.`;
      const health = document.createElement('a');
      health.href = '/account/health';
      health.textContent = 'Review expiry dates and renewal prices';
      const next = document.createElement('p');
      next.append(health);
      receipt.append(heading, summary, details, portfolio, next);
      const container = form.closest('.import-start') ?? form;
      container.replaceChildren(receipt);
      heading.focus();
    } catch (error) {
      status.textContent =
        (error instanceof Error ? error.message : 'Import interrupted.') +
        ` ${checkpoint?.confirmed ?? 0} rows confirmed. Your list is still here. Check your portfolio before retrying unconfirmed rows.`;
      checkSaved.hidden = false;
      submit.textContent = 'Resume import';
      busy = false;
      submit.disabled = false;
      review.disabled = false;
      inputs.forEach((input) => (input.disabled = false));
    } finally {
      window.removeEventListener('beforeunload', guard);
    }
  });
}
