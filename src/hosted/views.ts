import { workspaceThemeIntegrity, workspaceThemePath } from './workspace-theme';
import { landingContent, landingHeader, landingStyles } from './landing';
import { brandFontPath } from '../shared/brand-font';
import { softwareCredit } from './attribution';
import { accountStyles } from './account-styles';
import { escapeHtml as e } from '../shared/html-escape';

type WorkspaceArea =
  'domains' | 'setup' | 'account' | 'readiness' | 'operations';
type WorkspaceNavigation = { id: string; active: WorkspaceArea };

function workspaceHeader({ id, active }: WorkspaceNavigation) {
  const domains = id ? '/w/' + encodeURIComponent(id) + '/#/' : '/app';
  const links = [
    {
      href: domains,
      label: 'Domains',
      selected: active === 'domains' || active === 'setup',
    },
    ...(active === 'readiness'
      ? [
          {
            href: '/account/readiness/digest',
            label: 'AI and DNS',
            selected: true,
          },
        ]
      : []),
    { href: '/account', label: 'Account', selected: active === 'account' },
    ...(active === 'operations'
      ? [{ href: '/admin', label: 'Operations', selected: true }]
      : []),
  ];
  const navigation = links
    .map(
      (link) =>
        `<a href="${link.href}"${link.selected ? ' aria-current="location"' : ''}>${link.label}</a>`,
    )
    .join('');
  return `<header class="gateway-bar"><a class="brand" href="/app" aria-label="domains.domains">domains<span class="brand-dot">.</span>domains</a><nav class="gateway-desktop-nav" aria-label="Portfolio navigation">${navigation}</nav><details class="gateway-mobile-menu"><summary>Menu</summary><nav aria-label="Portfolio navigation">${navigation}</nav></details></header>`;
}

export function workspacePage(
  title: string,
  content: string,
  workspaceId: string,
  active: WorkspaceArea,
) {
  return page(title, content, undefined, undefined, undefined, {
    id: workspaceId,
    active,
  });
}

