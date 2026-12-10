import { useState } from 'react';
import { Link } from 'react-router-dom';
import { canonicalDomain } from '../../../shared/publication';
import type {
  OwnerSiteDraft,
  DomainPresentation,
} from '../../../shared/owner-site';

type Props = {
  draft: OwnerSiteDraft;
  onChange: (next: OwnerSiteDraft) => void;
};
export function DomainDetails({
  draft,
  onChange,
  d,
  focusField,
}: { d: DomainPresentation; focusField?: string } & Props) {
  const [initialFocus] = useState(focusField);
  const field = focusField ?? initialFocus;
  return (
    <section
      data-field={`domainPresentations.${draft.domainPresentations.indexOf(d)}`}
      tabIndex={-1}
    >
      <h2>{d.domain}</h2>{' '}
      {draft.version === 3 &&
        draft.salesLinks
          .filter((l) => l.presentationId === d.id)
          .map((l) => (
            <p key={l.listingId}>
              Commercial terms come only from the reviewed{' '}
              <Link to={`/sales/listings/${l.listingId}`}>
                domain inquiry page
              </Link>
              .{' '}
              <button
                type="button"
                onClick={() =>
                  onChange({
                    ...draft,
                    salesLinks: draft.salesLinks.filter(
                      (v) => v.presentationId !== d.id,
                    ),
                    domainPresentations: draft.domainPresentations.map((v) =>
                      v.id === d.id
                        ? {
                            ...v,
                            availability: 'not-for-sale',
                            askingPrice: null,
                          }
                        : v,
                    ),
                  })
                }
              >
                Remove Sales link in this draft
              </button>
            </p>
          ))}
      <div className="os-fields">
        <label>
          Ownership assertion
          <select
            data-field={`domainPresentations.${draft.domainPresentations.indexOf(d)}.ownership`}
            value={d.ownership}
            onChange={(e) =>
              onChange({
                ...draft,
                domainPresentations: draft.domainPresentations.map((v) =>
                  v.id === d.id
                    ? {
                        ...v,
                        ownership: e.target.value as 'current' | 'historical',
                        availability: 'not-for-sale',
                        askingPrice: null,
                      }
                    : v,
                ),
              })
            }
          >
            <option value="current">
              Current holding — fresh check required
            </option>
            <option value="historical">
              Previously owned — I assert past ownership
            </option>
          </select>
        </label>
        <label>
          Availability
          <select
            data-field={`domainPresentations.${draft.domainPresentations.indexOf(d)}.availability`}
            value={d.availability}
            disabled={d.ownership === 'historical'}
            onChange={(e) =>
              onChange({
                ...draft,
                domainPresentations: draft.domainPresentations.map((v) =>
                  v.id === d.id
                    ? {
                        ...v,
                        availability: e.target.value as
                          'not-for-sale' | 'inquiries',
                        askingPrice: null,
                      }
                    : v,
                ),
              })
            }
          >
            <option value="not-for-sale">Not accepting inquiries</option>
            <option value="inquiries">Open to inquiries</option>
          </select>
        </label>
        <label>
          Domain description
          <textarea
            maxLength={400}
            data-field={`domainPresentations.${draft.domainPresentations.indexOf(d)}.description`}
            value={d.description}
            onChange={(e) =>
              onChange({
                ...draft,
                domainPresentations: draft.domainPresentations.map((v) =>
                  v.id === d.id ? { ...v, description: e.target.value } : v,
                ),
              })
            }
          />
        </label>
        {(d.availability === 'inquiries' ||
          field?.startsWith(
            `domainPresentations.${draft.domainPresentations.indexOf(d)}.askingPrice`,
          ) ||
          field?.startsWith(
            `domainPresentations.${draft.domainPresentations.indexOf(d)}.currency`,
          )) && (
          <>
            <label>
              Asking price (optional)
              <input
                disabled={
                  draft.version === 3 &&
                  draft.salesLinks.some((l) => l.presentationId === d.id)
                }
                type="number"
                min="0.01"
                step="any"
                data-field={`domainPresentations.${draft.domainPresentations.indexOf(d)}.askingPrice`}
                value={d.askingPrice ?? ''}
                onChange={(e) =>
                  onChange({
                    ...draft,
                    domainPresentations: draft.domainPresentations.map((v) =>
                      v.id === d.id
                        ? {
                            ...v,
                            askingPrice: e.target.value
                              ? Number(e.target.value)
                              : null,
                          }
                        : v,
                    ),
                  })
                }
              />
            </label>
            <label>
              Currency
              <input
                maxLength={3}
                data-field={`domainPresentations.${draft.domainPresentations.indexOf(d)}.currency`}
                value={d.currency}
                onChange={(e) =>
                  onChange({
                    ...draft,
                    domainPresentations: draft.domainPresentations.map((v) =>
                      v.id === d.id
                        ? {
                            ...v,
                            currency: e.target.value.toUpperCase(),
                          }
                        : v,
                    ),
                  })
                }
              />
            </label>
          </>
        )}
      </div>
    </section>
  );
}
export function HistoricalDomain({
  draft,
  onChange,
  onAdded,
}: Props & { onAdded: (domain: string) => void }) {
  const [history, setHistory] = useState(''),
    [error, setError] = useState('');
  return (
    <section>
      <h2>Add a previously owned domain</h2>{' '}
      <p>
        This is your explicit assertion of past ownership. It does not mean the
        domain was sold and enables no inquiries.
      </p>
      <label>
        Previously owned domain
        <input value={history} onChange={(e) => setHistory(e.target.value)} />
      </label>
      <button
        onClick={() => {
          try {
            const domain = canonicalDomain(history);
            if (draft.domainPresentations.some((d) => d.domain === domain))
              throw new Error('This name already has domain details.');
            onChange({
              ...draft,
              domainPresentations: [
                ...draft.domainPresentations,
                {
                  id: `domain-${crypto.randomUUID()}`,
                  domain,
                  ownership: 'historical',
                  availability: 'not-for-sale',
                  description: '',
                  askingPrice: null,
                  currency: 'USD',
                },
              ],
            });
            setHistory('');
            onAdded(domain);
            setError('');
          } catch (e) {
            setError((e as Error).message);
          }
        }}
      >
        I previously owned this name — add to draft
      </button>
      {error && <p role="alert">{error}</p>}
    </section>
  );
}
