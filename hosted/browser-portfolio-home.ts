// Each switch controls every view of the same example, including the seller's
// editor, buyer preview and contact destination. All changes stay on this page.
const exampleActions = document.querySelectorAll<HTMLButtonElement>(
  '[data-example-action]',
);
function showOutcome(button: HTMLButtonElement, open: boolean) {
  const outcome = document.getElementById(
    button.getAttribute('aria-controls')!,
  )!;
  button.setAttribute('aria-expanded', String(open));
  outcome.hidden = !open;
}
for (const button of exampleActions) {
  button.hidden = false;
  button.addEventListener('click', () =>
    showOutcome(button, button.getAttribute('aria-expanded') !== 'true'),
  );
}
const groups = document.querySelectorAll<HTMLElement>('[data-switcher]');
for (const group of groups) {
  const name = group.dataset.switcher;
  const buttons = [
    ...group.querySelectorAll<HTMLButtonElement>('[data-choice]'),
  ];
  const panels = document.querySelectorAll<HTMLElement>(
    `[data-panel="${name}"]`,
  );
  const choose = (selected: HTMLButtonElement) => {
    for (const button of buttons)
      button.setAttribute('aria-pressed', String(button === selected));
    if (name === 'destination')
      for (const button of exampleActions) showOutcome(button, false);
    for (const panel of panels)
      panel.hidden = panel.dataset.option !== selected.dataset.choice;
  };
  for (const button of buttons)
    button.addEventListener('click', () => choose(button));
  group.addEventListener('keydown', (event) => {
    const direction =
      event.key === 'ArrowRight' ? 1 : event.key === 'ArrowLeft' ? -1 : 0;
    const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
    if (!direction || index < 0) return;
    event.preventDefault();
    const target =
      buttons[(index + direction + buttons.length) % buttons.length];
    target.focus();
    choose(target);
  });
  group.hidden = false;
}
// This is a local demonstration. The seller must accept a suggestion before
// it appears in the buyer preview, and nothing is persisted or published.
const draftButton = document.querySelector<HTMLButtonElement>('[data-draft]')!;
const editorCopy = document.getElementById('editor-copy')!;
const buyerCopy = document.getElementById('buyer-copy')!;
const draftStatus = document.querySelector<HTMLElement>('.draft-state')!;
const original = editorCopy.textContent;
draftButton.hidden = false;
draftButton.addEventListener('click', () => {
  switch (draftButton.dataset.draft) {
    case 'suggest':
      editorCopy.textContent =
        'A short name for an SDK, API library, or developer toolkit.';
      draftStatus.textContent = 'Suggestion ready for review';
      draftButton.dataset.draft = 'accept';
      draftButton.textContent = 'Use in buyer preview';
      break;
    case 'accept':
      buyerCopy.textContent = editorCopy.textContent;
      draftStatus.textContent = 'Applied to this sample preview';
      draftButton.dataset.draft = 'reset';
      draftButton.textContent = 'Reset example';
      break;
    default:
      editorCopy.textContent = buyerCopy.textContent = original;
      draftStatus.textContent = '';
      draftButton.dataset.draft = 'suggest';
      draftButton.textContent = 'Try an AI suggestion';
  }
});
export {};