export function page(
  title: string,
  content: string,
  canonical?: string,
  headerLink: { href: string; label: string } = {
    href: 'mailto:domains@domains.domains',
    label: 'Contact support',
  },
  marketing?: { summit?: boolean; registrationOpen?: boolean },
  workspace?: WorkspaceNavigation,
): string {
  const landing = Boolean(canonical || marketing?.summit);
  const description = canonical
    ? 'Bring domains from supported registrars into one portfolio. Ask your AI about renewals, publish selected listings, and check what a buyer can see.'
    : marketing?.summit
      ? 'Check what buyers can find about a domain you brought to Domain Summit Asia in Bangkok. See the Summit offer and claim dates.'
      : undefined;
  const pageTitle =
    e(title) + (landing ? ' · Domains.Domains' : ' · domains.domains');
  return `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${pageTitle}</title>${workspace ? `<script src="${workspaceThemePath}" integrity="${workspaceThemeIntegrity}"></script>` : ''}${description ? `<meta name="description" content="${e(description)}"><meta property="og:title" content="${pageTitle}"><meta property="og:description" content="${e(description)}">` : ''}${canonical ? `<link rel="canonical" href="${e(canonical)}"><meta property="og:url" content="${e(canonical)}">` : ''}<style>
  @font-face{font-family:Archivo;font-style:normal;font-weight:400 800;font-display:swap;src:url("${brandFontPath}") format("woff2")}
  :root{color-scheme:light;--ink:#21342a;--muted:#57665d;--line:#dce3db;--paper:#f7f9f5;--green:#31613b}*{box-sizing:border-box}body{margin:0;background:var(--paper);color:var(--ink);font:16px/1.6 Archivo,-apple-system,BlinkMacSystemFont,"Segoe UI",sans-serif}header,main,footer{max-width:1100px;margin:auto;padding:24px 28px}header{display:flex;justify-content:space-between;border-bottom:1px solid var(--line);gap:20px}a{color:var(--green);text-decoration:none}a:hover{text-decoration:underline}.brand{display:inline-flex;align-items:center;gap:0}.brand-dot{color:#ae3b16}.brand{font-size:27px;letter-spacing:-1.65px;font-weight:700;color:var(--ink);min-height:44px}h1{font-size:clamp(38px,7vw,76px);line-height:1.05;letter-spacing:-.045em;margin:24px 0;max-width:850px}p{max-width:660px;color:var(--muted)}.hero{padding:64px 0}.eyebrow{font-size:12px;text-transform:uppercase;letter-spacing:.16em;color:var(--green)}.lead{font-size:21px}.button,button{display:inline-block;background:var(--green);color:#fff;padding:12px 22px;border:0;border-radius:7px;font:inherit;cursor:pointer}.steps{display:grid;grid-template-columns:repeat(3,1fr);gap:32px;border-top:1px solid var(--line);padding:30px 0}.steps span{font-size:12px;color:var(--green)}h2{font-size:22px;letter-spacing:-.03em}form{max-width:440px;margin:40px auto 80px}form h1,.account h1{font-size:38px}.account{max-width:560px;margin:40px auto 64px}.account form{margin:28px 0;max-width:none}.passkey-row{padding:16px 0;border-bottom:1px solid var(--line)}.passkey-row h3{font-size:16px;margin:0 0 6px}.passkey-row p{font-size:14px;margin:6px 0 12px}.passkey-row .passkey-name-form{margin:12px 0 16px;display:flex;flex-wrap:wrap;align-items:flex-end;gap:12px}.passkey-name-form label{flex:1 1 180px;margin:0}.passkey-row button{max-width:100%;overflow-wrap:anywhere;text-align:left}summary{cursor:pointer;min-height:44px;padding:10px 0}summary:focus-visible{outline:3px solid var(--green);outline-offset:3px}.session-actions{border-top:1px solid var(--line);padding-top:24px}.notice{padding:12px;border:1px solid var(--line);border-radius:6px;background:#edf3e9}input,button{min-height:44px}header{flex-wrap:wrap}main{overflow-wrap:anywhere}label{display:block;margin:18px 0;font-size:14px;font-weight:600}input{display:block;width:100%;padding:12px;margin-top:6px;border:1px solid var(--line);border-radius:6px;font:inherit;background:#fff;color:var(--ink)}input:focus-visible,a:focus-visible,button:focus-visible{outline:3px solid var(--green);outline-offset:3px}.error{padding:12px;border:1px solid #be6f60;border-radius:6px;color:#7c3123}.note{font-size:13px}footer{border-top:1px solid var(--line);font-size:13px;color:var(--muted)}@media(max-width:600px){.hero{padding:36px 0}.steps{grid-template-columns:1fr;gap:10px}header,main,footer{padding-left:20px;padding-right:20px}}
  .mobile-downloads{display:flex;flex-wrap:wrap;align-items:center;gap:0 11px;padding-left:11px;margin-block:6px}
  .mobile-downloads a{display:inline-flex;align-items:center;min-height:44px}
  .mobile-downloads a:first-child{margin-left:-11px}
  .ios-status{display:inline-block;color:var(--muted);font-size:14px;font-weight:550;white-space:nowrap}
  .mobile-downloads img{display:block}
  ${accountStyles}
  ${landing ? landingStyles : ''}
  .legal{max-width:740px;margin:40px auto 80px}.legal h1{font-size:48px}.legal p{max-width:none}.check{display:flex;align-items:flex-start;gap:10px}.check input{width:18px;min-height:18px;flex-shrink:0;margin-top:4px}.site-footer{display:flex;align-items:flex-start;flex-wrap:wrap;gap:20px 36px}.site-footer .software-credit{flex:1 1 440px;max-width:720px;margin:0;font-size:12px;line-height:1.7}.site-footer nav{display:flex;flex-wrap:wrap;gap:10px 18px;align-items:center;font-size:12px}.site-footer a{color:var(--green)}.collection-link{margin:0 40px 28px;font-size:13px}@media(max-width:600px){.site-footer{gap:18px}.collection-link{margin-left:22px;margin-right:22px}}
  </style></head><body id="top"${landing ? ` class="landing-page${marketing?.summit ? ' summit-page' : ''}"` : workspace ? ' class="gateway-workspace"' : ' class="gateway-page"'}><a class="skip-link" href="#main-content">Skip to content</a>${landing ? landingHeader(!!marketing?.summit, !!marketing?.registrationOpen) : workspace ? workspaceHeader(workspace) : `<header class="gateway-bar"><a class="brand" href="/" aria-label="domains.domains" title="Domains.Domains home">domains<span class="brand-dot">.</span>domains</a>${headerLink.href === '/' ? '' : `<a href="${e(headerLink.href)}">${e(headerLink.label)}</a>`}</header>`}<main id="main-content">${content}</main><footer class="${landing ? 'container site-footer' : 'site-footer'}">${softwareCredit}<nav aria-label="Footer">${workspace ? '' : '<a href="/#mobile">Get the mobile app</a>'}${canonical ? '<a href="https://demo.dombot.ai/" target="_blank" rel="noopener noreferrer">Product demo ↗</a>' : ''}<a href="/changelog">Changelog</a><a href="/source">SaaS source · AGPL</a><a href="/terms">Terms</a><a href="/privacy">Privacy</a><a href="/support">Support</a></nav></footer></body></html>`;
}
export const home = (
  hasPortfolio = false,
  registrationOpen = false,
  agentCatalog = false,
  managed: number | null = null,
  apple = false,
) =>
  page(
    'Domain portfolios, renewals and seller pages',
    landingContent(
      hasPortfolio,
      registrationOpen,
      agentCatalog,
      managed,
      apple,
    ),
    'https://domains.domains/',
    undefined,
    { registrationOpen },
  );

