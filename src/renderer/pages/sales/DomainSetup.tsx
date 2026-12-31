import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import type { SalesListingDetail } from '../../../shared/sales-api';
import {
  salesRequest,
  useSalesAction,
  useSalesData,
  downloadSales,
} from '../../lib/sales-client';
import { SalesShell, SalesFeedback, Field } from './shared';
import { SaleDnsDiscovery } from './SaleDnsDiscovery';

interface Plan {
  controlMethod?: 'managed-worker' | 'operator-worker' | 'dns-txt';
  hostname: string;
  epoch: number;
  challenge: string;
  proof: { type: string; name: string; value: string };
  changes: {
    type: string;
    name: string;
    target: string;
    prerequisite: string;
  }[];
  before: unknown[];
  rollback: string;
  automaticDnsWrites: boolean;
}
interface Host {
  hostname: string;
  epoch: number;
  status: string;
  provider_status: string | null;
  ssl_status: string | null;
  plan: Plan;
}
interface DomainVerification {
  enabled: boolean;
  status: string;
  observedAt: number;
  expiresAt: number;
  proof: { type: string; name: string; value: string } | null;
}
export default function DomainSetup() {
  const { id = '' } = useParams();
  return <DomainSetupView key={id} id={id} />;
}

function DomainSetupView({ id }: { id: string }) {
  const [params] = useSearchParams();
  const forSale = params.get('view') === 'for-sale';
  const listing = useSalesData<SalesListingDetail>(`/listings/${id}`);
  const setupPath = `/sales/listings/${id}/setup`;

  return (
    <SalesShell>
      <div className="sales-domain-setup">
        <Link className="link" to={`/sales/listings/${id}`}>
          ← Listing editor
        </Link>
        <h1>
          {listing.data
            ? `Domain setup for ${listing.data.draft.domain}`
            : 'Domain setup'}
        </h1>
        <nav className="sales-nav sales-setup-nav" aria-label="Domain setup">
          <Link to={setupPath} aria-current={forSale ? undefined : 'page'}>
            Website connection
          </Link>
          <Link
            to={`${setupPath}?view=for-sale`}
            aria-current={forSale ? 'page' : undefined}
          >
            For-sale DNS record
          </Link>
        </nav>
        {forSale ? (
          <>
            <SalesFeedback
              error={listing.error}
              loading={listing.loading}
              retry={() => void listing.reload()}
            />
            {listing.data && !listing.loading && !listing.error && (
              <SaleDnsDiscovery
                key={listing.data.published?.revision}
                listing={listing.data}
                listingId={id}
              />
            )}
          </>
        ) : (
          <WebsiteConnection id={id} />
        )}
      </div>
    </SalesShell>
  );
}

