import { Link } from 'react-router-dom';
import { setDestinationVisible } from '../../../shared/profile-destinations';
import type { OwnerSiteDraft } from '../../../shared/owner-site';

const move = (ids: string[], index: number, by: number) => {
  const next = [...ids];
  [next[index], next[index + by]] = [next[index + by], next[index]];
  return next;
};
export function SectionsEditor({
  draft,
  onChange,
}: {
  draft: OwnerSiteDraft;
  onChange: (draft: OwnerSiteDraft) => void;
}) {
  const orderControls = (kind: 'collectionIds' | 'projectIds', id: string) => {
    const ids = draft.homepage[kind];
    const index = ids.indexOf(id);
    return (
      <div className="os-actions">
        <label className="os-check">
          <input
            type="checkbox"
            data-field={index >= 0 ? `homepage.${kind}.${index}` : undefined}
            checked={index >= 0}
            onChange={() =>
              onChange(
                setDestinationVisible(
                  draft,
                  (kind === 'collectionIds' ? 'collection:' : 'project:') + id,
                  index < 0,
                ),
              )
            }
          />
          Include on site
        </label>
        {index >= 0 && (
          <>
            <button
              disabled={index === 0}
              onClick={() =>
                onChange({
                  ...draft,
                  homepage: { ...draft.homepage, [kind]: move(ids, index, -1) },
                })
              }
            >
              Move section up
            </button>
            <button
              disabled={index === ids.length - 1}
              onClick={() =>
                onChange({
                  ...draft,
                  homepage: { ...draft.homepage, [kind]: move(ids, index, 1) },
                })
              }
            >
              Move section down
            </button>
            <small>Site position {index + 1}</small>
          </>
        )}
      </div>
    );
  };
  return (
    <>
      <section data-field="collections" tabIndex={-1}>
        <h2>Collections</h2>
        <p>
          Give a selection context. Include it on your site only when it is
          ready; an included collection must contain at least one domain.
        </p>
        {draft.collections.map((c, index) => (
          <div
            className="os-section"
            key={c.id}
            data-field={`collections.${index}`}
            tabIndex={-1}
          >
            <div className="os-fields">
              <label>
                Collection title
                <input
                  data-field={`collections.${index}.title`}
                  value={c.title}
                  maxLength={100}
                  onChange={(e) =>
                    onChange({
                      ...draft,
                      collections: draft.collections.map((v) =>
                        v.id === c.id ? { ...v, title: e.target.value } : v,
                      ),
                    })
                  }
                />
              </label>
              <label>
                Collection link
                <input
                  data-field={`collections.${index}.slug`}
                  value={c.slug}
                  onChange={(e) =>
                    onChange({
                      ...draft,
                      collections: draft.collections.map((v) =>
                        v.id === c.id ? { ...v, slug: e.target.value } : v,
                      ),
                    })
                  }
                />
                <small>Use lowercase letters, numbers and hyphens.</small>
              </label>
              <label>
                Collection introduction
                <textarea
                  data-field={`collections.${index}.intro`}
                  value={c.intro}
                  maxLength={600}
                  onChange={(e) =>
                    onChange({
                      ...draft,
                      collections: draft.collections.map((v) =>
                        v.id === c.id ? { ...v, intro: e.target.value } : v,
                      ),
                    })
                  }
                />
              </label>
            </div>
            {orderControls('collectionIds', c.id)}
            <Link
              data-field={`collections.${index}.domainIds`}
              to={`?section=domains&destination=collection:${encodeURIComponent(c.id)}`}
            >
              Edit featured domains ({c.domainIds.length})
            </Link>
            <button
              onClick={() =>
                onChange({
                  ...draft,
                  collections: draft.collections.filter((v) => v.id !== c.id),
                  homepage: {
                    ...draft.homepage,
                    collectionIds: draft.homepage.collectionIds.filter(
                      (id) => id !== c.id,
                    ),
                  },
                })
              }
            >
              Remove collection
            </button>
          </div>
        ))}
        <button
          disabled={draft.collections.length >= 50}
          onClick={() => {
            const id = `collection-${crypto.randomUUID()}`;
            onChange({
              ...draft,
              collections: [
                ...draft.collections,
                {
                  id,
                  slug: id,
                  title: 'New collection',
                  intro: '',
                  domainIds: [],
                },
              ],
            });
          }}
        >
          Add collection
        </button>
      </section>
      <section data-field="projects" tabIndex={-1}>
        <h2>Projects</h2>
        <p>
          Show what you are building. Links and project descriptions are your
          claims; adding a domain requires the same ownership check as a
          collection.
        </p>
        {draft.projects.map((p, index) => (
          <div
            className="os-section"
            key={p.id}
            data-field={`projects.${index}`}
            tabIndex={-1}
          >
            <div className="os-fields">
              <label>
                Project title
                <input
                  maxLength={100}
                  data-field={`projects.${index}.title`}
                  value={p.title}
                  onChange={(e) =>
                    onChange({
                      ...draft,
                      projects: draft.projects.map((v) =>
                        v.id === p.id ? { ...v, title: e.target.value } : v,
                      ),
                    })
                  }
                />
              </label>
              <label>
                Project HTTPS link
                <input
                  type="url"
                  data-field={`projects.${index}.url`}
                  value={p.url}
                  onChange={(e) =>
                    onChange({
                      ...draft,
                      projects: draft.projects.map((v) =>
                        v.id === p.id ? { ...v, url: e.target.value } : v,
                      ),
                    })
                  }
                />
              </label>
              <label>
                Project description
                <textarea
                  maxLength={600}
                  data-field={`projects.${index}.description`}
                  value={p.description}
                  onChange={(e) =>
                    onChange({
                      ...draft,
                      projects: draft.projects.map((v) =>
                        v.id === p.id
                          ? { ...v, description: e.target.value }
                          : v,
                      ),
                    })
                  }
                />
              </label>
            </div>
            {orderControls('projectIds', p.id)}
            <Link
              data-field={`projects.${index}.domainIds`}
              to={`?section=domains&destination=project:${encodeURIComponent(p.id)}`}
            >
              Edit featured domains ({p.domainIds.length})
            </Link>
            <button
              onClick={() =>
                onChange({
                  ...draft,
                  projects: draft.projects.filter((v) => v.id !== p.id),
                  homepage: {
                    ...draft.homepage,
                    projectIds: draft.homepage.projectIds.filter(
                      (id) => id !== p.id,
                    ),
                  },
                })
              }
            >
              Remove project
            </button>
          </div>
        ))}
        <button
          disabled={draft.projects.length >= 50}
          onClick={() =>
            onChange({
              ...draft,
              projects: [
                ...draft.projects,
                {
                  id: `project-${crypto.randomUUID()}`,
                  title: 'New project',
                  description: '',
                  url: '',
                  domainIds: [],
                },
              ],
            })
          }
        >
          Add project
        </button>
      </section>
    </>
  );
}
