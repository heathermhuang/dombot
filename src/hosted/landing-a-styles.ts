export const landingAStyles = `
.landing-page {
  --ink: #193729;
  --orange: #ae3b16;
  --green: #193729;
  --muted: #455449;
  --line: #d7ded2;
  --paper: #f9edd5;
  background: var(--paper);color:var(--ink);
  --mono: ui-monospace, SFMono-Regular, Consolas, monospace;
}
.landing-page main { max-width: none; padding: 0; }
.landing-page .container { width: min(1100px, calc(100% - 80px)); margin-inline: auto; }
.landing-page h1, .landing-page h2, .landing-page h3, .landing-page p { margin: 0; }
.landing-page a { color: inherit; }
.landing-page .site-nav { min-height: 70px; padding: 0; align-items: center; gap: 32px; flex-wrap: nowrap; }
.landing-page .brand { font-size: 25px; letter-spacing: -.072em; font-weight: 750; white-space: nowrap; }
.landing-page .brand span { color: var(--orange); }
.landing-page .nav-center, .landing-page .nav-actions, .landing-actions { display: flex; flex-wrap: wrap; align-items: center; gap: 20px; font-size: 14px; }
.landing-page .nav-actions { margin-left: auto; justify-content: flex-end; }
.landing-page .btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 15px;
  padding: 10px 17px;
  min-height: 44px;
  border-radius: 6px;
  background: var(--green);
  color: #fbfcf9;
  font-size: 14px;
  font-weight: 650;
}
.landing-page .btn:hover { background: #153a2a; text-decoration: none; }
.landing-page a:focus-visible, .landing-page button:focus-visible { outline-offset: 3px; }
.landing-intro,.summit-layout {
  display:grid;grid-template-columns:minmax(0,1.12fr) minmax(0,.88fr);
  align-items:center;gap:clamp(26px,5vw,72px);
}
.landing-intro {padding:clamp(26px,3.5vw,52px) 0;}
.landing-page .landing-intro h1,.landing-page .summit-copy h1 {
  font-size:clamp(48px,5.55vw,84px);font-weight:800;line-height:.99;letter-spacing:-.042em;
}
.landing-intro em,.summit-copy em,.ready-copy em {font-style:normal;color:var(--orange);}
.hero-copy > p,.summit-lead {max-width:34ch;margin-top:20px!important;font-size:clamp(17px,1.4vw,22px);line-height:1.38;color:var(--ink);}
.hero-example {display:grid;justify-items:center;gap:12px;min-width:0}
.hero-example .portfolio-clip {max-width:340px;justify-self:center}
.landing-page .sample-answer {display:grid;gap:6px;max-width:390px;border-left:3px solid var(--orange);padding:4px 0 4px 18px;font-size:16px;line-height:1.4;color:var(--ink);text-decoration:none}
.sample-answer small {font-weight:700;color:var(--orange)}
.sample-answer strong {font-size:19px;letter-spacing:-.02em}
.sample-answer:hover strong {text-decoration:underline}
@media(max-width:760px){.sample-answer{order:-1}}
.portfolio-clip {display:block;width:100%;height:auto;max-width:430px;justify-self:end;}
.landing-actions,.summit-action {display:flex;align-items:center;gap:18px;flex-wrap:wrap;margin:22px 0 8px;font-weight:700;}
.landing-actions a:not(.btn),.summit-action a:not(.btn),.summit-more a {text-decoration:underline;text-underline-offset:4px;}
.hero-copy small {color:var(--muted);font-size:13px;}
.demo-section {padding:34px 0 40px;background:#193729;color:#fff4db;scroll-margin-top:14px;}
.demo-heading {display:flex;align-items:baseline;justify-content:space-between;gap:20px;padding-bottom:20px;}
.landing-page .demo-heading h2 {color:#fff4db;font-size:clamp(30px,3.5vw,50px);font-weight:780;letter-spacing:-.035em;line-height:1.05;}
.landing-page .demo-heading p {color:#e4edde;font-size:16px;}
.demo-controls { display: flex; align-items: center; gap: 8px; padding-bottom: 12px; }
.demo-controls[hidden], .showcase[hidden] { display: none; }
.demo-slide-heading { display: flex; flex: 1; align-items: baseline; gap: 12px; color: #fff4db; }
.demo-slide-heading span { flex: none; color: #c7d9c6; font: 12px var(--mono); font-variant-numeric: tabular-nums; }
.demo-slide-heading strong { font-size: 16px; line-height: 1.25; }
.demo-controls button { display: grid; flex: none; width: 44px; height: 44px; place-items: center; padding: 0; border: 1px solid #79937b; border-radius: 50%; background: #234333; color: #fff4db; font: 22px/1 system-ui, sans-serif; cursor: pointer; }
.demo-controls button:hover { background: #355941; }
.demo-controls button[data-demo-next] { border-color: #d8ecae; background: #d8ecae; color: #193729; }
.demo-controls button[data-demo-next]:hover { background: #e2f1c2; }
.demo-controls button:focus-visible { outline: 2px solid #fff4db; outline-offset: 2px; }
.showcase { margin: 0; color: #193729; overflow: hidden; border-radius: 11px; }
.demo-slides[data-demo-ready] { display: grid; grid-template-columns: minmax(0, 1fr); overflow: hidden; border-radius: 11px; touch-action: pan-y pinch-zoom; }
.demo-slides[data-demo-ready] .showcase { display: flex; grid-area: 1 / 1; flex-direction: column; min-width: 0; }
.demo-slides[data-demo-ready] .folio { flex: 1; }
.demo-slides[data-demo-ready] .showcase[hidden]:not([data-demo-leaving]) { visibility: hidden; }
.summit-hero {color:#fff4db;background:#193729;}
.summit-layout {padding:clamp(32px,5vw,70px) 0;}
.summit-hero .summit-event {color:#e3ecca;font-size:13px;font-weight:700;letter-spacing:.055em;margin-bottom:18px;}
.summit-copy h1 em {color:#ff8557;}
.landing-page .summit-hero h1,.landing-page .summit-lead {color:#fff4db;}
.summit-action .offer-btn {background:#ff8557;color:#15291d;}
.summit-action .offer-btn:hover {background:#ffa580;}
.summit-action .summit-status {font-weight:750;color:#fff4db;border-left:4px solid #ff8557;padding:6px 12px;}
.summit-action a:not(.btn) {color:#fff4db;}
.landing-page .summit-terms {max-width:55ch;margin-top:16px;color:#d3dfd2;font-size:14px;line-height:1.5;}
.summit-print {background:var(--paper);padding:clamp(14px,2.2vw,32px);display:grid;place-items:center;border-radius:3px;}
.summit-page .demo-section {background:var(--paper);}
.summit-page .demo-heading :is(h2,p) {color:var(--ink);}
.summit-example {padding-block:36px;}
.summit-example a,.listing-proof a {text-decoration:underline;text-underline-offset:3px;}
.listing-proof {margin:20px 0;}
.summit-more {margin-bottom:34px;display:flex;flex-wrap:wrap;gap:20px;font-weight:650;}
.folio {
  position: relative;
  min-height: 324px;
  overflow: hidden;
  background: #d9e4ce;
}
.ledger {
  position: relative;
  width: 77%;
  margin: 24px 2.5% -6px auto;
  min-height: 306px;
  background: #f4f4f2;
  border-radius: 11px 11px 0 0;
  box-shadow: 0 12px 34px #213c2226;
}
.browser-chrome { display: flex; gap: 6px; align-items: center; padding: 7px 14px; background: #fbfcfa; border-radius: 11px 11px 0 0; }
.browser-chrome i { display: block; width: 8px; height: 8px; border-radius: 50%; background: #cdd7d9; }
.browser-chrome span { flex: 1; margin-left: 8px; border-radius: 5px; padding: 3px 8px; background: #eef0ee; color: #5a6961; font-size: 11px; }
.ledger-content { padding: 16px 30px 15px 21%; }
.query-header, .showcase-caption { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.portfolio-table thead, .section-caption { font-family: var(--mono); }
.ledger-title { font-size: 27px; font-weight: 750; line-height: 1.2; letter-spacing: -.045em; }
.portfolio-table { margin-top: 14px; border-collapse: separate; border-spacing: 0; width: 100%; text-align: left; }
.portfolio-table th, .portfolio-table td { padding: 9px 10px; white-space: nowrap; }
.portfolio-table thead th, .portfolio-table td { color: #45574a; font-size: 12px; font-weight: 400; }
.portfolio-table thead th { font-size: 10px; border-bottom: 1px solid #d5dfd1; }
.portfolio-table tbody th { font-size: 14px; }
.portfolio-table tbody :is(th, td) { border-bottom: 1px solid #e0e7dd; transition: background .28s ease; }
.portfolio-table .matched :is(th, td) { background: #e5efda; }
.portfolio-table .matched th:first-child { border-radius: 7px 0 0 7px; }
.portfolio-table .matched td:last-child { border-radius: 0 7px 7px 0; }
.renew { display: inline-flex; align-items: center; gap: 6px; }
.renew::before { content: ''; width: 6px; height: 6px; background: #71936b; border-radius: 50%; }
.renew-off::before { background: #bc531d; }
.demo-listing { margin-top: 16px; padding: 13px 16px 8px; border: 1px solid #d0dbcd; border-radius: 8px; background: #fbfcfa; transition: border-color .28s ease, background .28s ease; }
.demo-listing.matched { border-color: #b9cda7; background: #f2f7ea; }
.demo-listing-title { display: flex; flex-wrap: wrap; align-items: center; justify-content: space-between; gap: 6px 12px; }
.demo-listing-title strong { font-size: 21px; line-height: 1.2; }
.demo-listing-title span { color: #355445; font-size: 12px; font-weight: 650; }
.demo-listing dl { margin: 9px 0 0; }
.demo-listing dl > div { display: flex; flex-wrap: wrap; justify-content: space-between; gap: 2px 12px; border-top: 1px solid #d5dfd1; padding: 7px 0; font-size: 13px; }
.demo-listing dt { color: #45574a; }
.demo-listing dd { margin: 0; font-weight: 650; }
.demo-listing a { text-decoration: underline; text-underline-offset: 3px; }
.querycard {
  position: absolute;
  z-index: 1;
  top: 92px;
  left: 2.3%;
  width: min(33%, 328px);
  padding: 18px;
  border: 1px solid #45614c;
  border-radius: 12px;
  background: #153726;
  color: #fbfcf8;
  box-shadow: 0 18px 38px #14312242;
}
.query-header { justify-content: flex-start; }
.query-title { font-size: 13px; font-weight: 650; }
.query-header small { margin-left: auto; padding: 1px 5px; border: 1px solid #6f8b76; border-radius: 3px; color: #e2ecd9; font: 10px var(--mono); }
.query-glyph, .result-icon { display: grid; flex: 0 0 25px; width: 25px; height: 25px; place-items: center; border-radius: 6px; background: #d8ecae; color: #193b2a; }
.query-text { display: flex; min-height: 70px; align-items: center; gap: 8px; padding: 12px 0; }
.query-text p { display: grid; color: inherit; font-size: 17px; line-height: 1.35; }
.query-text p::before { content: attr(data-demo-question); visibility: hidden; }
.query-text p::before, .query-text p > span, .query-answer > div { grid-area: 1 / 1; }
.query-text > span { align-self: end; margin-left: auto; border: 1px solid #76907e; border-radius: 50%; flex: 0 0 18px; text-align: center; line-height: 16px; color: #e2ecd9; }
.query-result { display: flex; align-items: center; gap: 10px; min-height: 52px; border-top: 1px solid #44634e; padding-top: 10px; color: #e6f3d5; }
.result-icon { border-radius: 50%; }
.query-result strong { display: block; font-size: 14px; }
.query-answer { display: grid; color: #e1eadd; font-size: 13px; line-height: 1.45; }
.query-answer [data-demo-progress], .is-playing [data-demo-answer] { visibility: hidden; }
.is-playing [data-demo-progress] { visibility: visible; align-self: center; }
.is-playing .result-icon { visibility: hidden; }
.showcase-caption { justify-content: flex-end; flex-wrap: wrap; column-gap: 18px; padding: 2px 15px; min-height: 48px; border-top: 1px solid #bac9ad; background: #e8eddf; color: #324837; font-size: 12px; }
.showcase-caption:not(:has(a, button:not([hidden]))) { display: none; }
.showcase-caption a, .showcase-caption button { display: inline-flex; align-items: center; min-height: 44px; }
.showcase-caption button { border: 0; background: transparent; color: inherit; padding: 0; font: inherit; font-weight: 700; cursor: pointer; }
.showcase-caption button[hidden] { display: none; }
.showcase-caption a { text-decoration: underline; text-underline-offset: 3px; }
.showcase-caption button:hover { text-decoration: underline; }
.readiness {
  margin-top: 46px;
  display: grid;
  grid-template-columns: 1fr minmax(285px, .88fr);
  gap: 46px;
  align-items: center;
  padding: 39px 42px;
  border: 1px solid #c8d3bd;
  border-radius: 12px;
  background:#fff8e9;
  scroll-margin-top: 18px;
}
.landing-page .ready-copy h2 { font-size: clamp(34px, 3.8vw, 55px); font-weight: 650; line-height: 1; letter-spacing: -.065em; }
.ready-copy em { display: block; }
.landing-page .ready-copy p { margin: 14px 0 17px; max-width: 390px; line-height: 1.45; }
.setup-steps {margin:0;padding-left:24px;}
.setup-steps li {padding:11px 0 11px 5px;border-bottom:1px solid #d7d1bd;}
.setup-steps li:last-child {border:0;}
.setup-steps li::marker {color:var(--orange);font-weight:750;}
.setup-steps b,.setup-steps span {display:block;}
.setup-steps span {color:var(--muted);font-size:14px;line-height:1.45;margin-top:3px;}
.setup-steps code {display:inline-block;overflow-wrap:anywhere;user-select:all;color:var(--ink);font:600 14px/1.5 var(--mono);margin-top:6px;}
.listing-check-link {display:inline-flex;align-items:center;min-height:44px;font-size:14px;font-weight:700;text-decoration:underline;text-underline-offset:4px;}
.app-shortcut {display:flex;flex-wrap:wrap;align-items:center;column-gap:14px;font-size:14px;margin-top:4px;color:var(--muted)}
.app-shortcut a,.mobile-help {display:inline-flex;align-items:center;min-height:44px;font-weight:650;text-decoration:underline;text-underline-offset:4px}
.landing-page .mobile-section {display:grid;grid-template-columns:1fr 1.08fr;align-items:center;gap:clamp(32px,6vw,82px);border-top:1px solid var(--line);padding-block:clamp(36px,5vw,70px);scroll-margin-top:12px}
.mobile-copy,.mobile-section figure {min-width:0}
.landing-page .mobile-copy h2 {font-size:clamp(36px,4.2vw,60px);line-height:1;letter-spacing:-.06em;font-weight:720}
.mobile-copy em {display:block;color:var(--orange);font-style:normal}
.landing-page .mobile-copy p {margin-top:20px;max-width:42ch;line-height:1.5}
.mobile-copy ul {padding-left:1.2em;margin:18px 0 12px;line-height:1.45}
.mobile-copy li {margin:8px 0}
.mobile-copy li::marker {color:var(--orange)}
.mobile-copy .mobile-help {font-size:14px}
.mobile-section figure {margin:0}
.mobile-screens {display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:clamp(10px,1.5vw,22px)}
.mobile-screens img {display:block;width:100%;height:auto;border-radius:12px}
.mobile-section figcaption {margin-top:12px;text-align:center;color:var(--muted);font-size:13px}
@media(max-width:840px){
  .landing-page .mobile-section {grid-template-columns:1fr;gap:20px}
  .mobile-section figure {width:min(100%,540px);justify-self:center}
}
@media(max-width:370px){.landing-page .nav-center {column-gap:9px}}
.workflow { padding: 50px 0 39px; }
.section-caption { text-transform: uppercase; letter-spacing: .12em; font-size: 10px; }
.landing-page .workflow h2 { margin: 5px 0 22px; font-size: clamp(31px, 3.4vw, 46px); letter-spacing: -.057em; }
.workflow-steps { display: grid; grid-template-columns: repeat(3, minmax(0, 1fr)); gap: 25px; }
.miniart { position: relative; display: flex; align-items: center; justify-content: center; height: 130px; overflow: hidden; border-radius: 7px; border: 1px solid #dde5d7; background: #edf0e5; }
.landing-page .workflow-steps h3 { margin-top: 12px; font-size: 20px; letter-spacing: -.045em; }
.workflow-steps p { font-size: 15px; line-height: 1.45; }
.sources { display: grid; gap: 4px; }
.sources span, .destination { padding: 3px 8px; border: 1px solid #b8c9af; border-radius: 4px; background: #f9fbf5; font: 10px var(--mono); }
.destination { background: #32513b; color: #fbfcf8; font: 13px Archivo, sans-serif; }
.merge { position: relative; width: 50px; height: 47px; border: 1px solid #95aa86; border-left: 0; margin-right: 12px; }
.merge::after { content: ''; position: absolute; top: 50%; left: 100%; width: 12px; height: 1px; background: #95aa86; }
.datesart { background: #e6ecde; }
.timeline { position: absolute; left: 9%; top: 59%; width: 82%; height: 7px; border-top: 1px solid #849b78; background: repeating-linear-gradient(to right, #849b78 0 1px, transparent 1px 12%); }
.date { position: absolute; top: 22%; padding: 3px 7px; border: 1px solid #b6c5af; border-radius: 4px; background: #fbfcf9; font: 10px var(--mono); }
.date b { font-size: 18px; }
.date-first { left: 20%; }
.date-next { right: 20%; }
.datesart > small { position: absolute; left: 10%; bottom: 12%; font: 9px var(--mono); }
.listingart { background: #dce7d3; }
.sample-listing { background: #fbfcf9; transform: rotate(-4deg) translateY(6px); border-radius: 6px; border: 1px solid #aebfaa; box-shadow: 4px 7px #c3d1ba; padding: 10px 14px; }
.sample-listing small, .sample-listing span { display: block; font-size: 10px; }
.sample-listing b { display: block; font-size: 23px; }
.registrar-details { margin-top: 12px; font-size: 13px; }
.registrar-details summary { font-weight: 650; }
.landing-page .workflow-note { margin-top: 8px; font-size: 13px; }
.security-summary, .landing-close { display: flex; justify-content: space-between; align-items: center; gap: 16px; padding-block: 21px; border-top: 1px solid var(--line); }
.landing-page .security-summary h2 { font-size: 20px; }
.security-summary p, .security-summary a { font-size: 14px; }
.security-summary a, .landing-links a { font-weight: 650; text-decoration: underline; text-underline-offset: 3px; }
.landing-page .landing-close h2 { font-size: clamp(25px, 3vw, 36px); letter-spacing: -.05em; }
.landing-links { display: flex; flex-wrap: wrap; gap: 12px 20px; padding-bottom: 18px; font-size: 13px; }
.landing-page .site-footer { padding: 19px 0 27px; }
@media (max-width: 900px) {
  .landing-page .container { width: calc(100% - 40px); }
  .landing-page .site-nav { gap: 15px; }
  .landing-page .nav-center, .landing-page .nav-actions { gap: 13px; }
  .landing-intro { gap:25px; }
  .ledger-content { padding-inline: 23% 16px; }
  .portfolio-table :is(th, td) { padding-inline: 6px; }
  .readiness { padding: 27px; gap: 22px; }
}
@media (max-width: 700px) {
  .landing-page .container { width: calc(100% - 32px); }
  .landing-page .site-nav { flex-wrap: wrap; padding-block: 7px; column-gap: 10px; row-gap: 0; }
  .landing-page .site-nav .brand { font-size: clamp(19px, 5.5vw, 23px); }
  .landing-page .nav-center { order: 3; width: 100%; font-size: 12px; padding-bottom: 5px; }
  .landing-page .nav-actions { gap: 8px; font-size: 12px; }
  .landing-page .nav-actions .btn { padding-inline: 9px; min-height: 38px; gap: 5px; font-size: 12px; }
  .landing-intro,.summit-layout {display:grid;grid-template-columns:minmax(0,1fr);gap:18px;padding-block:24px;}
  .landing-intro .portfolio-clip {width:min(64%,245px);justify-self:center;}
  .landing-page .landing-intro h1,.landing-page .summit-copy h1 {font-size:clamp(43px,10vw,65px);}
  .hero-copy > p,.summit-lead {margin-top:12px!important;}
  .landing-actions,.summit-action {margin-top:14px;}
  .summit-print {width:min(78%,285px);justify-self:center;padding:12px;}
  .demo-heading {display:block;padding-bottom:14px;}
  .landing-page .demo-heading p {margin-top:5px;font-size:14px;}
  .demo-section {padding:24px 0;}
  .readiness { margin-top: 25px; grid-template-columns: 1fr; gap: 22px; padding: 22px 16px 20px; }

  .workflow { padding-block: 35px 25px; }
  .workflow-steps { grid-template-columns: 1fr; gap: 22px; }
  .workflow-steps article { display: grid; grid-template-columns: minmax(100px, 36%) 1fr; gap: 3px 13px; }
  .listing-check-link { grid-column:2; }
  .workflow-steps .miniart { grid-row: span 2; height: 108px; }
  .landing-page .workflow-steps h3 { margin-top: 3px; font-size: 17px; }
  .workflow-steps p { font-size: 13px; }
  .importart { flex-direction: column; }
  .sources { display: flex; justify-content: center; flex-wrap: wrap; gap: 3px; }
  .sources span { padding: 1px 3px; font-size: 8px; }
  .merge { width: 1px; height: 8px; margin: 0; background: #95aa86; }
  .merge::after { display: none; }
  .date { padding: 3px; }
  .date b { font-size: 14px; }
  .date-first { left: 8%; }
  .date-next { right: 8%; }
  .sample-listing { padding: 6px 8px; }
  .security-summary, .landing-close { align-items: flex-start; flex-direction: column; }
}
@media (max-width: 800px) {
  .folio { display: flex; flex-direction: column; gap: 10px; min-height: auto; padding: 12px; }
  .ledger { margin: 0; width: 100%; min-height: 0; padding-bottom: 8px; border-radius: 10px; }
  .demo-slides[data-demo-ready] .ledger { flex: 1; }
  .ledger-content { padding: 12px 10px 6px; }
  .ledger-title { font-size: 21px; }
  .portfolio-table { margin-top: 8px; }
  .portfolio-table :is(th, td) { padding: 7px 4px; font-size: 11px; }
  .portfolio-table tbody th { font-size: 12px; }
  .querycard { position: relative; inset: auto; width: auto; margin: 0; padding: 13px; }
  .query-text { min-height: 62px; }
  .demo-listing { margin-top: 9px; padding-inline: 12px; }
}
@media (max-width: 540px) {
  .portfolio-table :is(th, td) { white-space: normal; }
  .portfolio-table tbody th { overflow-wrap: anywhere; }
  .demo-slide-heading { gap: 9px; }
  .demo-slide-heading strong { font-size: 14px; }
}
@media (prefers-reduced-motion: reduce) {
  .portfolio-table tbody :is(th, td), .demo-listing { transition: none; }
  .showcase-caption button { display: none; }
}

/* Keep the event report usable as a direct entrance to the product. */
.landing-page .summit-report{align-self:center;text-align:left;padding:clamp(24px,4vw,48px);border:1px solid #73856d;border-radius:12px;background:#f8edde;color:var(--ink)}
.landing-page .summit-report h2{font-size:clamp(30px,4vw,48px);line-height:1.1;letter-spacing:-.04em}
.landing-page .summit-report p{margin:16px 0 20px;max-width:32ch;color:#425343}
.landing-page .summit-report a{display:inline-block;border-bottom:1px solid currentColor;font-weight:650}
@media(max-width:600px){.landing-page .summit-report{width:100%;box-sizing:border-box}.landing-page .landing-actions a:not(.btn),.landing-page .summit-action a:not(.btn){min-height:44px;display:inline-flex;align-items:center}.landing-page .site-nav .nav-center a{min-height:36px;display:inline-flex;align-items:center}}
`;
