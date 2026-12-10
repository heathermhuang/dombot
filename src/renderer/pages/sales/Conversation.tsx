import BuyerIdentity from './BuyerIdentity';
import { useEffect, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import type { SalesThread } from '../../../shared/sales-api';
import {
  salesRequest,
  useSalesData,
  useSalesAction,
  downloadSales,
} from '../../lib/sales-client';
import {
  SalesFeedback,
  Field,
  salePriceLabel,
  saleModeLabel,
  conversationStatusLabel,
} from './shared';

import { useInquiryDraft } from '../../lib/sales-drafts';
import { localDateTime, type ComposeMode } from '../../lib/inquiry-draft';

const deliveryLabel: Record<string, string> = {
  queued: 'Saved · queued for email',
  leased: 'Sending',
  accepted: 'Accepted by email service',
  unknown: 'Delivery unknown · review before resending',
  retryable: 'Waiting to retry',
  failed: 'Failed',
  suppressed: 'Sending suppressed',
  delivered: 'Delivered',
  bounced: 'Bounced',
};
export default function Conversation({
  id,
  onChange,
}: {
  id: string;
  onChange: () => void;
}) {
  const remote = useSalesData<SalesThread>(`/inbox/${id}`),
    action = useSalesAction(),
    navigate = useNavigate();
  const { editor: compose, state: composeState } = useInquiryDraft(id);
  const direction = composeState.mode;
  const { body, key } = composeState[direction];
  const [followup, setFollowup] = useState<string | null>(null),
    [deleting, setDeleting] = useState(false),
    [outcome, setOutcome] = useState('handed-off'),
    [evidence, setEvidence] = useState(''),
    [outcomeAmount, setOutcomeAmount] = useState(''),
    [outcomeCurrency, setOutcomeCurrency] = useState(''),
    [coreSale, setCoreSale] = useState(''),
    [older, setOlder] = useState<SalesThread['messages']>([]),
    [olderCursor, setOlderCursor] = useState<string | null | undefined>(
      undefined,
    );
  const thread = remote.data;
  const snapshot = thread?.original.snapshot;
  const listed = snapshot && 'id' in snapshot ? snapshot : null;
  useEffect(() => {
    setOlder([]);
    setOlderCursor(undefined);
  }, [thread?.revision]);
  const messageCursor =
    olderCursor === undefined ? thread?.cursor : olderCursor;
  return (
    <section className="sales-thread">
      <Link className="link" to="/sales/inbox">
        ← Back to inquiries
      </Link>
      <SalesFeedback
        error={remote.error || action.error}
        notice={action.notice}
        loading={action.busy}
        retry={() => void remote.reload()}
      />
      {thread && (
        <>
          <h2>{thread.original.snapshot.domain}</h2>
          <p className="small">
            From {thread.original.name} (self-reported) · {thread.email}
          </p>
          {listed ? (
            <p className="small">
              Original public terms: {salePriceLabel(listed.publicPrice)} ·{' '}
              {saleModeLabel(listed.mode)}
              {thread.original.offer &&
                ` · Buyer offer ${salePriceLabel(thread.original.offer)}`}
            </p>
          ) : (
            <p className="small">Unlisted-domain inquiry</p>
          )}
          <div className="sales-toolbar">
            <span className="badge">
              {thread.verification === 'verified'
                ? 'Email confirmed'
                : thread.verification}
            </span>
            <select
              aria-label="Conversation status"
              style={{ width: 180 }}
              value={thread.status}
              disabled={action.busy}
              onChange={(e) =>
                void action.run(async () => {
                  await salesRequest(`/inbox/${id}`, 'PATCH', {
                    revision: thread.revision,
                    status: e.target.value,
                    followUpAt: thread.followUpAt,
                  });
                  await remote.reload();
                  onChange();
                })
              }
            >
              {[
                'new',
                'negotiating',
                'awaiting-buyer',
                'agreed',
                'closed',
                'spam',
              ]
                .filter((s) => listed || s !== 'agreed')
                .map((s) => (
                  <option key={s} value={s}>
                    {conversationStatusLabel(s)}
                  </option>
                ))}
            </select>
            <button onClick={() => downloadSales(`inquiry-${id}.json`, thread)}>
              Export loaded thread page
            </button>
          </div>
          {(!!messageCursor || older.length + thread.messages.length > 2) && (
            <button
              type="button"
              onClick={() => document.getElementById('inquiry-reply')?.focus()}
            >
              Write a reply or private note
            </button>
          )}
          <div className="message">
            <p className="small">Original inquiry</p>
            <p>
              {thread.original.message ||
                'Monetary offer submitted without a message.'}
            </p>
          </div>
          {[...older, ...thread.messages].map((m) => (
            <div
              key={m.id}
              className={`message ${m.direction === 'private-note' ? 'private-note' : ''}`}
            >
              <p className="small">
                {m.direction === 'private-note'
                  ? 'Private note · visible only to you'
                  : m.direction === 'reply'
                    ? 'Seller reply'
                    : 'Buyer message'}{' '}
                · {new Date(m.createdAt).toLocaleString()}
              </p>
              <p>{m.body}</p>
            </div>
          ))}
          {messageCursor && (
            <button
              onClick={() =>
                void action.run(async () => {
                  const next = await salesRequest<SalesThread>(
                    `/inbox/${id}?cursor=${encodeURIComponent(messageCursor!)}`,
                  );
                  setOlder((previous) => [...next.messages, ...previous]);
                  setOlderCursor(next.cursor);
                })
              }
            >
              Load older messages
            </button>
          )}
          {thread.verification === 'expired' && (
            <p className="sales-error">
              This restored conversation needs a fresh buyer email confirmation
              before another reply. Use Email recovery to send a confirmation
              link.
            </p>
          )}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void action.run(async () => {
                await salesRequest(`/inbox/${id}/messages`, 'POST', {
                  body,
                  direction,
                  revision: thread.revision,
                  idempotencyKey: key,
                });
                compose.sent(direction, key);
                await remote.reload();
                onChange();
                action.setNotice(
                  direction === 'reply'
                    ? 'Reply saved and queued. See delivery records for email status.'
                    : 'Private note saved.',
                );
              });
            }}
          >
            <Field label="Compose">
              <select
                value={direction}
                onChange={(e) => {
                  compose.setMode(e.target.value as ComposeMode);
                }}
              >
                <option value="reply">Reply to buyer</option>
                <option value="private-note">
                  Private note · never sent to the buyer
                </option>
              </select>
            </Field>
            <p className="small">
              {direction === 'reply'
                ? `Recipient: ${thread.email}. Only the verified inquiry address can receive this reply.`
                : 'This note stays private in your inbox.'}
            </p>
            <Field label={direction === 'reply' ? 'Reply' : 'Private note'}>
              <textarea
                id="inquiry-reply"
                required
                value={body}
                maxLength={4000}
                onChange={(e) => {
                  compose.setBody(direction, e.target.value);
                }}
              />
            </Field>
            <button
              className="primary"
              disabled={
                action.busy ||
                !body.trim() ||
                (direction === 'reply' && thread.verification !== 'verified')
              }
            >
              {direction === 'reply'
                ? 'Queue email reply'
                : 'Save private note'}
            </button>
          </form>
          <details className="sales-section">
            <summary>Sale observations and email delivery details</summary>{' '}
            <h2>Sale observations</h2>
            {thread.outcomes?.map((o) => (
              <p key={o.id} className="small">
                {outcomeLabel(o.state)} · seller-entered · {o.provider} ·{' '}
                {new Date(o.createdAt).toLocaleString()}
                <br />
                {o.evidence}
                {o.coreEvidence && (
                  <span>
                    <br />
                    Core Sales: {o.coreEvidence.status} ·{' '}
                    {o.coreEvidence.source} · payout{' '}
                    {o.coreEvidence.paidOutOn ?? 'not separately confirmed'}
                  </span>
                )}
              </p>
            ))}
            <h2>Delivery records</h2>
            {thread.deliveries.map((r) => (
              <p key={r.id} className="small">
                {r.kind} · {deliveryLabel[r.state] ?? r.state} · {r.attempts}{' '}
                attempts · {new Date(r.updated_at).toLocaleString()}
              </p>
            ))}
            <details>
              <summary>Email recovery</summary>
              <p className="small">
                If delivery is unknown, the previous email may have arrived.
                Sending a fresh link may send a duplicate notification. It
                revokes previous conversation links and retains the delivery
                history.
              </p>
              <button
                disabled={action.busy}
                onClick={() =>
                  void action.run(async () => {
                    await salesRequest(`/inbox/${id}/fresh-link`, 'POST', {});
                    await remote.reload();
                    action.setNotice(
                      'A fresh inquiry link is queued. Earlier delivery receipts are preserved.',
                    );
                  })
                }
              >
                Email a fresh link to this buyer
              </button>
            </details>
          </details>
          <p className="small" role="status">
            {compose.isDirty()
              ? 'Unsent draft kept while you browse this portfolio. Leave this tab open until you save or send.'
              : 'Replies and private notes have separate drafts.'}
          </p>
          <details className="sales-tools">
            <summary>Buyer identity and contact details</summary>{' '}
            <BuyerIdentity
              thread={thread}
              requestDisabled={action.busy || !!composeState.reply.body.trim()}
              onRequest={() => {
                if (composeState.reply.body.trim()) return;
                compose.setMode('reply');
                compose.setBody(
                  'reply',
                  `Thanks for your interest in ${thread.original.snapshot.domain}. Could you share your full name, LinkedIn or professional profile, company website (if applicable), and whether you are inquiring for yourself or on behalf of an organization or client?`,
                );
                action.setNotice(
                  'Contact-details request prepared below. Review it before sending.',
                );
                requestAnimationFrame(() =>
                  document.getElementById('inquiry-reply')?.focus(),
                );
              }}
            />
          </details>
          <section className="sales-section">
            <h2>Follow up</h2>
            <Field label="Follow-up date">
              <input
                type="datetime-local"
                value={followup ?? localDateTime(thread.followUpAt)}
                onChange={(e) => setFollowup(e.target.value)}
              />
            </Field>
            {thread.followUpAt && (
              <p className="small">
                Current reminder: {new Date(thread.followUpAt).toLocaleString()}
              </p>
            )}
            <button
              disabled={action.busy || followup === null || !followup}
              onClick={() =>
                void action.run(async () => {
                  await salesRequest(`/inbox/${id}`, 'PATCH', {
                    revision: thread.revision,
                    status: thread.status,
                    followUpAt: new Date(followup!).getTime(),
                  });
                  await remote.reload();
                  setFollowup(null);
                  onChange();
                  action.setNotice('Follow-up date saved.');
                })
              }
            >
              Save follow-up
            </button>
            {thread.followUpAt !== null && (
              <button
                disabled={action.busy}
                onClick={() =>
                  void action.run(async () => {
                    await salesRequest(`/inbox/${id}`, 'PATCH', {
                      revision: thread.revision,
                      status: thread.status,
                      followUpAt: null,
                    });
                    await remote.reload();
                    setFollowup(null);
                    onChange();
                    action.setNotice('Reminder removed.');
                  })
                }
              >
                Remove reminder
              </button>
            )}
          </section>
          {listed && (
            <details className="sales-section">
              <summary>
                Record a provider handoff or seller-entered outcome
              </summary>
              <p className="small">
                Price agreed does not mean paid. A checkout click never marks a
                sale paid automatically.
              </p>
              <p className="small">
                Reports do not create completed revenue. Payment and transfer
                reports hold new selling actions. Record actual transaction
                terms in core Sales, then explicitly link the evidence here.
              </p>
              <Field label="Link a recorded sale (optional)">
                <select
                  value={coreSale}
                  onChange={(e) => setCoreSale(e.target.value)}
                >
                  <option value="">Keep as a seller report</option>
                  {thread.saleEvidence?.map((candidate) => (
                    <option
                      key={JSON.stringify(candidate.reference)}
                      value={JSON.stringify(candidate.reference)}
                    >
                      {candidate.label}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Observed outcome">
                <select
                  value={outcome}
                  onChange={(e) => setOutcome(e.target.value)}
                >
                  {[
                    'handed-off',
                    'payment-reported',
                    'transfer-reported',
                    'completed',
                    'canceled',
                    'unknown',
                  ].map((v) => (
                    <option key={v} value={v}>
                      {outcomeLabel(v)}
                    </option>
                  ))}
                </select>
              </Field>
              <div className="grid-two">
                <Field label="Reported price (optional)">
                  <input
                    inputMode="decimal"
                    value={outcomeAmount}
                    onChange={(e) => setOutcomeAmount(e.target.value)}
                  />
                </Field>
                <Field label="Currency">
                  <input
                    maxLength={3}
                    value={outcomeCurrency}
                    placeholder={listed.publicPrice?.currency ?? 'USD'}
                    onChange={(e) =>
                      setOutcomeCurrency(e.target.value.toUpperCase())
                    }
                  />
                </Field>
              </div>
              <Field label="Evidence / provider reference (private)">
                <textarea
                  value={evidence}
                  maxLength={1000}
                  onChange={(e) => setEvidence(e.target.value)}
                />
              </Field>
              <p className="small">
                Reporting payment or transfer pauses all public sales controls
                for this domain.
              </p>
              <button
                disabled={!evidence.trim() || action.busy}
                onClick={() =>
                  void action.run(async () => {
                    await salesRequest(`/inbox/${id}`, 'PATCH', {
                      revision: thread.revision,
                      status: thread.status,
                      followUpAt: thread.followUpAt,
                      outcome: {
                        state: outcome,
                        ...(coreSale ? { coreSale: JSON.parse(coreSale) } : {}),
                        source: 'seller-entered',
                        evidence,
                        price: outcomeAmount
                          ? { amount: outcomeAmount, currency: outcomeCurrency }
                          : null,
                        provider:
                          listed.destination?.provider ?? 'Manual handoff',
                      },
                    });
                    await remote.reload();
                    action.setNotice('Seller-entered outcome recorded.');
                  })
                }
              >
                Record outcome
              </button>
            </details>
          )}
          <section className="sales-section">
            <button onClick={() => setDeleting(!deleting)}>
              Delete inquiry…
            </button>
            {deleting && (
              <div>
                <p>
                  This removes the buyer record, messages, links and pending
                  email work.
                </p>
                <button
                  disabled={action.busy}
                  onClick={() =>
                    void action.run(async () => {
                      await salesRequest(`/inbox/${id}`, 'DELETE', {
                        revision: thread.revision,
                      });
                      compose.clear();
                      onChange();
                      navigate('/sales/inbox');
                    })
                  }
                >
                  Delete this inquiry and its messages
                </button>
              </div>
            )}
          </section>
        </>
      )}
    </section>
  );
}

function outcomeLabel(value: string) {
  return (
    (
      {
        'handed-off': 'Sent to provider',
        'payment-reported': 'Payment reported',
        'transfer-reported': 'Transfer reported',
        completed: 'Completion reported',
        canceled: 'Cancelled',
        unknown: 'Unknown',
      } as Record<string, string>
    )[value] ?? value.replaceAll('-', ' ')
  );
}
