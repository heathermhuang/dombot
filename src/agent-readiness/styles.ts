export const scannerStyles = `
:root {
  --scan-forest: #18382c;
  --scan-mint: #c9f0b6;
  --pass-ink: #234632;
  --review-bg: #fff0d7;
  --review-ink: #754718;
  --confirmed-bg: #edf3e8;
}
.public-header, main, .public-footer { max-width: 1080px }
.public-header { align-items: center; padding-block: 20px }
.portfolio-link { display: inline-flex; align-items: center; gap: 8px; min-height: 44px; font-size: 14px; font-weight: 650 }
.public-footer nav { display: flex; flex-wrap: wrap; gap: 4px 18px }
.public-footer { margin-top: clamp(32px, 6vw, 76px) }
.scan-grid { display: grid; grid-template-columns: minmax(0, 1.2fr) minmax(0, 1fr); gap: clamp(24px, 6vw, 84px); align-items: center; padding-top: clamp(34px, 7vw, 90px) }
.results-header h1:focus, .error:focus { outline: none }
.scan-intro h1, .results-header h1 { margin: 0; font-weight: 780 }
.scan-intro h1 { font-size: clamp(40px, 5.6vw, 69px); line-height: .99; letter-spacing: -.065em }
.scan-intro > p { max-width: 43ch; margin: 18px 0 24px; color: var(--muted); font-size: 17px; line-height: 1.5 }
.scan-form { background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: clamp(15px, 2.5vw, 24px); min-width: 0 }
.scan-form label { display: block; font-size: 16px; font-weight: 720 }
#scan-hint { margin: 3px 0 10px; font-size: 13px; color: var(--muted); line-height: 1.45 }
.scan-form textarea { display: block; width: 100%; min-height: 88px; resize: vertical; line-height: 1.45; border-color: var(--muted) }
.scan-form textarea[aria-invalid="true"] { border-color: var(--review-ink) }
.form-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 10px 14px; margin-top: 14px }
.scan-progress { color: var(--muted); font-size: 13px }
.error { margin: 10px 0 0; color: var(--review-ink); font-size: 14px; font-weight: 650 }
.scan-sample { border-radius: 16px; background: var(--scan-forest) repeating-linear-gradient(135deg, transparent 0 15px, #ffffff08 15px 16px); color: #fffefa; padding: clamp(18px, 3vw, 33px); box-shadow: 0 14px 36px -24px #163221ad }
.scan-sample h2 { margin: 0; font-size: clamp(23px, 3vw, 32px); font-weight: 730 }
.scan-sample p { margin: 12px 0 20px; max-width: 33ch; color: #e2efdc }
.scan-sample button { background: var(--scan-mint); border-color: var(--scan-mint); color: var(--scan-forest) }
.scan-sample .scan-progress { color: #e2efdc }
.inline-scan .scan-progress:not(:empty) { display: block; margin-top: 6px }
.results-header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: end; gap: 8px 16px; margin: clamp(24px, 5vw, 56px) 0 22px }
.results-header h1 { font-size: clamp(36px, 5.8vw, 62px); letter-spacing: -.055em }
.results-header > a { display: inline-flex; align-items: center; min-height: 44px; font-weight: 650 }
.report-index { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 18px }
.report-index a { display: inline-flex; align-items: center; min-height: 44px; border: 1px solid var(--line); border-radius: 6px; background: var(--surface); padding: 7px 12px; font-weight: 650; min-width: 0 }
.scan-result { margin-bottom: 18px; padding: clamp(14px, 3vw, 30px); border: 1px solid var(--line); border-radius: 12px; background: var(--surface) }
.scan-result h2 { margin: 0 0 15px; font-size: clamp(24px, 4vw, 37px); font-weight: 750; text-wrap: wrap }
.scanned-address { margin: -8px 0 16px; font-size: 14px; color: var(--muted); overflow-wrap: anywhere }
.next-step { padding: 14px 16px; border-radius: 6px; border-left: 3px solid var(--review-ink); background: var(--review-bg) }
.next-step[data-tone="confirmed"] { border-color: var(--pass-ink); background: var(--confirmed-bg) }
.next-step h3 { margin: 0; font-size: clamp(19px, 3vw, 26px); text-wrap: wrap; font-weight: 720 }
.next-step p { margin: 5px 0 0; font-size: 15px; line-height: 1.55 }
.next-step a, .scan-result > .cta { margin-top: 14px }
.seller-actions a { color: var(--ink); font-weight: 680 }
.seller-paths { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 20px 28px; margin-top: 18px }
.seller-paths section { min-width: 0 }
.seller-paths h4 { margin: 0; font-size: 17px }
.seller-paths p, .seller-help p, .price-note { margin: 4px 0 12px; color: var(--muted); font-size: 15px; line-height: 1.5 }
.seller-help { margin: 5px 0 0 }
.seller-help summary { cursor: pointer; min-height: 44px; padding-block: 9px; color: var(--accent); font-weight: 680 }
.seller-paths ol, .scan-result > ol { padding-inline-start: 22px; max-width: 65ch }
.seller-paths li, .scan-result > ol li { margin-bottom: 6px }
.scan-result > .cta { margin-top: 14px }
.seller-actions a { min-height: 44px; display: inline-flex; align-items: center; gap: 8px; margin-top: 4px }
@media (max-width: 760px) {
  .scan-grid { grid-template-columns: 1fr }
  .scan-intro > p { margin: 14px 0 18px }
}
@media (max-width: 540px) {
  .report-index { flex-wrap: nowrap; overflow-x: auto; padding: 4px; margin-inline: -4px }
  .report-index a { flex: 0 0 auto; max-width: 13rem; font-size: 14px }
  .seller-paths { grid-template-columns: 1fr; gap: 12px }
}
@media (prefers-color-scheme: dark) {
  :root { --pass-ink: #a5d6a0; --review-bg: #413323; --review-ink: #ffce8f; --confirmed-bg: #224432 }
}
`;
