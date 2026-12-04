export const scannerScriptPath = '/scanner.js';
export const scannerScript = `
for (const form of document.querySelectorAll('[data-scan-form]')) {
  const progress = form.querySelector('[role=status]');
  form.addEventListener('submit', (event) => {
    progress.textContent = 'Checking public information…';
    const label = event.submitter?.querySelector('[data-scan-label]');
    if (label) {
      label.dataset.scanLabel = label.textContent;
      label.textContent = 'Checking…';
    }
    for (const control of form.elements) {
      if (control.type === 'submit' && !control.name) control.disabled = true;
    }
  });
  window.addEventListener('pageshow', () => {
    progress.textContent = '';
    for (const control of form.elements) {
      if (control.type !== 'submit') continue;
      control.disabled = false;
      const label = control.querySelector('[data-scan-label]');
      if (label?.dataset.scanLabel) label.textContent = label.dataset.scanLabel;
    }
  });
}
for (const button of document.querySelectorAll('[data-copy]')) {
  button.addEventListener('click', async () => {
    const field = document.getElementById(button.dataset.copy);
    const status = button.parentElement.querySelector('[data-copy-status]');
    const label = button.dataset.copyLabel || 'TXT value';
    try {
      await navigator.clipboard.writeText(field.value);
      status.textContent = label + ' copied.';
    } catch {
      const details = field.closest('details');
      if (details) details.open = true;
      field.focus();
      field.select();
      status.textContent = label + ' selected. Use your copy shortcut.';
    }
  });
}
`;
