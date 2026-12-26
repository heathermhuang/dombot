import { escapeHtml as e } from '../shared/html-escape';
import { withAuthScript } from './auth-views';
import { page } from './views';

const idPattern = /^\/oauth\/consent\?id=([a-f0-9]{64})$/;
export function mobileAskState(
  env: HostedEnv,
  request: {
    scope: string;
    redirect_uri: string;
    state: string | null;
    resource: string;
  },
) {
  const base = env.CANONICAL_ORIGIN;
  return env.MOBILE_ENABLED === 'true' &&
    request.redirect_uri === base + '/mobile/v1/mcp-return' &&
    request.resource === base + '/mcp' &&
    request.scope === 'portfolio:read' &&
    request.state &&
    /^[a-f0-9]{64}$/.test(request.state)
    ? request.state
    : null;
}

// Choose the mobile presentation only for a pending read-only request with
// the fixed native return address. This is not a grant or an identity check.
export async function pendingAsk(env: HostedEnv, next: string) {
  const match = idPattern.exec(next);
  if (!match || env.MOBILE_ENABLED !== 'true') return null;
  const row = await env.CONTROL_DB.prepare(
    'SELECT scope,redirect_uri,state,resource FROM mcp_authorizations WHERE id=? AND expires_at>? AND consumed_at IS NULL AND code_hash IS NULL',
  )
    .bind(match[1], Date.now())
    .first<{
      scope: string;
      redirect_uri: string;
      state: string | null;
      resource: string;
    }>();
  return row ? mobileAskState(env, row) : null;
}

function returnLink(state: string) {
  return '/mobile/v1/mcp-return?error=access_denied&amp;state=' + e(state);
}
const cancel = (state: string) =>
  `<a class="phone-cancel" href="${returnLink(state)}">Cancel and return to Domains</a>`;
export function askConfirmation(
  next: string,
  state: string,
  owner?: { email: string; passkey: boolean; password: boolean },
) {
  const path = e(next);
  const passkey = `<button type="button" data-passkey="${owner ? 'reauth' : 'login'}">Use a passkey</button><p id="auth-status" role="status" aria-live="polite"></p>`;
  const password = owner?.password
    ? `<details><summary>Use your password</summary><form action="/auth/password/confirm" method="post"><input type="hidden" name="next" value="${path}"><label>Password<input name="password" type="password" autocomplete="current-password" required maxlength="256"></label><button type="submit">Confirm and continue</button></form></details>`
    : '';
  const email = `<form action="/auth/email/request" method="post"><input type="hidden" name="next" value="${path}">${owner ? '<input type="hidden" name="intent" value="reauth">' : '<label>Email<input name="email" type="email" autocomplete="email" autocapitalize="none" required maxlength="254"></label>'}<button type="submit">Send a six-digit code</button></form>`;
  const methods = owner?.passkey
    ? passkey
    : email +
      (owner
        ? password
        : `<details><summary>Other ways to sign in</summary>${passkey}<p><a href="/login/password?next=${encodeURIComponent(next)}">Use your password</a></p></details>`);
  return withAuthScript(
    page(
      'Connect Ask',
      `<section class="account phone-approval"><h1>Connect Ask</h1><p>${owner ? 'Confirm your identity for <strong class="phone-owner">' + e(owner.email) + '</strong>.' : 'Use the same account you use in the Domains app.'} You’ll review read-only access next.</p><input type="hidden" id="auth-next" value="${path}">${methods}${cancel(state)}</section>`,
    ),
  );
}
export function askCode(id: string, next: string, state: string, error = '') {
  return withAuthScript(
    page(
      'Confirm Ask',
      `<form class="phone-approval" action="/auth/email/confirm" method="post"><h1>Enter your code</h1><p>Use the six-digit code from your email here. Keep this window open so you can return to Domains.</p>${error ? '<p role="alert">' + e(error) + '</p>' : ''}<input type="hidden" name="id" value="${e(id)}"><input type="hidden" name="next" value="${e(next)}"><label>Six-digit code<input name="code" inputmode="numeric" autocomplete="one-time-code" maxlength="12" minlength="6" required></label><button type="submit">Continue to Ask</button><p><a href="/auth/email/retry?next=${encodeURIComponent(next)}">Request a new code</a></p>${cancel(state)}</form>`,
    ),
  );
}
export function askConsent(email: string, id: string, csrf: string) {
  return page(
    'Allow Ask',
    `<form class="phone-approval" action="/oauth/consent" method="post"><h1>Allow Ask to read your portfolio?</h1><p class="phone-owner">${e(email)}</p><p>Ask can read your saved domains and renewals for 30 days. It cannot make changes or purchases.</p><p>Cloudflare AI can interpret your question and earlier filters. Portfolio records stay out of the prompt.</p><input type="hidden" name="id" value="${e(id)}"><input type="hidden" name="csrf" value="${e(csrf)}"><button type="submit" name="decision" value="approve">Allow and return to Domains</button><button type="submit" class="phone-cancel" name="decision" value="deny">Cancel</button></form>`,
  );
}
export function askDisabled(state: string, next: string) {
  return page(
    'Ask access',
    `<section class="account phone-approval"><h1>Enable portfolio access</h1><p>Ask needs read-only access. Turn on MCP in your portfolio settings, then come back here to continue.</p><a class="button" href="${e(next)}">Check again</a>${cancel(state)}</section>`,
  );
}
