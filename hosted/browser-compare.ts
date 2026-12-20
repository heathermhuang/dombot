import { compareCosts } from './compare-renewals';
const panel = document.querySelector<HTMLElement>('[data-compare]');
if (panel) {
  const choice = panel.querySelector('select')!,
    result = panel.querySelector('output')!;
  const [current, other, fees, confirmed] = Array.from(
    panel.querySelectorAll('input'),
  );
  const clear = () => {
    result.textContent = '';
    confirmed.checked = false;
  };
  for (const input of [current, other, fees, choice])
    input.addEventListener('input', clear);
  confirmed.addEventListener('change', () => {
    result.textContent = '';
  });
  panel.querySelector('button')!.addEventListener('click', () => {
    const r = compareCosts(
      current.value,
      other.value,
      fees.value,
      Number(choice.selectedOptions[0].dataset.places),
    );
    result.textContent = !confirmed.checked
      ? 'Check both terms and the full costs before comparing.'
      : !r
        ? 'Enter positive totals and a nonnegative fee in the selected currency.'
        : r.direction === 'equal'
          ? 'The two totals are equal.'
          : 'The alternative costs ' +
            choice.value +
            ' ' +
            r.amount +
            ' ' +
            r.direction +
            ' for this term.';
  });
}
