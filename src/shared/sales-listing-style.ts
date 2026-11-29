// These styles are included only by the individual domain listing renderer.
export const salesListingStyles = `
.listing-layout {
  display: grid;
  grid-template-columns: minmax(0, 1.25fr) minmax(340px, .85fr);
  align-items: start;
  gap: clamp(24px, 4vw, 56px);
  margin: clamp(28px, 4vw, 56px) 0;
}
.listing-identity { min-width: 0 }
.listing-specimen {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  display: flex;
  flex-direction: column;
  justify-content: space-between;
  min-height: clamp(280px, 27vw, 362px);
  padding: clamp(24px, 3.5vw, 48px);
  background: #193c30;
  color: #f6f5e9;
  border-radius: 4px;
}
.listing-specimen::before {
  content: '';
  position: absolute;
  inset: 0;
  z-index: -1;
  background-image: linear-gradient(to right, #b5d4b010 1px, transparent 1px),
                    linear-gradient(to bottom, #b5d4b010 1px, transparent 1px);
  background-size: 32px 32px;
}
.listing-globe {
  position: absolute;
  z-index: -1;
  width: 62%;
  aspect-ratio: 1;
  top: -42%;
  right: -13%;
  border: 1px solid #789783;
  border-radius: 50%;
  opacity: .6;
  transform: rotate(-23deg);
  background: repeating-linear-gradient(0deg, transparent 0 15%, #789783 15% calc(15% + 1px), transparent calc(15% + 1px) 16%);
}
.listing-globe::before, .listing-globe::after {
  content: '';
  position: absolute;
  inset: 0 12%;
  border: 1px solid #789783;
  border-radius: 50%;
}
.listing-globe::after { inset-inline: 35% }
.listing-specimen .eyebrow { color: #d3e4c8; margin: 0 0 52px }
.listing-specimen h1 {
  font-size: clamp(40px, 5.4vw, 78px);
  font-weight: 580;
  line-height: 1.04;
  letter-spacing: -.06em;
  margin: 0;
  text-wrap: initial;
}
.listing-specimen .canonical-domain { color: #d3e4c8; margin: 12px 0 0; font-size: 14px }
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
.listing-process { border-top: 1px solid var(--line); padding-top: 22px }
.listing-process h2 { font-size: 21px; margin: 0 0 18px }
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
  .listing-with-intake { grid-template-rows: max-content 1fr; row-gap: 32px }
  .listing-with-intake .listing-action { grid-column: 2; grid-row: 1 / 3 }
  .listing-with-intake .listing-process { grid-column: 1 }
  .listing-with-intake .listing-process ol { grid-template-columns: 1fr; gap: 14px }
}
@media(max-width:760px) {
  .listing-layout { grid-template-columns: minmax(0,1fr); gap: 24px; margin: 22px 0 32px }
  .listing-specimen { min-height: 170px; padding: 24px }
  .listing-specimen .eyebrow { margin-bottom: 32px }
  .listing-specimen h1 { font-size: clamp(34px, 8vw, 56px) }
  .listing-globe { width: 44%; top: -45% }
  .listing-identity .description { margin-top: 16px }
  .listing-action-shortcut {
    display: flex;
    justify-content: space-between;
    margin-top: 14px;
    min-height: 48px;
    text-align: left;
  }
  .listing-process ol { grid-template-columns: 1fr; gap: 18px }
}
`;
