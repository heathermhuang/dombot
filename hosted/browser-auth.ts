import { approveTransaction } from './browser-transaction';
import {
  startRegistration,
  startAuthentication,
  browserSupportsWebAuthn,
} from '@simplewebauthn/browser';
const status = document.getElementById('auth-status');
const say = (value: string) => {
  if (status) status.textContent = value;
};
async function post(path: string, body: unknown) {
  const response = await fetch(path, {
    method: 'POST',
    credentials: 'same-origin',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (!response.ok) {
    if (data.reauth) location.assign(data.reauth);
    throw new Error(
      data.error ?? 'Could not complete this request. Try again.',
    );
  }
  return data;
}

// A second native navigation can cancel the successful response before its
// session cookie arrives, leaving a consumed proof and a misleading code error.
// Do not fetch/replay authentication here: keep the first native POST intact.
for (const form of document.querySelectorAll<HTMLFormElement>(
  'form[action="/auth/email/request"], form[action="/auth/email/confirm"]',
)) {
  const button = form.querySelector<HTMLButtonElement>('button[type="submit"]');
  if (!button) continue;
  const label = button.textContent;
  const originallyDisabled = button.disabled;
  form.addEventListener('submit', (event) => {
    if (event.defaultPrevented) return;
    if (form.dataset.authSubmitting === 'true') {
      event.preventDefault();
      return;
    }
    form.dataset.authSubmitting = 'true';
    form.setAttribute('aria-busy', 'true');
    button.disabled = true;
    button.textContent =
      form.getAttribute('action') === '/auth/email/request'
        ? 'Sending email…'
        : 'Confirming…';
  });
  window.addEventListener('pageshow', (event) => {
    if (!event.persisted) return;
    delete form.dataset.authSubmitting;
    form.removeAttribute('aria-busy');
    button.disabled = originallyDisabled;
    button.textContent = label;
  });
}

for (const form of document.querySelectorAll<HTMLFormElement>(
  'form[data-rename-passkey]',
))
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    const button = form.querySelector<HTMLButtonElement>(
      'button[type="submit"]',
    )!;
    if (button.disabled) return;
    button.disabled = true;
    const feedback = form.querySelector<HTMLElement>('[data-name-status]')!;
    feedback.hidden = false;
    feedback.textContent = 'Saving name…';
    try {
      const name = new FormData(form).get('name');
      await post('/auth/passkeys/rename', {
        id: form.dataset.renamePasskey,
        name,
      });
      location.reload();
    } catch (error) {
      feedback.textContent =
        error instanceof Error
          ? error.message
          : 'Could not save this passkey name. Try again.';
      button.disabled = false;
    }
  });

for (const button of document.querySelectorAll<HTMLButtonElement>(
  '[data-passkey]',
)) {
  if (!browserSupportsWebAuthn()) {
    button.hidden = true;
    continue;
  }
  button.addEventListener('click', async () => {
    button.disabled = true;
    say('Follow your browser’s passkey prompt.');
    try {
      const kind = button.dataset.passkey;
      const next = document.querySelector<HTMLInputElement>(
        '#auth-next, input[name="next"]',
      )?.value;
      const challenge = await post('/auth/passkeys/options', { kind, next });
      const response =
        kind === 'register'
          ? await startRegistration({ optionsJSON: challenge.options })
          : await startAuthentication({ optionsJSON: challenge.options });
      const result = await post('/auth/passkeys/verify', {
        id: challenge.id,
        response,
      });
      // The server binds and validates the destination when issuing the
      // challenge. Never navigate directly to text read from the page.
      location.assign(result.next);
    } catch {
      say(
        'Passkey confirmation was not completed. Try again, or use email to sign in. Existing passkeys are still required for sensitive actions.',
      );
      button.disabled = false;
    }
  });
}
for (const button of document.querySelectorAll<HTMLButtonElement>(
  '[data-remove-passkey]',
))
  button.addEventListener('click', async () => {
    if (
      !confirm(
        `Remove ${button.dataset.passkeyName ?? 'this passkey'}? Other browsers will be signed out. Keep another working passkey for sensitive actions. Removing your last passkey restores email/password access to those actions.`,
      )
    )
      return;
    try {
      button.disabled = true;
      await post('/auth/passkeys/remove', { id: button.dataset.removePasskey });
      location.reload();
    } catch {
      say(
        'Passkey removal needs a fresh passkey confirmation. Please confirm your identity and try again.',
      );
      button.disabled = false;
    }
  });
