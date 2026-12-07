const views = document.querySelectorAll<HTMLButtonElement>('[data-view]');
const tour = document.querySelector<HTMLDialogElement>('#product-tour')!;
const openTour = document.querySelector<HTMLButtonElement>('[data-open-tour]')!;
const sceneButtons =
  tour.querySelectorAll<HTMLButtonElement>('[data-tour-scene]');
const scenes = tour.querySelectorAll<HTMLElement>('[data-tour-panel]');
const replay = tour.querySelector<HTMLButtonElement>('[data-replay]')!;
const motion = matchMedia('(prefers-reduced-motion: reduce)');
let scene = 'renewals';
let activeView = 'owner';
for (const button of views) {
  button.addEventListener('click', () => {
    activeView = button.dataset.view!;
    for (const tab of views)
      tab.setAttribute('aria-pressed', String(tab === button));
    for (const panel of document.querySelectorAll<HTMLElement>(
      '[data-view-content]',
    )) {
      panel.hidden = panel.dataset.viewContent !== activeView;
    }
  });
}
function followExampleLink() {
  const view =
    location.hash === '#inquiries'
      ? 'buyer'
      : location.hash === '#renewals'
        ? 'owner'
        : null;
  if (!view) return;
  document.querySelector<HTMLButtonElement>(`[data-view="${view}"]`)?.click();
  document.getElementById(location.hash.slice(1))?.scrollIntoView();
}
window.addEventListener('hashchange', followExampleLink);
followExampleLink();
document.querySelector<HTMLElement>('.view-controls')!.hidden = false;
function selectScene(id: string, animate = false) {
  scene = id;
  for (const button of sceneButtons)
    button.setAttribute(
      'aria-pressed',
      String(button.dataset.tourScene === id),
    );
  for (const panel of scenes) {
    panel.hidden = panel.dataset.tourPanel !== id;
    panel.classList.remove('playing');
    if (!panel.hidden && animate && !motion.matches) {
      // Restart only on an explicit selection or replay, including a second replay.
      void panel.offsetWidth;
      panel.classList.add('playing');
    }
  }
}
if (typeof tour.showModal === 'function') {
  openTour.hidden = false;
  openTour.addEventListener('click', () => {
    tour.showModal();
    selectScene(activeView === 'buyer' ? 'draft' : 'renewals', true);
  });
}
for (const button of sceneButtons) {
  button.addEventListener('click', () =>
    selectScene(button.dataset.tourScene!, true),
  );
}
replay.addEventListener('click', () => selectScene(scene, true));
function syncMotion() {
  replay.hidden = motion.matches;
  selectScene(scene);
}
motion.addEventListener('change', syncMotion);
syncMotion();
tour
  .querySelector<HTMLButtonElement>('[data-close]')!
  .addEventListener('click', () => tour.close());
tour.addEventListener('close', () => {
  selectScene('renewals');
  openTour.focus();
});
tour.addEventListener('click', (event) => {
  if (event.target !== tour) return;
  const r = tour.getBoundingClientRect();
  if (
    event.clientX < r.left ||
    event.clientX > r.right ||
    event.clientY < r.top ||
    event.clientY > r.bottom
  )
    tour.close();
});
export {};