function WebsiteConnection({ id }: { id: string }) {
  const remote = useSalesData<{ items: Host[]; enabled: boolean }>(
      `/hosts?listing=${id}`,
    ),
    control = useSalesData<DomainVerification>(`/domain-control?listing=${id}`),
    action = useSalesAction();
  const [hostname, setHostname] = useState(''),
    [plan, setPlan] = useState<Plan | null>(null);
  return (
    <>
      <p>Connect a hostname to open your sales page directly on that domain.</p>
      <SalesFeedback
        error={remote.error || control.error || action.error}
        notice={action.notice}
        loading={remote.loading || control.loading || action.busy}
        retry={() => void Promise.all([remote.reload(), control.reload()])}
      />
      {action.reauth && (
        <p>
          <a
            className="link"
            href={action.reauth}
            target="_blank"
            rel="noreferrer"
          >
            Confirm your identity
          </a>
          , then return here and retry. Your setup stays here.
        </p>
      )}
      {remote.data?.items.map((h) => (
        <section className="sales-section" key={h.hostname}>
          <h2>{h.hostname}</h2>
          <p>
            {h.status === 'active' &&
            h.provider_status === 'active' &&
            h.ssl_status === 'active'
              ? 'Connected · HTTPS active'
              : `Connection ${h.status} · hostname ${h.provider_status ?? 'unobserved'} · certificate ${h.ssl_status ?? 'unobserved'}`}
          </p>
          <button
            disabled={action.busy || !remote.data?.enabled}
            onClick={() =>
              void action.run(async () => {
                const challenge = h.plan.proof.value.replace(
                  /^domains-sales=/,
                  '',
                );
                const r = await salesRequest<{
                  status: string;
                  error?: string;
                }>('/hosts/activate', 'POST', {
                  listingId: id,
                  hostname: h.hostname,
                  epoch: h.epoch,
                  challenge,
                });
                await remote.reload();
                action.setNotice(r.error ?? `Connection status: ${r.status}`);
              })
            }
          >
            Check connection
          </button>
          <details className="sales-tools">
            <summary>Manage hostname</summary>{' '}
            <button
              onClick={() =>
                downloadSales(`dns-plan-${h.hostname}.json`, h.plan)
              }
            >
              Export original DNS plan
            </button>{' '}
            <button
              disabled={action.busy}
              onClick={() =>
                void action.run(async () => {
                  await salesRequest('/hosts/detach', 'POST', {
                    listingId: id,
                    hostname: h.hostname,
                    epoch: h.epoch,
                  });
                  await remote.reload();
                  action.setNotice(
                    'Binding detached. Follow the exported DNS rollback plan; later unrelated records must be preserved.',
                  );
                })
              }
            >
              Detach hostname
            </button>{' '}
          </details>
        </section>
      ))}
      <details
        className="sales-tools"
        open={control.data?.proof ? true : undefined}
      >
        <summary>Verify domain control with DNS</summary>
        <p>
          Verify your DNS before publishing a domain that is not connected
          through a registrar. This does not publish it or change existing DNS
          records.
        </p>
        {control.data?.proof ? (
          <>
            <p>
              Add this TXT record with your DNS provider and keep it in place:
            </p>
            <p>
              <strong>Name</strong>
              <br />
              <code style={{ overflowWrap: 'anywhere' }}>
                {control.data.proof.name}
              </code>
            </p>
            <p>
              <strong>Value</strong>
              <br />
              <code style={{ overflowWrap: 'anywhere' }}>
                {control.data.proof.value}
              </code>
            </p>
            <p>
              Status:{' '}
              {control.data.status === 'verified'
                ? 'Verified'
                : control.data.status === 'lost'
                  ? 'Verification record missing'
                  : control.data.status === 'expired'
                    ? 'Verification expired'
                    : 'Waiting for verification'}
              {control.data.observedAt > 0 && (
                <>
                  {' '}
                  · last checked{' '}
                  {new Date(control.data.observedAt).toLocaleString()}
                </>
              )}
            </p>
            <button
              disabled={action.busy || !control.data.enabled}
              onClick={() =>
                void action.run(async () => {
                  const r = await salesRequest<DomainVerification>(
                    '/domain-control/check',
                    'POST',
                    { listingId: id },
                  );
                  await control.reload();
                  action.setNotice(
                    r.status === 'verified'
                      ? 'Domain verified. Review and publish it from the listing editor.'
                      : 'The verification record is missing. Check its name and value, then retry.',
                  );
                })
              }
            >
              Check verification record
            </button>
          </>
        ) : (
          <button
            disabled={action.busy || !control.data?.enabled}
            onClick={() =>
              void action.run(async () => {
                await salesRequest('/domain-control/plan', 'POST', {
                  listingId: id,
                });
                await control.reload();
              })
            }
          >
            Prepare verification record
          </button>
        )}
        <p className="small">
          Verified records are checked every six hours. Observations expire
          within 24 hours. A missing record stops the affected page;
          verification alone never publishes a private draft.
        </p>
        {control.data?.enabled === false && (
          <p className="small">
            DNS verification is not enabled for this account. Connected
            registrar verification remains available.
          </p>
        )}
      </details>
      <form
        style={{ maxWidth: 750 }}
        onSubmit={(e) => {
          e.preventDefault();
          void action.run(async () => {
            setPlan(
              await salesRequest<Plan>('/hosts/plans', 'POST', {
                listingId: id,
                hostname,
              }),
            );
            await remote.reload();
          });
        }}
      >
        <h2>Connect a hostname</h2>
        <Field label="Hostname">
          <input
            required
            value={hostname}
            onChange={(e) => setHostname(e.target.value)}
            placeholder="your-domain.example"
          />
        </Field>
        <p className="small">
          Enter the domain itself or its www hostname. You’ll see the required
          DNS changes before you apply them.
        </p>
        <button disabled={action.busy}>Prepare connection plan</button>
      </form>
      {plan && (
        <section className="sales-section">
          <h2>Review before connecting</h2>
          {plan.controlMethod === 'managed-worker' ? (
            <p>
              The operator has verified this host through its Cloudflare Worker
              Custom Domain and HTTPS routing. The exact published revision will
              be checked before activation.
            </p>
          ) : (
            <p>
              Add control proof: {plan.proof.type} · {plan.proof.name} ·{' '}
              <code>{plan.proof.value}</code>
            </p>
          )}
          {plan.changes.map((r) => (
            <p key={r.name}>
              {r.type} · {r.name} → {r.target}
              <br />
              <span className="small">{r.prerequisite}</span>
            </p>
          ))}
          <p>
            MX, TXT, CAA, delegation and DNSSEC settings must be preserved. DNS
            writes are manual.
          </p>
          <button
            onClick={() =>
              downloadSales(`dns-plan-${plan.hostname}.json`, plan)
            }
          >
            Download exact before/after and rollback
          </button>
          <details>
            <summary>Observed records</summary>
            <pre style={{ overflow: 'auto' }}>
              {JSON.stringify(plan.before, null, 2)}
            </pre>
          </details>
          <p>{plan.rollback}</p>
          <button
            className="primary"
            disabled={action.busy || !remote.data?.enabled}
            onClick={() =>
              void action.run(async () => {
                const r = await salesRequest<{
                  status: string;
                  error?: string;
                }>('/hosts/activate', 'POST', {
                  listingId: id,
                  hostname: plan.hostname,
                  epoch: plan.epoch,
                  challenge: plan.challenge,
                });
                await remote.reload();
                action.setNotice(r.error ?? `Domain status: ${r.status}`);
              })
            }
          >
            Check proof, DNS, TLS and served page
          </button>
          {!remote.data?.enabled && (
            <p className="small">
              Activation is disabled until the operator qualifies provider
              access and a named controlled hostname.
            </p>
          )}
        </section>
      )}
    </>
  );
}
