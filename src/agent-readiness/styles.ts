export const scannerStyles = `
:root {
  --scan-forest: #18382c;
  --scan-mint: #c9f0b6;
  --scan-amber: #ffe5b5;
  --pass-bg: #dcebd6;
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
.scan-intro h1 { font-size: clamp(42px, 6vw, 77px); line-height: .99; letter-spacing: -.065em }
.scan-intro > p { max-width: 43ch; margin: 18px 0 24px; color: var(--muted); font-size: 17px; line-height: 1.5 }
.scan-intro .scan-scope { margin: 14px 0 0; font-size: 13px; max-width: 60ch }
.scan-form { background: var(--surface); border: 1px solid var(--line); border-radius: 10px; padding: clamp(15px, 2.5vw, 24px); min-width: 0 }
.scan-form label { display: block; font-size: 16px; font-weight: 720 }
#scan-hint { margin: 3px 0 10px; font-size: 13px; color: var(--muted); line-height: 1.45 }
.scan-form textarea { display: block; width: 100%; min-height: 88px; resize: vertical; line-height: 1.45; border-color: var(--muted) }
.scan-form textarea[aria-invalid="true"] { border-color: var(--review-ink) }
.form-actions { display: flex; align-items: center; flex-wrap: wrap; gap: 10px 14px; margin-top: 14px }
#scan-progress { color: var(--muted); font-size: 13px }
#scan-progress:empty { margin: 0 }
.error { margin: 10px 0 0; color: var(--review-ink); font-size: 14px; font-weight: 650 }
.scan-sample { border-radius: 16px; background: var(--scan-forest) repeating-linear-gradient(135deg, transparent 0 15px, #ffffff08 15px 16px); color: #fffefa; padding: clamp(18px, 3vw, 33px); box-shadow: 0 14px 36px -24px #163221ad }
.sample-header { display: flex; align-items: baseline; flex-wrap: wrap; justify-content: space-between; gap: 6px 12px; margin-bottom: 18px }
.sample-header h2 { margin: 0; font-size: clamp(20px, 3vw, 28px); font-weight: 730 }
.sample-header > span { color: #d2dfce; font-size: 13px }
.outcomes { list-style: none; padding: 0; margin: 0 }
.scan-sample .outcomes { background: #143025; border: 1px solid #527060; padding-inline: 14px; border-radius: 8px }
.outcome { display: grid; grid-template-columns: 28px minmax(0, 1fr); align-items: start; gap: 10px; min-width: 0; padding: 12px 0; line-height: 1.4 }
.outcome strong { display: block; font-weight: 690 }
.outcome-detail { display: block; margin-top: 2px; color: var(--muted); font-size: 13px }
.scan-sample .outcome-detail { color: #d2dfce }
.scan-sample .outcome + .outcome { border-top: 1px solid #456152 }
.signal { display: grid; place-items: center; width: 25px; height: 25px; border-radius: 50%; font-size: 15px; font-weight: 760 }
.signal[data-status="pass"] { background: var(--pass-bg); color: var(--pass-ink) }
.signal[data-status="missing"], .signal[data-status="unverified"] { background: var(--review-bg); color: var(--review-ink) }
.scan-sample .signal[data-status="pass"] { background: var(--scan-mint); color: var(--scan-forest) }
.scan-sample .signal[data-status="missing"] { background: var(--scan-amber); color: #653915 }
.sample-action { margin: 18px 0 0; border-left: 2px solid var(--scan-amber); padding-left: 12px; line-height: 1.5 }
.sample-action strong, .sample-action span { display: block }
.sample-action span { color: #d2dfce; font-size: 14px }
.results-header { display: flex; flex-wrap: wrap; justify-content: space-between; align-items: end; gap: 8px 16px; margin: clamp(24px, 5vw, 56px) 0 22px }
.results-header h1 { font-size: clamp(36px, 5.8vw, 62px); letter-spacing: -.055em }
.results-header p { margin: 6px 0 0; color: var(--muted) }
.results-header > a { display: inline-flex; align-items: center; min-height: 44px; font-weight: 650 }
.report-index { display: flex; flex-wrap: wrap; gap: 8px; margin-bottom: 18px }
.report-index a { display: inline-flex; align-items: center; min-height: 44px; border: 1px solid var(--line); border-radius: 6px; background: var(--surface); padding: 7px 12px; font-weight: 650; min-width: 0 }
.scan-result { margin-bottom: 18px; padding: clamp(14px, 3vw, 30px); border: 1px solid var(--line); border-radius: 12px; background: var(--surface) }
.scan-result h2 { margin: 0 0 15px; font-size: clamp(24px, 4vw, 37px); font-weight: 750; text-wrap: wrap }
.next-step { display: flex; align-items: center; justify-content: space-between; flex-wrap: wrap; gap: 10px 20px; padding: 14px 16px; border-radius: 6px; border-left: 3px solid var(--review-ink); background: var(--review-bg) }
.next-step[data-tone="confirmed"] { border-color: var(--pass-ink); background: var(--confirmed-bg) }
.next-step h3 { margin: 0; font-size: 18px; font-weight: 720 }
.next-step p { margin: 4px 0 0; font-size: 14px; line-height: 1.5 }
.scan-result .outcomes { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 0 16px; margin: 8px 0 }
.evidence { border-top: 1px solid var(--line) }
.evidence summary { display: list-item; cursor: pointer; padding: 12px 0; min-height: 44px; font-size: 14px; font-weight: 680 }
.evidence-count { display: inline-block; padding-left: 10px; color: var(--muted); font-size: 13px; font-weight: 500 }
.evidence ul { list-style: none; margin: 0; padding: 0 }
.evidence li { display: grid; grid-template-columns: minmax(0, 1fr) auto; gap: 2px 12px; padding: 8px 0; border-top: 1px solid var(--line); font-size: 14px }
.evidence li > span { color: var(--muted); font-size: 13px }
.evidence li p { grid-column: 1/-1; margin: 0; color: var(--muted) }
@media (max-width: 760px) {
  .scan-grid { grid-template-columns: 1fr }
  .scan-intro > p { margin: 14px 0 18px }
  .wide-break { display: none }
}
@media (max-width: 540px) {
  .report-index { flex-wrap: nowrap; overflow-x: auto; padding: 4px; margin-inline: -4px }
  .report-index a { flex: 0 0 auto; max-width: 13rem; font-size: 14px }
}
@media (max-width: 490px) {
  .scan-result .outcomes { grid-template-columns: 1fr; margin-block: 6px }
  .scan-result .outcome + .outcome { border-top: 1px solid var(--line) }
  .evidence-count { display: block; padding-left: 16px }
}
@media (prefers-color-scheme: dark) {
  :root { --pass-bg: #c9e8bf; --pass-ink: #a5d6a0; --review-bg: #413323; --review-ink: #ffce8f; --confirmed-bg: #224432 }
  .signal[data-status="pass"] { color: #234632 }
}
`;