export function hostedSecurity(): string {
  return page(
    'Hosted security',
    `<section class="legal"><p class="eyebrow">Hosted security</p>
      <h1>Inside your private workspace.</h1>
      <p class="lead">Your portfolio has its own database and encryption keys. You choose which domains appear in your public portfolio.</p>
      <h2>Credentials and keys</h2>
      <p>Stored registrar and marketplace API credentials are encrypted at rest. Domains.Domains operates the hosted service and manages the encryption keys.</p>
      <h2>Private access</h2>
      <p>The gateway checks access before forwarding private requests to your workspace. Each provisioned workspace runs in its own Cloudflare Worker with its own database.</p>
      <h2>What visitors can see</h2>
      <p>Connecting a registrar brings its domains into your private portfolio. You can select domains to share and preview your public portfolio before publishing.</p>
      <details><summary>How workspaces run on Cloudflare</summary><p>New workspaces use Workers for Platforms. Earlier workspaces use dedicated Workers connected to the gateway through service bindings.</p></details>
      <p><a href="/">Back to Domains.Domains</a></p></section>`,
    undefined,
    { href: '/privacy', label: 'Privacy policy' },
  );
}

export function accountForm(
  kind: 'login' | 'join',
  error = '',
  code = '',
  next = '/app',
  options: { email?: string; notice?: string } = {},
): string {
  return page(
    kind === 'join' ? 'Create your account' : 'Welcome back',
    `<form action="/session/${kind}" method="post"><h1>${kind === 'join' ? 'Accept your invitation.' : 'Sign in with your password.'}</h1><p>${kind === 'join' ? 'Use the email address on your invitation. Your free portfolio starts private. No subscription fee or credit card required. Registrar charges are separate.' : 'Sign in to your domain portfolio.'}</p>${options.notice ? `<p role="status" class="notice">${e(options.notice)}</p>` : ''}${error ? `<p role="alert" class="error">${e(error)}</p>` : ''}<input type="hidden" name="next" value="${e(next)}">${kind === 'join' ? `<input type="hidden" name="code" value="${e(code)}">` : ''}<label>Email<input type="email" name="email" autocomplete="username" autocapitalize="none" spellcheck="false" value="${e(options.email ?? '')}" required maxlength="254"></label><label>Password<input type="password" name="password" autocomplete="${kind === 'join' ? 'new-password' : 'current-password'}" required minlength="12" maxlength="256"></label><button type="submit">${kind === 'join' ? 'Create account' : 'Sign in'}</button><p class="note"><a href="/login${next === '/app' ? '' : '?next=' + encodeURIComponent(next)}">Sign in with email instead</a> · <a href="/recover">Reset a password</a></p><p class="note">Free early access. Need access help? <a href="mailto:domains@domains.domains?subject=Account%20recovery">Contact support for account recovery</a>. Never email your password, API keys, or backup.</p></form>`,
  );
}

