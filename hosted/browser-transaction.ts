import { startAuthentication } from '@simplewebauthn/browser';

interface Proposal {
  id: string;
  summary: string;
  passkey: boolean;
  password: boolean;
}

let active = false;

/** Keep the original request in its originating tab. No local storage, URL,
 * background retries or automatic replays after an uncertain dispatch. */
export async function approveTransaction(
  proposal: Proposal,
  send: typeof fetch,
): Promise<boolean> {
  if (
    active ||
    !/^[a-f0-9]{64}$/.test(proposal.id) ||
    typeof proposal.summary !== 'string'
  )
    return false;
  active = true;
  const dialog = document.createElement('dialog');
  dialog.setAttribute('aria-labelledby', 'dd-approval-title');
  dialog.style.cssText =
    'margin:auto;padding:24px;width:min(92vw,30rem);max-height:90dvh;overflow:auto;border-radius:14px;background:Canvas;color:CanvasText;box-shadow:0 8px 50px #0005;border:1px solid #9996;pointer-events:auto;font:16px/1.5 system-ui';
  const title = document.createElement('h2');
  title.id = 'dd-approval-title';
  title.textContent = 'Approve this action?';
  title.style.cssText = 'font-size:1.25rem;font-weight:600';
  const summary = document.createElement('pre');
  summary.style.cssText =
    'margin:12px 0;padding:10px;background:#8881;white-space:pre-wrap;overflow-wrap:anywhere;max-height:38vh;overflow:auto;font:14px/1.5 system-ui';
  summary.textContent = proposal.summary;
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  status.textContent =
    'This confirmation applies once and expires in five minutes.';
  const input = document.createElement('input');
  input.type = 'password';
  input.placeholder = 'Account password';
  input.autocomplete = 'current-password';
  input.setAttribute('aria-label', 'Account password');
  input.hidden = !proposal.password;
  input.style.cssText =
    'margin-top:12px;width:100%;border:1px solid #999;border-radius:6px;padding:8px';
  const actions = document.createElement('div');
  actions.style.cssText = 'display:flex;flex-wrap:wrap;gap:8px;margin-top:16px';
  function button(label: string) {
    const b = document.createElement('button');
    b.type = 'button';
    b.textContent = label;
    b.style.cssText =
      'border-radius:6px;padding:8px 12px;border:1px solid #999;cursor:pointer';
    actions.append(b);
    return b;
  }
  const cancel = button('Cancel');
  const email = button('Send email code');
  email.hidden = proposal.passkey;
  const confirm = button(
    proposal.passkey ? 'Approve with passkey' : 'Approve once',
  );
  confirm.hidden = !proposal.passkey && !proposal.password;
  confirm.style.background = '#1655ba';
  confirm.style.color = 'white';
  dialog.append(title, summary, status, input, actions);
  (document.activeElement?.closest('[role=dialog]') ?? document.body).append(
    dialog,
  );
  let challenge: string | undefined;
  async function post(action: string, body: unknown) {
    const response = await send(
      '/account/transactions/' + proposal.id + '/' + action,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(body),
      },
    );
    if (!response.ok) throw Error('Confirmation unavailable');
    return response.json();
  }
  try {
    return await new Promise<boolean>((resolve) => {
      const done = (approved: boolean) => {
        dialog.close();
        resolve(approved);
      };
      cancel.onclick = () => done(false);
      dialog.oncancel = (event) => {
        event.preventDefault();
        done(false);
      };
      const work = async (action: () => Promise<void>) => {
        if (confirm.disabled) return;
        email.disabled = confirm.disabled = true;
        try {
          await action();
        } catch {
          status.textContent =
            'Could not confirm this action. Check your details or cancel and start again.';
        } finally {
          email.disabled = confirm.disabled = false;
        }
      };
      email.onclick = () =>
        void work(async () => {
          challenge = (await post('challenge', { method: 'email' })).id;
          status.textContent =
            'Enter the six-digit email code here. Keep this tab open.';
          input.value = '';
          input.hidden = false;
          input.type = 'text';
          input.inputMode = 'numeric';
          input.autocomplete = 'one-time-code';
          input.placeholder = 'Six-digit code';
          input.setAttribute('aria-label', 'Six-digit code');
          input.focus();
          confirm.hidden = false;
          email.hidden = true;
        });
      confirm.onclick = () =>
        void work(async () => {
          let proof;
          if (proposal.passkey) {
            const { options, id } = await post('challenge', {
              method: 'passkey',
            });
            const response = await startAuthentication({
              optionsJSON: options,
            });
            if (!dialog.open) return;
            proof = { method: 'passkey', id, response };
          } else
            proof = challenge
              ? { method: 'email', id: challenge, code: input.value.trim() }
              : { method: 'password', password: input.value };
          const approved = await post('approve', proof);
          if (approved.approved !== true) throw Error('Not approved');
          done(true);
        });
      dialog.showModal();
    });
  } finally {
    input.value = '';
    dialog.remove();
    active = false;
  }
}
