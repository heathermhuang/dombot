import { Hono } from 'hono';
import { Accounts, type SessionUser } from './accounts';
import { readSessionCookie } from './account-session';
import { opaqueToken, tokenHash } from './crypto';
import { Passkeys } from './passkeys';
import { page } from './views';
import { escapeHtml } from '../shared/html-escape';

export type MobileOwner = Pick<SessionUser, 'id' | 'workspace_id' | 'email'> & {
  device: string;
};
type Approval = { summary: string; approved: number | null };

export function mobileApprovalRoutes() {
  const app = new Hono<{ Bindings: HostedEnv }>();
  app.on(['GET', 'POST'], '/confirm/:id', async (c) => {
    const id = c.req.param('id');
    if (!/^[a-f0-9]{64}$/.test(id)) return c.notFound();
    c.header('Referrer-Policy', 'no-referrer');
    c.header('X-Robots-Tag', 'noindex, nofollow');
    const db = c.env.CONTROL_DB;
    const session = readSessionCookie(c.req.raw);
    const user = await new Accounts(db, c.env.AUTH_PEPPER).session(session);
    const next = '/mobile/v1/confirm/' + id;
    if (!session || !user)
      return c.redirect('/login?next=' + encodeURIComponent(next), 303);
    const approval = await db
      .prepare(
        `SELECT a.summary,a.approved FROM mobile_change_approvals a
      JOIN mobile_devices d ON d.id=a.device
      JOIN sessions s ON s.token_hash=d.session_hash
      JOIN workspaces w ON w.id=a.workspace_id
      WHERE a.id=?1 AND a.user_id=?2 AND a.workspace_id=?3
      AND a.expires>?4 AND d.expires>?4 AND s.expires_at>?4 AND s.user_id=?2
      AND w.enabled=1 AND NOT EXISTS(SELECT 1 FROM closure_requests WHERE workspace_id=?3)`,
      )
      .bind(id, user.id, user.workspace_id, Date.now())
      .first<Approval>();
    if (!approval)
      return c.text(
        'This approval expired or belongs to another account.',
        403,
      );
    const posted = c.req.method === 'POST';
    if (posted && c.req.header('origin') !== c.env.CANONICAL_ORIGIN)
      return c.text('Invalid origin', 403);
    if (!(await new Passkeys(c.env).fresh(user)))
      return c.redirect(
        '/account/reauth?next=' + encodeURIComponent(next),
        303,
      );
    if (posted && !approval.approved) {
      await db
        .prepare(
          'UPDATE mobile_change_approvals SET approved=?1,approved_session=?3 WHERE id=?2 AND expires>?1 AND approved IS NULL',
        )
        .bind(Date.now(), id, await tokenHash(session))
        .run();
    }
    if (approval.approved || posted)
      return c.html(
        page(
          'Approved',
          '<section class="account"><h1>Change approved</h1><p>Return to Domains to apply the change.</p><a href="domains.domains.mobile://complete?approved=' +
            id +
            '">Return to Domains</a></section>',
        ),
      );
    return c.html(
      page(
        'Confirm change',
        '<form method="post" action="' +
          next +
          '"><h1>Confirm this change</h1><pre style="white-space:pre-wrap">' +
          escapeHtml(approval.summary) +
          '</pre><button>Approve change</button></form>',
      ),
    );
  });
  return app;
}

export async function prepareMobileChange(
  db: D1Database,
  owner: MobileOwner,
  scope: unknown,
  summary: string,
) {
  const id = opaqueToken();
  const now = Date.now();
  await db.batch([
    db
      .prepare('DELETE FROM mobile_change_approvals WHERE expires<=?')
      .bind(now),
    db
      .prepare(
        'INSERT INTO mobile_change_approvals (id,device,user_id,workspace_id,fingerprint,summary,expires) VALUES (?,?,?,?,?,?,?)',
      )
      .bind(
        id,
        owner.device,
        owner.id,
        owner.workspace_id,
        await tokenHash(JSON.stringify(scope)),
        summary,
        now + 300_000,
      ),
  ]);
  return { id, path: '/mobile/v1/confirm/' + id };
}

export async function consumeMobileChange(
  db: D1Database,
  owner: MobileOwner,
  id: string,
  scope: unknown,
) {
  const now = Date.now();
  return Boolean(
    await db
      .prepare(
        `DELETE FROM mobile_change_approvals WHERE id=?1 AND device=?2 AND user_id=?3
    AND workspace_id=?4 AND fingerprint=?5 AND expires>?6 AND approved<=?6
    AND EXISTS(SELECT 1 FROM sessions p WHERE p.token_hash=approved_session AND p.user_id=?3
      AND p.expires_at>?6 AND p.authenticated_at>?6-300000
      AND (p.auth_method='passkey' OR NOT EXISTS(SELECT 1 FROM passkeys WHERE user_id=?3)))
    AND EXISTS(SELECT 1 FROM mobile_devices d JOIN sessions s ON s.token_hash=d.session_hash
      JOIN workspaces w ON w.id=?4 WHERE d.id=?2 AND d.expires>?6 AND s.expires_at>?6
      AND s.user_id=?3 AND w.enabled=1 AND NOT EXISTS(SELECT 1 FROM closure_requests WHERE workspace_id=?4))
    RETURNING id`,
      )
      .bind(
        id,
        owner.device,
        owner.id,
        owner.workspace_id,
        await tokenHash(JSON.stringify(scope)),
        now,
      )
      .first(),
  );
}