export function accountSecurity(
  user: {
    email: string;
    label: string;
    workspace_id?: string;
  },
  error = '',
  options: {
    password?: boolean;
    passkeys?: string;
    links?: { href: string; label: string }[];
  } = {},
): string {
  const passwordForm = `<form action="/account/password" method="post"><h2>Change your password</h2><p class="note" id="password-help">Use at least 12 characters. Changing your password signs out every browser session, including this one.</p>${error ? `<p role="alert" class="error">${e(error)}</p>` : ''}<label>Current password<input name="oldPassword" type="password" autocomplete="current-password" required maxlength="256"></label><label>New password<input name="newPassword" type="password" autocomplete="new-password" aria-describedby="password-help" required minlength="12" maxlength="256"></label><button type="submit">Change password</button></form>`;
  return workspacePage(
    'Account security',
    `<section class="account account-settings"><h1>Account security</h1><p>Signed in as <strong>${e(user.email)}</strong><br>Portfolio: <strong>${e(user.label)}</strong></p>${options.password === false ? '<p>You sign in with email or a passkey.</p>' : passwordForm}${options.passkeys ?? ''}<section class="session-actions" aria-labelledby="sessions-heading"><h2 id="sessions-heading">Browser sessions</h2><p>Sign out here when using a shared device. Sign out all browsers if you no longer trust a device; you will need to sign in again here too.</p><form action="/session/logout" method="post"><button type="submit">Sign out this browser</button></form><form action="/account/sessions/logout" method="post"><button type="submit">Sign out all browsers</button></form><p class="note">Paired AI assistants stay connected. Review or revoke their access separately in your portfolio’s MCP settings.</p></section><nav class="account-tools" aria-label="Account actions">${(options.links ?? []).map((link) => `<a href="${e(link.href)}">${e(link.label)}</a>`).join('')}<a class="account-close-link" href="/account/close">Close your account</a></nav><p class="note">Need access help? <a href="mailto:domains@domains.domains?subject=Account%20recovery">Contact support for account recovery</a>. Never email your password, API keys, or backup.</p></section>`,
    user.workspace_id ?? '',
    'account',
  );
}

export function recoveryForm(code: string, error = ''): string {
  if (!/^[a-f0-9]{64}$/.test(code))
    return page(
      'Account recovery',
      `<section class="account"><h1>Recover your account.</h1>${error ? `<p class="error" role="alert">${e(error)}</p>` : ''}<p>Contact support from your established contact channel. After verifying your identity, the operator will issue a recovery link that expires in 15 minutes. A link can be used once.</p><p><a class="button" href="mailto:domains@domains.domains?subject=Account%20recovery">Contact support</a></p><p>Email: domains@domains.domains</p><p>Never send your password, API keys, or backup.</p><p><a href="/login">Back to sign in</a></p></section>`,
    );
  return page(
    'Set a new password',
    `<form action="/recover" method="post"><h1>Set a new password.</h1>${error ? `<p class="error" role="alert">${e(error)}</p>` : ''}<p>This link can be used once. Recovering your password signs out every browser session and disconnects AI assistants connected through the shared MCP URL. Pending shared MCP connections are canceled. Review workspace-specific agent connections separately in MCP settings.</p><input type="hidden" name="code" value="${e(code)}"><label>New password<input name="password" type="password" autocomplete="new-password" required minlength="12" maxlength="256"></label><label>Confirm new password<input name="confirm" type="password" autocomplete="new-password" required minlength="12" maxlength="256"></label><button type="submit">Update password</button></form>`,
  );
}
