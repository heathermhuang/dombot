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
.portfolio-clip {display:block;width:100%;height:auto;max-width:430px;justify-self:end;}
.landing-actions,.summit-action {display:flex;align-items:center;gap:18px;flex-wrap:wrap;margin:22px 0 8px;font-weight:700;}
.landing-actions a:not(.btn),.summit-action a:not(.btn),.summit-more a {text-decoration:underline;text-underline-offset:4px;}
.hero-copy small {color:var(--muted);font-size:13px;}
.demo-section {padding:34px 0 40px;background:#193729;color:#fff4db;scroll-margin-top:14px;}
.demo-heading {display:flex;align-items:baseline;justify-content:space-between;gap:20px;padding-bottom:20px;}
.landing-page .demo-heading h2 {color:#fff4db;font-size:clamp(30px,3.5vw,50px);font-weight:780;letter-spacing:-.035em;line-height:1.05;}
.landing-page .demo-heading p {color:#e4edde;font-size:16px;}
.showcase {color:#193729;overflow:hidden;border-radius:11px;}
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
.summit-more {margin-bottom:34px;display:flex;flex-wrap:wrap;gap:20px;font-weight:650;}
.folio {
  position: relative;
  min-height: 348px;
  overflow: hidden;
  background: #d9e4ce;
}
.ledger {
  position: relative;
  width: 77%;
  margin: 24px 2.5% -6px auto;
  min-height: 334px;
  background: #f4f4f2;
  border-radius: 11px 11px 0 0;
  box-shadow: 0 12px 34px #213c2226;
}
.browser-chrome { display: flex; gap: 6px; align-items: center; padding: 7px 14px; background: #fbfcfa; border-radius: 11px 11px 0 0; }
.browser-chrome i { display: block; width: 8px; height: 8px; border-radius: 50%; background: #cdd7d9; }
.browser-chrome span { flex: 1; margin-left: 8px; border-radius: 5px; padding: 3px 8px; background: #eef0ee; color: #5a6961; font-size: 11px; }
.ledger-content { padding: 16px 30px 15px 21%; }
.ledger-title, .query-header, .showcase-caption, .report-header, .report-score { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
.ledger-title small, .portfolio-table thead, .report-header, .section-caption, .showcase-caption > span { font-family: var(--mono); }
.ledger-title small { color: #5a6a60; font-size: 10px; text-transform: uppercase; letter-spacing: .1em; }
.landing-page .ledger-title h2 { font-size: 27px; line-height: 1.2; letter-spacing: -.05em; }
.ledger-title > span { padding: 4px 9px; border: 1px solid #d0dbcd; border-radius: 5px; font-size: 11px; }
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
.querycard {
  position: absolute;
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
.landing-page .query-header h2 { font-size: 13px; letter-spacing: 0; font-weight: 650; }
.query-header small { margin-left: auto; padding: 1px 5px; border: 1px solid #6f8b76; border-radius: 3px; color: #e2ecd9; font: 10px var(--mono); }
.query-glyph, .result-icon { display: grid; flex: 0 0 25px; width: 25px; height: 25px; place-items: center; border-radius: 6px; background: #d8ecae; color: #193b2a; }
.query-text { display: flex; min-height: 70px; align-items: center; gap: 8px; padding: 12px 0; }
.query-text p { color: inherit; font-size: 17px; line-height: 1.35; }
.query-text > span { align-self: end; margin-left: auto; border: 1px solid #76907e; border-radius: 50%; flex: 0 0 18px; text-align: center; line-height: 16px; color: #e2ecd9; }
.query-result { display: flex; align-items: center; gap: 10px; min-height: 52px; border-top: 1px solid #44634e; padding-top: 10px; color: #e6f3d5; }
.result-icon { border-radius: 50%; }
.query-result strong { font-size: 14px; }
.query-result [data-renewal-domains] { display: block; min-height: 16px; color: #e1eadd; font-size: 13px;line-height:1.45; }
.showcase-caption { padding: 2px 15px; min-height: 38px; border-top: 1px solid #bac9ad; background: #e8eddf; color: #324837; font-size: 11px; }
.showcase-caption button { border: 0; min-height: 36px; background: transparent; color: inherit; padding: 6px 1px; font-size: 12px; font-weight: 650; white-space: nowrap; }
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
.ready-copy small { display: block; margin-top: 8px; color: var(--muted); font-size: 12px; }
.sample-report { background: #fbfcf7; border: 1px solid #bdcbb1; border-radius: 8px; box-shadow: 3px 5px #d1ddc5; color: #233b29; }
.report-header { padding: 11px 17px; border-bottom: 1px solid #d9e1d0; font-size: 11px; }
.report-body { padding: 14px 17px; }
.report-score strong { font-size: 43px; letter-spacing: -.065em; line-height: 1; }
.report-score strong span { font: 13px var(--mono); margin-left: 6px; color: #53664e; }
.score-meter { position: relative; width: min(48%, 170px); height: 21px; background: #dfe7d8; mask: repeating-linear-gradient(to right, black 0 65%, transparent 65% 100%) left / 5% 100%; }
.score-meter::after { content: ''; display: block; width: 85%; height: 100%; background: #688d5b; }
.report-body ul { list-style: none; padding: 0; margin: 9px 0 11px; font-size: 13px; }
.report-body li span { color: #476a41; margin-right: 4px; }
.report-fix { padding: 9px 12px; background: #f6f0db; border: 1px solid #e5dbb5; border-radius: 5px; color: #59491f; font-size: 13px; }
.landing-page .report-fix p { font-size: 12px; color: inherit; }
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
  .ledger-content { padding-inline: 18% 16px; }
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
  .folio { display:flex;flex-direction:column;gap:10px;min-height:auto;padding:13px 10px 10px; }
  .ledger { margin: 0; width: 100%; min-height: 0; padding-bottom: 22px; border-radius: 10px; }
  .ledger-content { padding: 10px; }
  .ledger-title h2 { font-size: 23px; }
  .portfolio-table { margin-top: 8px; }
  .portfolio-table :is(th, td) { padding-block: 7px; }
  .portfolio-table .registrar { display:table-cell; }
  .portfolio-table :is(th,td) {font-size:11px;padding-inline:4px;}
  .portfolio-table tbody th {font-size:12px;}
  .querycard { position: relative; inset: auto; width: auto; order:-1;margin:0; padding: 14px; }
  .query-text { min-height: 62px; }
  .readiness { margin-top: 25px; grid-template-columns: 1fr; gap: 22px; padding: 22px 16px 20px; }
  .readiness .report-body, .readiness .report-header { padding-inline: 12px; }
  .workflow { padding-block: 35px 25px; }
  .workflow-steps { grid-template-columns: 1fr; gap: 22px; }
  .workflow-steps article { display: grid; grid-template-columns: minmax(100px, 36%) 1fr; gap: 3px 13px; }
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
@media (prefers-reduced-motion: reduce) {
  .portfolio-table tbody :is(th, td) { transition: none; }
  .showcase-caption button { display: none; }
}
`;
