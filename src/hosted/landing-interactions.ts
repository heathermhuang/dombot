import { createHash } from 'node:crypto';

export const landingScript = String.raw`
(() => {
  const button = document.querySelector('[data-renewal-play]');
  const question = document.querySelector('[data-renewal-question]');
  const status = document.querySelector('[data-renewal-status]');
  const domains = document.querySelector('[data-renewal-domains]');
  if (!button || !question || !status || !domains) return;

  const rows = [...document.querySelectorAll('[data-renewal-match]')];
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const poster = { question: question.textContent, status: status.textContent, domains: domains.textContent };
  const timers = new Set();

  function after(delay, update) {
    const timer = window.setTimeout(() => {
      timers.delete(timer);
      update();
    }, delay);
    timers.add(timer);
  }

  function showResult() {
    for (const timer of timers) window.clearTimeout(timer);
    timers.clear();
    button.textContent = 'Play renewal check';
    question.textContent = poster.question;
    status.textContent = poster.status;
    domains.textContent = poster.domains;
    for (const row of rows) row.classList.add('matched');
  }

  button.addEventListener('click', () => {
    if (timers.size > 0 || reducedMotion.matches) {
      showResult();
      return;
    }
    button.textContent = 'Stop demo';
    question.textContent = 'Ask about your domains…';
    status.textContent = 'Ready to query';
    domains.textContent = '';
    for (const row of rows) row.classList.remove('matched');
    const words = poster.question.split(' ');
    words.forEach((_, index) => after(275 + (520 * index / words.length), () => {
      question.textContent = words.slice(0, index + 1).join(' ');
    }));
    after(1050, () => { status.textContent = 'Checking portfolio…'; });
    rows.forEach((row, index) => after(1700 + index * 190, () => row.classList.add('matched')));
    after(2150, showResult);
  });
  reducedMotion.addEventListener('change', () => {
    showResult();
    button.hidden = reducedMotion.matches;
  });
  button.hidden = reducedMotion.matches;
})();`;

export const landingScriptPath = `/product/landing-demo-${createHash('sha256').update(landingScript).digest('hex').slice(0, 12)}.js`;
