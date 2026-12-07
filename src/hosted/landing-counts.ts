import { createHash } from 'node:crypto';

export function managedCountLabel(count: number | null) {
  return count === null
    ? ''
    : ` · ${count.toLocaleString('en-US')} unique domain${count === 1 ? '' : 's'} managed`;
}

export const landingCountPath = '/api/agent/published-count';

export const landingCountScript = `(() => {
  const label = document.querySelector('[data-published-count]');
  if (!label) return;

  async function showCount() {
    let total = 0;
    let cursor = '';
    do {
      const response = await fetch('${landingCountPath}' + (cursor ? '?cursor=' + encodeURIComponent(cursor) : ''), { credentials: 'omit' });
      if (!response.ok) return;
      const page = await response.json();
      if (!Number.isSafeInteger(page.count) || page.count < 0) return;
      total += page.count;
      cursor = page.nextCursor;
    } while (cursor);
    label.textContent = ' (' + total.toLocaleString('en-US') + ' published domain' + (total === 1 ? '' : 's') + ')';
  }

  function load() { showCount().catch(() => {}); }
  if (!('IntersectionObserver' in window)) { load(); return; }
  const observer = new IntersectionObserver(entries => {
    if (entries.some(entry => entry.isIntersecting)) {
      observer.disconnect();
      load();
    }
  }, { rootMargin: '300px' });
  observer.observe(label.parentElement);
})();`;

export const landingCountScriptPath = `/product/catalog-count-${createHash('sha256').update(landingCountScript).digest('hex').slice(0, 12)}.js`;
