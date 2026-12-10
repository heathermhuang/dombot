// These styles are included only by the individual domain listing renderer.
export const salesListingStyles = `
.listing-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(340px, .85fr);
  align-items: start;
  gap: clamp(20px, 3vw, 36px);
  margin: clamp(20px, 3vw, 36px) 0;
}
.draft-source { display:inline-block;margin:16px 0 0;padding:3px 9px;border:1px solid var(--line);border-radius:6px;color:var(--muted);font-size:13px }.draft-source + .listing-layout { margin-top:14px }
.listing-identity { min-width: 0 }
.listing-specimen h1 { margin:0; font-size:clamp(32px,4vw,54px); line-height:1.1; letter-spacing:-.045em; overflow-wrap:anywhere }
.listing-specimen .canonical-domain { margin:6px 0 0; color:var(--muted) }
.listing-identity .description { font-size: clamp(16px,1.6vw,20px); line-height: 1.55; margin: 24px 0 0; color: var(--ink) }
.listing-identity .contact-name { margin: 20px 0 0; padding-top: 14px }
.listing-action {
  border-radius: 6px;
  border-top: 3px solid var(--accent);
  padding: clamp(22px, 2.6vw, 36px);
}
.listing-action-shortcut { display: none }
.listing-action input[type="radio"] { accent-color: var(--accent) }
.listing-action h2 { font-size: clamp(24px, 2.3vw, 32px); line-height: 1.18; letter-spacing: -.04em }
.listing-action .price { font-size: clamp(32px, 3.5vw, 48px) }
.listing-action .cta { width: 100%; justify-content: space-between; text-align: left }
.listing-action .cta::after { content: '↗' / ''; font: 20px/1 Arial, sans-serif }
.listing-action .provider-note { margin: 14px 0 0 }
.listing-action .secondary-inquiry { border-top: 1px solid var(--line); margin-top: 20px; padding-top: 6px }
.listing-action .inquiry-heading { margin-bottom: 20px; padding-bottom: 18px }
.listing-action .inquiry-heading .eyebrow { margin-bottom: 6px }
.listing-action .inquiry-price { display:flex;align-items:baseline;gap:8px;margin-bottom:14px;padding-bottom:12px }.listing-action .inquiry-price .price {font-size:17px;margin:0}.listing-action .inquiry-price .eyebrow {text-transform:none;letter-spacing:0;font-size:14px;margin:0}
.listing-process { border-top: 1px solid var(--line); padding-top: 12px }
.listing-process summary { font-weight:600; cursor:pointer; min-height:44px }
.listing-process ol {
  margin: 0; padding: 0; list-style: none; counter-reset: stage;
  display: grid; grid-template-columns: repeat(3, minmax(0,1fr)); gap: 28px;
}
.listing-process li { counter-increment: stage; padding-inline-start: 40px; position: relative }
.listing-process li::before {
  content: counter(stage, decimal-leading-zero);
  position: absolute; inset: 2px auto auto 0;
  font: 500 13px/1.5 ui-monospace,monospace; color: var(--muted);
}
.listing-process strong { display: block; font-size: 15px; font-weight: 600 }
.listing-process p { font-size: 13px; color: var(--muted); margin: 3px 0 0 }
.listing-process + .published-backlinks { margin-top: 28px }
@media(min-width:761px) {
  .listing-with-intake { grid-template-rows: max-content 1fr; row-gap: 16px }
  .listing-with-intake .listing-action { grid-column: 2; grid-row: 1 / 3 }
  .listing-with-intake .listing-process { grid-column: 1 }
  .listing-with-intake .listing-process ol { grid-template-columns: 1fr; gap: 14px }
}
@media(max-width:760px) {
  .listing-layout { grid-template-columns: minmax(0,1fr); gap: 14px; margin: 22px 0 32px }
  .listing-identity .description { margin-top: 16px }
  .listing-action-shortcut {
    display: inline-flex;
    justify-content: flex-start;
    margin-top: 12px;
    min-height: 48px;
    text-align: left;
  }
  .listing-process ol { grid-template-columns: 1fr; gap: 18px }
}
`;
