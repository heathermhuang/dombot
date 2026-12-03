import { createHash } from 'node:crypto';

export const landingScript = String.raw`
(() => {
  const stage = document.querySelector('[data-demo-stage]');
  if (!stage) return;

  const scenes = [...stage.querySelectorAll('[data-demo-scene]')];
  const choices = stage.querySelector('[data-demo-choices]');
  const buttons = [...(choices?.querySelectorAll('button') ?? [])];
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  let stopPlayback;

  function select(button) {
    stopPlayback?.();
    const id = button.getAttribute('aria-controls');
    for (const choice of buttons) choice.setAttribute('aria-pressed', String(choice === button));
    for (const scene of scenes) scene.hidden = scene.id !== id;
  }

  for (const button of buttons) {
    button.addEventListener('click', () => select(button));
  }
  if (choices) choices.hidden = false;

  for (const scene of scenes) {
    const button = scene.querySelector('[data-demo-play]');
    const question = scene.querySelector('[data-demo-typed]');
    const progress = scene.querySelector('[data-demo-progress]');
    const rows = [...scene.querySelectorAll('[data-demo-match]')];
    const prompt = question.textContent;
    const playLabel = button.textContent;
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
      stopPlayback = undefined;
      scene.classList.remove('is-playing');
      button.textContent = playLabel;
      question.textContent = prompt;
      progress.textContent = '';
      for (const row of rows) row.classList.add('matched');
    }

    button.addEventListener('click', () => {
      if (timers.size) {
        showResult();
        return;
      }
      if (motion.matches) return;
      stopPlayback = showResult;
      scene.classList.add('is-playing');
      button.textContent = 'Stop demo';
      question.textContent = '';
      progress.textContent = '';
      for (const row of rows) row.classList.remove('matched');

      const words = prompt.split(' ');
      words.forEach((_, index) => after(200 + (860 * index / words.length), () => {
        question.textContent = words.slice(0, index + 1).join(' ');
      }));
      after(1100, () => { progress.textContent = 'Checking…'; });
      rows.forEach((row, index) => after(1710 + index * 190, () => row.classList.add('matched')));
      after(2300, showResult);
    });
    button.hidden = motion.matches;
  }

  motion.addEventListener('change', () => {
    stopPlayback?.();
    for (const button of stage.querySelectorAll('[data-demo-play]')) button.hidden = motion.matches;
  });
})();`;

export const landingScriptPath = `/product/landing-demo-${createHash('sha256').update(landingScript).digest('hex').slice(0, 12)}.js`;
