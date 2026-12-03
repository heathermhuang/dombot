import { createHash } from 'node:crypto';

export const landingScript = String.raw`
(() => {
  const stage = document.querySelector('[data-demo-stage]');
  if (!stage) return;

  const scenes = [...stage.querySelectorAll('[data-demo-scene]')];
  const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
  const controls = stage.querySelector('[data-demo-controls]');
  let stopPlayback;
  let stopTransition;

  if (controls) {
    const deck = stage.querySelector('.demo-slides');
    const previous = controls.querySelector('[data-demo-prev]');
    const next = controls.querySelector('[data-demo-next]');
    const title = controls.querySelector('[data-demo-title]');
    const position = controls.querySelector('[data-demo-position]');
    let current = 0;
    let touchStart;

    function move(direction) {
      stopTransition?.();
      stopPlayback?.();
      const outgoing = scenes[current];
      current = (current + direction + scenes.length) % scenes.length;
      const incoming = scenes[current];

      if (outgoing.contains(document.activeElement)) {
        (direction > 0 ? next : previous).focus({ preventScroll: true });
      }
      outgoing.hidden = outgoing.inert = true;
      incoming.hidden = incoming.inert = false;
      title.textContent = incoming.dataset.demoLabel;
      position.textContent = (current + 1) + ' of ' + scenes.length;

      if (motion.matches || typeof incoming.animate !== 'function') return;
      outgoing.setAttribute('data-demo-leaving', '');
      const distance = direction * 100 + '%';
      const reverse = -direction * 100 + '%';
      const rest = { transform: 'translateX(0)' };
      const options = { duration: 320, easing: 'cubic-bezier(.22,.68,.24,1)' };
      const out = outgoing.animate([rest, { transform: 'translateX(' + reverse + ')' }], options);
      const into = incoming.animate([{ transform: 'translateX(' + distance + ')' }, rest], options);
      const cleanup = () => {
        outgoing.removeAttribute('data-demo-leaving');
        out.cancel();
        into.cancel();
        stopTransition = undefined;
      };
      stopTransition = cleanup;
      into.addEventListener('finish', () => {
        if (stopTransition === cleanup) cleanup();
      });
    }

    previous.addEventListener('click', () => move(-1));
    next.addEventListener('click', () => move(1));
    controls.addEventListener('keydown', (event) => {
      if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
      if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
        event.preventDefault();
        move(event.key === 'ArrowLeft' ? -1 : 1);
      }
    });
    deck.addEventListener('touchstart', (event) => {
      touchStart = event.touches.length === 1 ? event.touches[0] : undefined;
    }, { passive: true });
    deck.addEventListener('touchend', (event) => {
      const start = touchStart;
      touchStart = undefined;
      if (!start || event.touches.length) return;
      const end = event.changedTouches[0];
      const dx = end.clientX - start.clientX;
      const dy = end.clientY - start.clientY;
      if (Math.abs(dx) >= 48 && Math.abs(dx) > 1.4 * Math.abs(dy)) move(dx < 0 ? 1 : -1);
    }, { passive: true });
    deck.addEventListener('touchcancel', () => { touchStart = undefined; });
    deck.setAttribute('data-demo-ready', '');
    controls.hidden = false;
  }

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
    stopTransition?.();
    stopPlayback?.();
    for (const button of stage.querySelectorAll('[data-demo-play]')) button.hidden = motion.matches;
  });
})();`;

export const landingScriptPath = `/product/landing-demo-${createHash('sha256').update(landingScript).digest('hex').slice(0, 12)}.js`;