// The unchanged upstream renderer receives a clear step-up response from the
// gateway. Redirect for authentication; do not replay a registrar write/export.
if (/^\/w\/[a-f0-9-]{36}\//.test(location.pathname)) {
  const original = window.fetch.bind(window);
  window.fetch = async (...args: Parameters<typeof fetch>) => {
    const response = await original(...args);
    const url = new URL(
      args[0] instanceof Request ? args[0].url : String(args[0]),
      location.href,
    );
    if (
      url.origin === location.origin &&
      url.pathname.startsWith('/w/') &&
      !url.pathname.endsWith('/api/getBulkJob') &&
      response.status === 428
    ) {
      try {
        const data = await response.clone().json();
        if (
          data.transaction &&
          args[1]?.method === 'POST' &&
          typeof args[1].body === 'string'
        ) {
          const init = { ...args[1], headers: new Headers(args[1].headers) };
          if (!(await approveTransaction(data.transaction, original)))
            return Response.json(
              { error: 'Action cancelled.' },
              { status: 403 },
            );
          init.headers.set('X-Owner-Transaction', data.transaction.id);
          // Only an explicit 428 proposal can reach here. Dispatch once with
          // the identical URL and serialized body, never retry an exception.
          return original(url.href, init);
        }
        if (data.error === 'Confirm your identity before continuing.')
          location.assign(
            '/account/reauth?next=' +
              encodeURIComponent(location.pathname + location.search),
          );
      } catch {
        /* Original response still reaches its caller. */
      }
    }
    return response;
  };
}

// Native setup pages use the same one-shot fetch approval as the SPA. The
// server also checks the fixed scope and the original checkbox on each POST.
for (const form of document.querySelectorAll<HTMLFormElement>(
  'form[data-owner-transaction]',
)) {
  const target = new URL(form.action);
  if (
    target.origin !== location.origin ||
    target.pathname !== location.pathname ||
    !/^\/w\/[a-f0-9-]{36}\/sales\/lander\/dns-setup$/.test(target.pathname)
  )
    continue;
  const button = form.querySelector('button');
  const status = form.querySelector<HTMLElement>('[role=status]');
  if (!button || !status) continue;
  form.addEventListener('submit', async (event) => {
    event.preventDefault();
    if (button.disabled || !form.reportValidity()) return;
    button.disabled = true;
    const fields = new URLSearchParams();
    for (const [name, value] of new FormData(form))
      if (typeof value === 'string') fields.append(name, value);
    status.textContent = 'Waiting for approval…';
    try {
      const response = await window.fetch(target.href, {
        method: 'POST',
        credentials: 'same-origin',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: fields.toString(),
      });
      if (!response.headers.get('content-type')?.includes('text/html')) {
        const error = await response.json();
        status.textContent =
          error.error ?? 'No change confirmed. Check the setup status.';
        if (response.status === 403 || response.status === 428)
          button.disabled = false;
        return;
      }
      const result = new DOMParser().parseFromString(
        await response.text(),
        'text/html',
      );
      const section = result.querySelector('section.account');
      if (!section) throw Error('No receipt');
      // Copy only text, never script or markup from a returned document.
      status.textContent = Array.from(
        section.querySelectorAll('h1,p'),
        (el) => el.textContent,
      ).join(' ');
    } catch {
      status.textContent =
        'Setup status unknown. Reload to check before trying again.';
    }
  });
  status.textContent = '';
  button.disabled = false;
}
for (const time of document.querySelectorAll<HTMLTimeElement>(
  'time[data-local-time]',
)) {
  const date = new Date(time.dateTime);
  if (Number.isFinite(date.getTime()))
    time.textContent = date.toLocaleString(undefined, {
      dateStyle: 'medium',
      timeStyle: 'short',
    });
}
