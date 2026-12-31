/** Shared account presentation; authentication and legal forms keep their contracts. */
export const accountStyles = `
body:not(.landing-page){--paper:#f3f4ee;--ink:#20382c;--muted:#5c6b61;--line:#d8e0d6;--green:#2a5b3d}
body:not(.landing-page)>header{align-items:center;padding-block:22px;border-bottom:0}
body:not(.landing-page)>header>a:last-child:not(.brand){font-size:13px;font-weight:600;padding:10px 16px;border:1px solid var(--line);border-radius:8px;background:#ffffff80}
body:not(.landing-page)>main{min-height:calc(100svh - 210px)}
body:not(.landing-page) main>form,body:not(.landing-page) .account{max-width:560px;margin:32px auto 64px;padding:40px;background:#fff;border:1px solid var(--line);border-radius:18px;box-shadow:0 24px 64px -40px #20382c50}
body:not(.landing-page) main>form{max-width:500px}
body:not(.landing-page) h1{font-size:clamp(30px,4vw,38px);line-height:1.15;letter-spacing:-.045em;margin:16px 0}
body:not(.landing-page) form>p{font-size:14px;line-height:1.75}
body:not(.landing-page) .eyebrow{font-size:11px;font-weight:600;letter-spacing:.12em}
body:not(.landing-page) input:not([type=checkbox]):not([type=hidden]){border-radius:8px;min-height:48px;font-size:16px;background:#fafbf8;transition:border-color 160ms,box-shadow 160ms}
body:not(.landing-page) input:focus-visible{border-color:var(--green);box-shadow:0 0 0 4px #31613b12;outline:2px solid var(--green);outline-offset:2px}
body:not(.landing-page) button,body:not(.landing-page) .button{border-radius:8px;font-size:14px;font-weight:600;transition:background-color 160ms,box-shadow 160ms;line-height:1.5}
body:not(.landing-page) button:hover{background:#214931;box-shadow:0 4px 12px -6px #20382c70}
body:not(.landing-page) button[data-passkey="login"]:hover{background:#edf3e9;box-shadow:none}
body:not(.landing-page) main>form>button[type=submit]{width:100%;min-height:48px;margin-top:8px}
body:not(.landing-page) .note{font-size:12px;line-height:1.75}
body:not(.landing-page) .error{background:#fcf1ee;border-color:#e3bcb2}
body:not(.landing-page) .notice{background:#eff5ed;border-color:#d4e2ce}
body:not(.landing-page) .legal{padding:24px 0}
body:not(.landing-page)>footer{padding-top:24px;padding-bottom:24px}
#auth-status:empty{margin:0}
.skip-link{position:absolute;left:20px;top:-80px;z-index:10;padding:12px 20px;background:var(--ink);color:#fff;border-radius:6px}
.skip-link:focus{top:12px}
@media(max-width:600px){body:not(.landing-page)>header{padding-block:14px;gap:8px}body:not(.landing-page)>header>a:last-child:not(.brand){padding:8px 10px}body:not(.landing-page) main>form,body:not(.landing-page) .account{padding:26px 22px;margin:12px auto 36px;border-radius:12px}body:not(.landing-page)>main{padding-top:12px}body:not(.landing-page) .legal{padding:8px 0}}
.phone-approval .phone-owner{overflow-wrap:anywhere;font-weight:600;color:var(--green)}
.phone-approval .phone-cancel,.phone-approval .button{display:flex;justify-content:center;align-items:center;min-height:48px;margin-top:12px;text-decoration:none}
.phone-approval .phone-cancel{border:1px solid var(--line);border-radius:8px;font-weight:600}
.phone-approval .button{background:var(--green);color:white}
@media(max-width:420px){body.gateway-page:has(.phone-approval)>header .brand{font-size:20px}body.gateway-page:has(.phone-approval)>header>a:last-child:not(.brand){padding:7px 9px;font-size:12px}}
.domain-check{max-width:760px;margin:12px auto 36px}.domain-check h2{margin:12px 0}.domain-check form{margin:12px 0;max-width:none}.domain-check-options{display:grid;gap:12px;grid-template-columns:repeat(auto-fit,minmax(min(100%,240px),1fr))}.domain-check-options form{display:flex;flex-direction:column;align-items:flex-start;justify-content:space-between;gap:16px;padding:18px;margin:0;border:1px solid var(--line);border-radius:8px;background:white}.domain-check-options form p{margin:0}.domain-check button{max-width:100%}
@media(prefers-reduced-motion:reduce){body:not(.landing-page) input,body:not(.landing-page) button{transition:none}}

/* Gateway journeys share the managed workspace's working surfaces and compact navigation. */
body:is(.gateway-page,.gateway-workspace){--paper:#f5f6f1;--ink:#24382d;--muted:#54645a;--line:#d7dfd5;--green:#285b3c}
body:not(.landing-page)>.gateway-bar{max-width:none;margin:0;min-height:60px;padding:8px clamp(16px,3vw,44px);background:#fff;border-bottom:1px solid var(--line);box-sizing:border-box}
.gateway-bar .brand{font-size:24px;line-height:1.15;letter-spacing:-1.4px}
.gateway-bar nav{display:flex;align-items:center;gap:4px;min-width:0;flex-wrap:wrap}
.gateway-bar nav a{display:inline-flex;align-items:center;min-height:38px;padding:3px 13px;border-radius:8px;font-size:14px;font-weight:550;white-space:nowrap}
.gateway-bar nav a[aria-current]{background:#e3ede0;color:#1f5033;font-weight:700}
body.gateway-workspace>main{max-width:1240px;padding:24px clamp(16px,3vw,42px)}
body.gateway-page .account,body.gateway-page main>form,body.gateway-workspace .account,body.gateway-workspace main>form{border-radius:12px;box-shadow:0 2px 6px #20382c08;padding:clamp(24px,3vw,38px)}
body.gateway-workspace .account,body.gateway-workspace main>form{margin:12px 0 42px;max-width:640px}
body.gateway-workspace .onboarding h1,body.gateway-page main>form h1,body.gateway-workspace main>form h1{margin-top:0}
body.gateway-workspace .account-settings{max-width:850px}
.account-settings .session-actions,.account-settings>form{padding-block:18px;margin-block:0;border-top:1px solid var(--line);max-width:100%}
.account-settings h2{font-size:20px;line-height:1.25}
.account-tools{display:flex;gap:8px 16px;align-items:center;flex-wrap:wrap;border-block:1px solid var(--line);margin:18px 0;padding:8px 0}
.account-tools a{display:inline-flex;align-items:center;min-height:40px;text-decoration:underline;text-underline-offset:.2em}
.account-tools .account-close-link{color:#89382d}
body:not(.landing-page) .danger-button{background:#8b392f}
body:not(.landing-page) form button[value=deny]{background:#fff;color:var(--ink);border:1px solid var(--line)}
body:not(.landing-page) button:disabled{background:#e4e8e2;color:#576359;box-shadow:none;cursor:default}
body.gateway-workspace .import-start{max-width:920px;margin:12px 0 42px;padding:clamp(20px,3vw,36px);background:#fff;border:1px solid var(--line);border-radius:12px}
.import-start .import-options{margin:12px 0}.import-start summary{font-size:14px;font-weight:600}
.import-start form:has([data-import-preview][hidden]) [data-import-submit]{display:none}
body.gateway-page .legal,body.gateway-page .changelog{margin:clamp(12px,3vw,40px) auto;padding:clamp(20px,3.6vw,46px);background:#fff;border:1px solid var(--line);border-radius:12px}
body.gateway-page .legal h1,body.gateway-page .changelog h1{margin-top:0}
body.gateway-page .support h1{font-size:clamp(32px,6vw,46px);margin-bottom:16px}
body.gateway-page .support .lead{font-size:clamp(18px,3vw,21px);margin:0}
body.gateway-page .support details{margin:0;border-top:0}
.support summary{font-weight:600;padding-block:14px;color:var(--green)}
.support details p{margin:0 0 16px}
.support section{scroll-margin-top:24px}
body.gateway-page .legal h2{font-size:clamp(20px,2vw,26px);margin:28px 0 8px;line-height:1.25}
body.gateway-page .legal details{border-block:1px solid var(--line);margin-top:20px}
body.gateway-page .legal a,body.gateway-workspace .import-start form a{text-decoration:underline;text-underline-offset:.16em}
.gateway-workspace .admin{margin-top:0}
.gateway-workspace .admin .operator-nav{gap:4px;flex-wrap:wrap;border-bottom:1px solid var(--line);padding:0 0 12px;margin-bottom:20px}
.operator-nav a{display:inline-flex;align-items:center;min-height:38px;padding:1px 12px;font-size:14px;border-radius:8px}
.operator-nav a[aria-current]{background:#e3ede0;font-weight:700}
.gateway-workspace .admin details.surface{padding:8px 20px}
.gateway-workspace .admin details.surface>summary{font-size:16px;font-weight:650}
.gateway-workspace .admin .surface{margin:16px 0}
.gateway-workspace .admin .surface:has(table):not(:has(.scroll)){overflow:auto}
.gateway-workspace .admin .surface:has(table):not(:has(.scroll)) table{min-width:0}
@media(max-width:650px){
body:not(.landing-page)>.gateway-bar{padding:7px 16px;gap:6px 10px}.gateway-bar .brand{font-size:21px}.gateway-bar nav{gap:1px}.gateway-bar nav a{padding:3px 9px;min-height:40px;font-size:13px}
body.gateway-workspace>main,body.gateway-page>main{padding:14px 14px 24px}
body.gateway-page .account,body.gateway-page main>form,body.gateway-workspace .account,body.gateway-workspace main>form{margin:6px auto 24px;padding:22px 18px}
body.gateway-workspace .import-start,body.gateway-page .legal,body.gateway-page .changelog{margin:6px auto 24px;padding:20px 16px}
.gateway-workspace .admin .operator-nav{gap:0}.operator-nav a{font-size:13px;padding:2px 8px;min-height:42px}
body.gateway-workspace .admin table{font-size:13px}
.gateway-workspace .admin .surface{padding:16px}
}

.gateway-bar .gateway-mobile-menu{display:none}
@media(max-width:650px){
 body.gateway-workspace>.gateway-bar{display:flex;flex-flow:row nowrap;align-items:center;justify-content:space-between;min-height:56px;position:relative;z-index:3}
 .gateway-bar .gateway-desktop-nav{display:none}
 .gateway-bar .gateway-mobile-menu{display:block;position:relative;margin:0}
 .gateway-mobile-menu summary{list-style:none;cursor:pointer;border:1px solid var(--line);border-radius:6px;min-height:40px;padding:8px 12px;font-size:14px;font-weight:600}
 .gateway-mobile-menu summary::-webkit-details-marker{display:none}
 .gateway-mobile-menu[open] nav{position:absolute;right:0;top:100%;width:170px;display:grid;gap:2px;padding:4px;background:white;border:1px solid var(--line);border-radius:6px;box-shadow:0 4px 12px #18302019}
 .gateway-mobile-menu nav a{min-height:44px}
}

/* The light workspace and the public surfaces keep their existing defaults. */
:root[data-workspace-theme=dark]{color-scheme:dark;background:#141c17}
html[data-workspace-theme=dark] body.gateway-workspace{
  --paper:#141c17;--surface:#1c2720;--ink:#e7ede3;--muted:#a4b2a5;
  --line:#435447;--green:#9cddad;--control:#253329;--selected:#2a3b2e;--action:#337544;
}
html[data-workspace-theme=dark] .gateway-workspace :is(.gateway-bar,.gateway-mobile-menu[open] nav,main>form,.account,.import-start,.admin .summary,.admin .surface,#parkio-native){background:var(--surface)}
html[data-workspace-theme=dark] .gateway-workspace :is(input:not([type=hidden]),textarea,select){background:var(--control);color:var(--ink);border-color:var(--line)}
html[data-workspace-theme=dark] .gateway-workspace :is(input,textarea)::placeholder{color:var(--muted);opacity:1}
html[data-workspace-theme=dark] .gateway-workspace :is(button,.button,.domain-check .primary-link){background:var(--action);color:#fff}
html[data-workspace-theme=dark] .gateway-workspace :is(button,.button,.domain-check .primary-link):hover{background:#3a804c;color:#fff}
html[data-workspace-theme=dark] .gateway-workspace button[value=deny]{background:var(--control);color:var(--ink)}
html[data-workspace-theme=dark] .gateway-workspace .danger-button{background:#923f35}
html[data-workspace-theme=dark] .gateway-workspace button:disabled{background:var(--control);color:var(--muted)}
html[data-workspace-theme=dark] .gateway-workspace :is(.gateway-bar nav a,.operator-nav a,.check-nav a)[aria-current]{background:var(--selected);color:var(--green)}
html[data-workspace-theme=dark] .gateway-workspace :is(.notice,.admin .state){background:#243d2b;color:#bce4c3;border-color:#426749}
html[data-workspace-theme=dark] .gateway-workspace :is(.error,.admin .attention){background:#49372a;color:#ffdbab;border-color:#896b4a}
html[data-workspace-theme=dark] .gateway-workspace .admin .unknown{background:var(--control);color:var(--muted)}
html[data-workspace-theme=dark] .gateway-workspace .account-close-link{color:#ffb1a4}
html[data-workspace-theme=dark] .gateway-workspace .skip-link{background:var(--ink);color:var(--paper)}
`;
