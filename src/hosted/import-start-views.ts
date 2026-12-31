import { registrars } from '@aoxborrow/registrar-client';
import { escapeHtml as e } from '../shared/html-escape';
import { workspacePage } from './views';

export const importStartScriptPath = '/auth/import-start.js';
/** The entire editor/review runs before a tenant exists. */
export function importStart(
  id: string,
  forAssistant = false,
  recovering = false,
  guided = false,
) {
  const base = '/w/' + id;
  return workspacePage(
    'Import your domains',
    `<style>
  .import-start{max-width:960px;margin:36px auto;padding:0 20px;min-width:0}.import-start form{max-width:none}.import-start textarea{width:100%;min-height:180px;max-height:360px;resize:vertical;box-sizing:border-box}.import-start select{font:inherit;max-width:100%;padding:10px}.import-start .options{display:flex;gap:20px;flex-wrap:wrap}.import-start .options label{flex:1;min-width:180px}.import-start .scroll{overflow:auto;max-height:400px;max-width:100%}.import-start table{border-collapse:collapse;width:100%}.import-start th,.import-start td{padding:12px;text-align:left;border-bottom:1px solid var(--line);overflow-wrap:anywhere}.import-start button{min-height:44px}.import-start [hidden]{display:none}.import-start input[type=file]{max-width:100%}.import-start .check{display:flex;align-items:flex-start;gap:10px}.import-start .check input{width:auto}.import-start [data-import-mapping]{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr));gap:12px 20px}.import-start [data-import-mapping] label{display:flex;flex-direction:column;gap:6px;margin:0}
  </style><section class="import-start"><span class="eyebrow">Your private portfolio</span><h1>${recovering ? 'Resume your import' : 'Import your domains.'}</h1>${recovering ? `<p role="status">Your portfolio is ready. No domains were saved. Select your original file again or paste the names below. Nothing is added until you review and save.</p><p><a href="/account/setup/add-domain">Add one domain instead</a> · <a href="${base}/?open=portfolio">Open my portfolio</a></p>` : '<p>Choose a CSV or paste your list, check the columns, then review what you will save. Imported domains stay private.'}${forAssistant ? ' After saving, continue to your assistant settings.' : ''}${recovering ? '' : '</p>'}
  <form data-first-import${guided ? ' data-continue-setup="true"' : ''}${forAssistant ? ' data-continue-mcp="true"' : ''} data-registrars="${e(JSON.stringify(Object.entries(registrars).map(([id, provider]) => ({ id, displayName: provider.displayName }))))}" data-base="${base}" action="${base}/api/importDomains" method="post">
  <label>Choose a CSV or text file<input type="file" accept=".csv,.txt,text/csv,text/plain" data-import-file></label>
  <label>Or paste your CSV or domain list<textarea data-import-text spellcheck="false" placeholder="Domain&#10;your-domain.com"></textarea></label>
  <label class="check"><input type="checkbox" data-keep-draft><span>Keep this list and confirmed progress in this tab for recovery. Reopen <a href="/account/setup/import">Import</a> within 30 minutes to review it again. Use only on a private device.</span></label>
  <details class="import-options"><summary>Currency and date format</summary><div class="options"><label>Default currency<select data-import-currency></select></label><label>Dates such as 03/04/2026<select data-import-date><option value="mdy">Month / day / year</option><option value="dmy">Day / month / year</option></select></label></div></details>
  <section data-import-columns hidden><h2>Match your columns</h2><p>Choose what each column contains. Columns set to “Don’t import” are excluded.</p><div data-import-mapping></div></section>
  <button type="button" data-import-review disabled>Review import</button>
  <p role="status" aria-live="polite"></p><ul data-import-issues></ul>
  <section data-import-preview hidden><h2>Review your import</h2><p data-import-summary></p><div class="scroll"><table><thead><tr><th>Domain</th><th>Details to import</th></tr></thead><tbody data-import-rows></tbody></table></div></section>
  <button type="submit" data-import-submit disabled>Save domains</button>
  <noscript><p>Enable JavaScript to preview and submit your import.</p></noscript>
  </form></section>`,
    id,
    'setup',
  ).replace(
    '</head>',
    `<script type="module" src="${importStartScriptPath}"></script></head>`,
  );
}

/** The same owner import API saves a single name without a CSV. */
export function addOneDomainStart(
  id: string,
  domain = '',
  forAssistant = false,
) {
  const base = '/w/' + id;
  return workspacePage(
    'Add one domain',
    `<form data-add-one-domain data-base="${base}"${forAssistant ? ' data-continue-mcp="true"' : ''} action="${base}/api/importDomains" method="post">
    <h1>${forAssistant ? 'Set up your private portfolio' : 'Add one domain.'}</h1>
    <p>${forAssistant ? 'Add a domain you own to start your portfolio. Next, choose your assistant in AI settings.' : 'Add a domain you own. It stays private until you choose to publish it.'}</p>
    <label>Domain name<input name="domain" type="text" value="${e(domain)}" maxlength="253" autocapitalize="none" spellcheck="false" required></label>
    <button type="submit" disabled>Save domain</button><p role="status" aria-live="polite"></p>
    <noscript><p>Enable JavaScript to save your domain.</p></noscript>
    <p>${forAssistant ? '<a href="/account/mcp?import=1">Import a list instead</a>' : '<a href="/account/setup/import">Import a CSV instead</a>'}</p></form>`,
    id,
    'setup',
  ).replace(
    '</head>',
    `<script type="module" src="${importStartScriptPath}"></script></head>`,
  );
}
