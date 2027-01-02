import { suggestedExpiry, type RegistryReply } from './expiry';
import { useRef, useState } from 'react';
import { Alert, Clipboard, Linking, TextInput, View } from 'react-native';
import { approveDomainChange, origin, request } from './client';
import {
  formatDate,
  today,
  publicSaleLabel,
  type Holding,
  type Portfolio,
} from './portfolio';
import { Button, Label, Line, Panel, useColors } from './ui';

type Setting = boolean | string[];
type SettingKind = 'autoRenew' | 'nameservers' | 'privacy' | 'lock';
type RegistrarSetting = {
  kind: SettingKind;
  value: Setting | null;
  pending: boolean;
  unavailable: string | null;
};
type Money = { amount: string; currency: string };
type Imported = {
  createdDate: string | null;
  expirationDate: string | null;
  autoRenew: boolean | null;
  registrar: string | null;
  registrarLabel: string | null;
};
type Details = {
  notes: string;
  folder: string | null;
  folders: { id: string; title: string }[];
  imported: Imported | null;
};
type Mode = 'inquiry' | 'offer' | 'buy-now' | 'external';
type Draft = {
  id: string;
  mode: Mode;
  priceSource: { kind: string; price?: Money } | null;
  minimumOffer: Money | null;
  description: string;
  destinationId: string | null;
  allowQuestions: boolean;
  includeInShop: boolean;
};
type PublicSale = {
  mode: Mode;
  publicPrice: Money | null;
  publicMinimumOffer?: Money | null;
  destination?: { provider: string; url: string } | null;
  allowQuestions: boolean;
};
type Listing = {
  draft: Draft;
  revision: string;
  availability: string;
  controlExpiresAt: number;
  published: (PublicSale & { sourceValidUntil?: number | null }) | null;
  observation: { price: { currency: string; amount: string | null } | null };
  destinations: { id: string; provider: string; url: string }[];
};
type Review = {
  id: string;
  items: {
    before: PublicSale | null;
    after: PublicSale;
    includeInShop: boolean;
    profileImpacts: string[];
  }[];
};
type Dns = {
  state: string;
  observedLinks?: string[];
  priceConflict?: boolean;
  evidence?: { prices: Money[]; checkedAt: string };
  plan?: { provider: string; token: string };
  record: { name: string; value: string; url: string } | null;
};
type Readiness = {
  results: { goal: string; outcome: string; checked_at: number }[];
};
type Activity = {
  events: {
    id: string;
    type: string;
    setting?: string;
    date: string | null;
    createdAt: number;
  }[];
};
type Send = <T>(command: Record<string, unknown>) => Promise<T>;
type Run = (work: () => Promise<void>) => void;

const kinds: Record<SettingKind, string> = {
  autoRenew: 'Auto-renew',
  nameservers: 'Nameservers',
  privacy: 'WHOIS privacy',
  lock: 'Transfer lock',
};
const modes: Record<Mode, string> = {
  inquiry: 'Get in touch',
  offer: 'Make offer',
  'buy-now': 'Buy now',
  external: 'External provider',
};
const show = (value: Setting | null) =>
  Array.isArray(value)
    ? value.join(', ')
    : value === null
      ? 'Unknown'
      : value
        ? 'On'
        : 'Off';
const money = (price: Money | null) =>
  price ? price.currency + ' ' + price.amount : 'Price on request';
const publicationTerms = (sale: PublicSale | null) =>
  sale ? modes[sale.mode] + ' · ' + money(sale.publicPrice) : 'Private';
const word = (value: string) =>
  value.replaceAll('-', ' ').replace(/^./, (c) => c.toUpperCase());

function Field({
  title,
  value,
  edit,
  max,
  multiline,
}: {
  title: string;
  value: string;
  edit: (value: string) => void;
  max: number;
  multiline?: boolean;
}) {
  const c = useColors();
  return (
    <View style={{ gap: 5 }}>
      <Label weight={600} size={14}>
        {title}
      </Label>
      <TextInput
        accessibilityLabel={title}
        value={value}
        onChangeText={edit}
        maxLength={max}
        multiline={multiline}
        autoCorrect={false}
        autoCapitalize="none"
        style={{
          color: c.ink,
          backgroundColor: c.bg,
          minHeight: multiline ? 84 : 46,
          borderWidth: 1,
          borderColor: c.line,
          borderRadius: 10,
          padding: 10,
          fontSize: 16,
          textAlignVertical: multiline ? 'top' : 'center',
        }}
      />
    </View>
  );
}

export function RegistryExpiry({
  row,
  token,
  run,
  busy,
  refresh,
}: {
  row: Holding;
  token: string;
  run: Run;
  busy: boolean;
  refresh: () => Promise<unknown>;
}) {
  const [proposal, setProposal] =
    useState<ReturnType<typeof suggestedExpiry>>();
  const [checking, setChecking] = useState(false);
  const [message, setMessage] = useState('');
  async function lookup() {
    setChecking(true);
    setMessage('');
    try {
      const result = await request<RegistryReply>(token, {
        action: 'lookupDomain',
        domain: row.name,
      });
      const found = suggestedExpiry(row.name, result, today());
      if (!found)
        setMessage(
          result.status === 'unavailable'
            ? 'Registry unavailable. Try again later.'
            : 'No current expiry published. Check with your registrar.',
        );
      setProposal(found);
    } finally {
      setChecking(false);
    }
  }
  async function save() {
    if (!proposal) return;
    const target = { action: 'manage', key: row.key, name: row.name };
    const { imported } = await request<Details>(token, {
      ...target,
      command: { kind: 'load' },
    });
    if (
      !imported ||
      imported.expirationDate ||
      proposal.date < today() ||
      (imported.createdDate && proposal.date <= imported.createdDate)
    ) {
      setProposal(undefined);
      await refresh();
      throw Error('Holding changed. Review its current details.');
    }
    await request(token, {
      ...target,
      command: {
        kind: 'imported',
        fields: { ...imported, expirationDate: proposal.date },
      },
    });
    setProposal(undefined);
    setMessage('Expiry saved. Refresh to see the latest dates.');
    await refresh();
  }
  return proposal ? (
    <>
      <Line
        title={proposal.source + ' expiry · ' + formatDate(proposal.date)}
        detail="Your registrar may bill earlier. Saving updates the renewal forecast."
      />
      <Line
        title="Save expiry date"
        action={busy ? undefined : () => run(save)}
      />
      <Line
        title="Cancel"
        action={busy ? undefined : () => setProposal(undefined)}
      />
    </>
  ) : (
    <Line
      title={checking ? 'Checking registry…' : 'Check registry expiry'}
      detail={
        message ||
        'Send only this domain to the public registry. Review the date before saving.'
      }
      action={busy ? undefined : () => run(lookup)}
    />
  );
}

export function ManageDomain({
  row,
  accountTitle,
  token,
  profile,
  refresh,
  reconnect,
}: {
  row: Holding;
  accountTitle: string;
  token: string;
  profile: Portfolio;
  refresh: () => Promise<unknown>;
  reconnect: () => void;
}) {
  const c = useColors();
  const [open, setOpen] = useState(false);
  const [section, setSection] = useState('');
  const [busy, setBusy] = useState(false);
  const working = useRef(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [settings, setSettings] = useState<RegistrarSetting[]>([]);
  const [editServers, setEditServers] = useState(false);
  const [servers, setServers] = useState('');
  const [listing, setListing] = useState<Listing | null>(null);
  const [details, setDetails] = useState<Details | null>(null);
  const [notes, setNotes] = useState('');
  const [readiness, setReadiness] = useState<Readiness | null>(null);
  const [dns, setDns] = useState<Dns | null>(null);
  const [activity, setActivity] = useState<Activity | null>(null);
  const send: Send = (command) =>
    request(token, {
      action: 'manage',
      name: row.name,
      key: row.key,
      command,
    });
  function run(work: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    void work()
      .catch((error: unknown) => {
        setError(
          error instanceof Error
            ? error.message
            : 'Could not complete the request.',
        );
      })
      .finally(() => {
        working.current = false;
        setBusy(false);
      });
  }
  const readRegistrar = async () => {
    setEditServers(false);
    setSettings(
      (await send<{ settings: RegistrarSetting[] }>({ kind: 'registrarRead' }))
        .settings,
    );
  };
  const readListing = async () => {
    const result = await send<Listing | { draft: null }>({
      kind: 'listingRead',
      id: listing?.draft.id ?? row.listingId ?? undefined,
    });
    setListing(result.draft ? (result as Listing) : null);
  };
  const readDetails = async () => {
    const next = await send<Details>({ kind: 'load' });
    setDetails(next);
    setNotes(next.notes);
  };
  const link = (task: string, id = listing?.draft.id ?? row.listingId) => {
    const query = new URLSearchParams({
      workspace: profile.workspace,
      task,
      domain: row.name,
      holding: row.key,
      ...(row.accountId ? { account: row.accountId } : {}),
      ...(id ? { listing: id } : {}),
    });
    void Linking.openURL(origin + '/mobile/v1/open?' + query).catch(() =>
      setError('Could not open the website.'),
    );
  };
  async function approve<T>(change: Record<string, unknown>) {
    const approval = await send<{ path: string; id: string }>({
      kind: 'prepare',
      change,
    });
    await approveDomainChange(approval);
    return send<T>({ kind: 'execute', change, approval: approval.id });
  }
  function applySetting(s: RegistrarSetting) {
    if (s.value === null || s.pending || s.unavailable) return;
    const after: Setting =
      s.kind === 'nameservers'
        ? [
            ...new Set(
              servers
                .split(/[\s,]+/)
                .filter(Boolean)
                .map((host) => host.toLowerCase().replace(/\.$/, '')),
            ),
          ].sort()
        : !s.value;
    if (Array.isArray(after) && (!after.length || after.length > 13)) {
      setError('Enter between 1 and 13 nameservers.');
      return;
    }
    if (show(s.value) === show(after)) {
      setError('Enter different nameserver values.');
      return;
    }
    const operation =
      s.kind === 'lock'
        ? { kind: s.kind, locked: after }
        : s.kind === 'nameservers'
          ? { kind: s.kind, nameservers: after }
          : { kind: s.kind, enabled: after };
    Alert.alert(
      kinds[s.kind] + ' · ' + row.name,
      [accountTitle, 'Current  ' + show(s.value), 'Proposed  ' + show(after)]
        .filter(Boolean)
        .join('\n'),
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Confirm identity',
          onPress: () =>
            run(async () => {
              // Refresh before any second submission, including after a lost reply.
              try {
                const result = await approve<{
                  status: string;
                  message?: string;
                }>({
                  kind: 'registrar',
                  operation,
                  before: s.value,
                });
                if (result.status === 'ok') {
                  setSettings((prior) =>
                    prior.map((field) =>
                      field.kind === s.kind
                        ? { ...field, value: after }
                        : field,
                    ),
                  );
                  setNotice('Registrar readback confirmed the change.');
                  setEditServers(false);
                  await refresh();
                } else {
                  setSettings([]);
                  setNotice(
                    result.message ||
                      'Recheck the registrar to see the current value.',
                  );
                }
              } catch (error) {
                setSettings([]);
                throw error;
              }
            }),
        },
      ],
    );
  }
  function openSection(next: string, load?: () => Promise<void>) {
    setSection(section === next ? '' : next);
    setError('');
    setNotice('');
    if (section !== next && load) run(load);
  }
  const dnsRead = async () => {
    setDns(
      await send<Dns>({
        kind: 'dnsCheck',
        id: listing?.draft.id ?? row.listingId ?? undefined,
      }),
    );
  };
  const currentPlan = dns?.plan;
  const listingId = listing?.draft.id ?? row.listingId;
  return (
    <>
      <Button
        title={open ? 'Close domain management' : 'Manage domain'}
        subtle={open}
        onPress={() => setOpen(!open)}
      />
      {open && (
        <Panel>
          {!!error && (
            <Label size={14} color={c.danger}>
              {error}
            </Label>
          )}
          {!!notice && (
            <Label size={14} color={c.accent}>
              {notice}
            </Label>
          )}
          {busy && (
            <Label size={14} color={c.muted}>
              Working…
            </Label>
          )}
          {!profile.managementAccess && (
            <Button
              title="Reconnect to manage domains"
              disabled={busy}
              onPress={reconnect}
            />
          )}
          {profile.managementAccess && (
            <>
              {!row.imported && !row.archive && (
                <Line
                  title="Registrar settings"
                  action={() =>
                    !busy && openSection('registrar', readRegistrar)
                  }
                />
              )}
              {section === 'registrar' && (
                <>
                  <Button
                    title="Read current registrar settings"
                    subtle
                    disabled={busy}
                    onPress={() => run(readRegistrar)}
                  />
                  {settings.map((s) => (
                    <View key={s.kind} style={{ gap: 8 }}>
                      <Line title={kinds[s.kind]} detail={show(s.value)} />
                      {!!s.unavailable && (
                        <Label size={14} color={c.muted}>
                          {s.unavailable}
                        </Label>
                      )}
                      {s.pending && (
                        <Label size={14} color={c.warn}>
                          Provider confirmation pending. Recheck the registrar.
                        </Label>
                      )}
                      {!s.unavailable &&
                        !s.pending &&
                        s.value !== null &&
                        (s.kind === 'nameservers' ? (
                          editServers ? (
                            <>
                              <Field
                                title="New nameservers"
                                max={3300}
                                multiline
                                value={servers}
                                edit={setServers}
                              />
                              <Button
                                title="Review nameserver change"
                                disabled={busy}
                                onPress={() => applySetting(s)}
                              />
                            </>
                          ) : (
                            <Button
                              title="Edit nameservers"
                              subtle
                              disabled={busy}
                              onPress={() => {
                                setServers((s.value as string[]).join('\n'));
                                setEditServers(true);
                              }}
                            />
                          )
                        ) : (
                          <Button
                            title={
                              (s.value ? 'Turn off ' : 'Turn on ') +
                              kinds[s.kind]
                            }
                            subtle
                            disabled={busy}
                            onPress={() => applySetting(s)}
                          />
                        ))}
                    </View>
                  ))}
                </>
              )}
              {!row.archive && (
                <>
                  <Line
                    title="Listing settings"
                    action={() => !busy && openSection('listing', readListing)}
                  />
                  {section === 'listing' &&
                    (listing ? (
                      <ListingForm
                        key={
                          listing.revision +
                          listing.availability +
                          (listing.published?.publicPrice?.amount ?? '')
                        }
                        listing={listing}
                        busy={busy}
                        send={send}
                        run={run}
                        update={async (next) => {
                          setListing(next);
                          await refresh();
                        }}
                        approve={approve}
                        preview={() => link('preview')}
                        reload={() => run(readListing)}
                      />
                    ) : (
                      <Button
                        title="Create or open private draft"
                        disabled={busy}
                        onPress={() =>
                          run(async () => {
                            setListing(
                              await send<Listing>({ kind: 'listingCreate' }),
                            );
                            await refresh();
                          })
                        }
                      />
                    ))}
                  <Line
                    title="AI readiness and for-sale DNS"
                    action={() =>
                      !busy &&
                      openSection('readiness', async () => {
                        setReadiness(
                          await send<Readiness>({ kind: 'readiness' }),
                        );
                      })
                    }
                  />
                  {section === 'readiness' && (
                    <>
                      {readiness && !readiness.results.length && (
                        <Label color={c.muted} size={14}>
                          No saved readiness result.
                        </Label>
                      )}
                      {readiness?.results.map((result) => (
                        <Line
                          key={result.goal}
                          title={
                            result.goal === 'sale' ? 'Sales listing' : 'Website'
                          }
                          detail={
                            word(result.outcome) +
                            ' · ' +
                            new Date(result.checked_at).toLocaleString()
                          }
                        />
                      ))}
                      <Button
                        title="Recheck sales readiness"
                        subtle
                        disabled={busy}
                        onPress={() =>
                          run(async () => {
                            setReadiness(
                              await send<Readiness>({
                                kind: 'readiness',
                                recheck: true,
                              }),
                            );
                          })
                        }
                      />
                      <Button
                        title="Full readiness report"
                        subtle
                        onPress={() => link('readiness')}
                      />
                      <Button
                        title="Check public for-sale DNS"
                        subtle
                        disabled={busy}
                        onPress={() => run(dnsRead)}
                      />
                      {dns && (
                        <>
                          <Line title="For-sale TXT" detail={word(dns.state)} />
                          {!!dns.observedLinks?.length && (
                            <Label size={14}>
                              Observed URLs{'\n'}
                              {dns.observedLinks.join('\n')}
                            </Label>
                          )}
                          {!!dns.evidence?.prices.length && (
                            <Label size={14}>
                              Observed prices{'\n'}
                              {dns.evidence.prices.map(money).join('\n')}
                            </Label>
                          )}
                          {dns.priceConflict && (
                            <Label size={14} color={c.warn}>
                              The DNS price differs from the published sale page
                              terms.
                            </Label>
                          )}
                          {dns.record && (
                            <>
                              <Label size={14}>
                                Add a TXT record at {dns.record.name} with this
                                value, then recheck public DNS.
                              </Label>
                              <Label size={14}>{dns.record.value}</Label>
                              <Button
                                title="Copy TXT record name"
                                subtle
                                onPress={() => {
                                  Clipboard.setString(dns.record!.name);
                                  setNotice('TXT record name copied.');
                                }}
                              />
                              <Button
                                title="Copy TXT record value"
                                subtle
                                onPress={() => {
                                  Clipboard.setString(dns.record!.value);
                                  setNotice('TXT record value copied.');
                                }}
                              />
                            </>
                          )}
                          {currentPlan && listingId && (
                            <Button
                              title={'Review append at ' + currentPlan.provider}
                              disabled={busy}
                              onPress={() =>
                                run(async () => {
                                  try {
                                    setDns(
                                      await approve<Dns>({
                                        kind: 'dnsAppend',
                                        id: listingId,
                                        plan: currentPlan.token,
                                      }),
                                    );
                                  } catch (error) {
                                    setDns(null);
                                    throw error;
                                  }
                                })
                              }
                            />
                          )}
                        </>
                      )}
                    </>
                  )}
                  <Line
                    title="Folders, notes and holding details"
                    action={() => !busy && openSection('details', readDetails)}
                  />
                  {section === 'details' && details && (
                    <>
                      <Field
                        title="Private notes"
                        value={notes}
                        edit={setNotes}
                        multiline
                        max={4000}
                      />
                      <Button
                        title="Save notes"
                        disabled={busy || notes === details.notes}
                        subtle
                        onPress={() =>
                          run(async () => {
                            await send({ kind: 'notes', value: notes });
                            await readDetails();
                            setNotice('Notes saved.');
                          })
                        }
                      />
                      <Label weight={600}>Folder</Label>
                      {[
                        { id: null, title: 'No folder' },
                        ...details.folders,
                      ].map((folder) => (
                        <Button
                          key={folder.id ?? ''}
                          title={folder.title}
                          subtle={folder.id !== details.folder}
                          disabled={busy || folder.id === details.folder}
                          onPress={() =>
                            run(async () => {
                              await send({ kind: 'folder', value: folder.id });
                              await readDetails();
                            })
                          }
                        />
                      ))}
                      {details.imported && (
                        <ImportedEditor
                          key={JSON.stringify(details.imported)}
                          value={details.imported}
                          busy={busy}
                          save={(fields) =>
                            run(async () => {
                              await send({ kind: 'imported', fields });
                              await readDetails();
                              await refresh();
                              setNotice('Imported holding updated.');
                            })
                          }
                        />
                      )}
                    </>
                  )}
                </>
              )}
              <Line
                title="Activity"
                action={() =>
                  !busy &&
                  openSection('activity', async () => {
                    setActivity(await send<Activity>({ kind: 'activity' }));
                  })
                }
              />
              {section === 'activity' &&
                activity &&
                (activity.events.length ? (
                  activity.events.map((event) => (
                    <Line
                      key={event.id}
                      title={
                        event.setting
                          ? word(event.setting) + ' changed'
                          : word(event.type)
                      }
                      end={formatDate(
                        event.date ??
                          new Date(event.createdAt).toISOString().slice(0, 10),
                      )}
                    />
                  ))
                ) : (
                  <Label size={14} color={c.muted}>
                    No activity recorded.
                  </Label>
                ))}
            </>
          )}
          {!row.archive && (
            <>
              <Line title="Domain on web" action={() => link('holding')} />
              {!row.imported && (
                <>
                  <Line
                    title="Paid renewal on web"
                    action={() => link('renew')}
                  />
                  <Line
                    title="Transfer authorization code on web"
                    action={() => link('transfer')}
                  />
                  <Line
                    title="URL forwarding on web"
                    action={() => link('url-forwarding')}
                  />
                  <Line
                    title="Email forwarding on web"
                    action={() => link('email-forwarding')}
                  />
                  <Line
                    title="Registrar account on web"
                    action={() => link('registrar')}
                  />
                </>
              )}
              <Line title="Bulk actions on web" action={() => link('bulk')} />
              {listingId && (
                <Line
                  title="Advanced seller settings on web"
                  action={() => link('listing')}
                />
              )}
            </>
          )}
        </Panel>
      )}
    </>
  );
}

function ImportedEditor({
  value,
  busy,
  save,
}: {
  value: Imported;
  busy: boolean;
  save: (value: Imported) => void;
}) {
  const [fields, setFields] = useState(value);
  const [registrar, setRegistrar] = useState(
    value.registrarLabel ?? value.registrar ?? '',
  );
  return (
    <>
      <Label weight={600}>Imported registration</Label>
      <Field
        title="Registrar name"
        value={registrar}
        edit={setRegistrar}
        max={100}
      />
      <Field
        title="Creation date (YYYY-MM-DD)"
        value={fields.createdDate ?? ''}
        max={10}
        edit={(date) => setFields({ ...fields, createdDate: date || null })}
      />
      <Field
        title="Expiry date (YYYY-MM-DD)"
        value={fields.expirationDate ?? ''}
        max={10}
        edit={(date) => setFields({ ...fields, expirationDate: date || null })}
      />
      <Button
        title={'Reported auto-renew · ' + show(fields.autoRenew)}
        subtle
        disabled={busy}
        onPress={() =>
          setFields({
            ...fields,
            autoRenew:
              fields.autoRenew === null
                ? true
                : fields.autoRenew === true
                  ? false
                  : null,
          })
        }
      />
      <Button
        title="Save imported details"
        disabled={busy}
        onPress={() =>
          save({
            ...fields,
            ...(registrar === (value.registrarLabel ?? value.registrar ?? '')
              ? {}
              : {
                  registrar: null,
                  registrarLabel: registrar.trim() || null,
                }),
          })
        }
      />
    </>
  );
}

function ListingForm({
  listing,
  busy,
  send,
  run,
  update,
  approve,
  preview,
  reload,
}: {
  listing: Listing;
  busy: boolean;
  send: Send;
  run: Run;
  update: (listing: Listing) => Promise<void>;
  approve: <T>(change: Record<string, unknown>) => Promise<T>;
  preview: () => void;
  reload: () => void;
}) {
  const c = useColors();
  const { draft, revision } = listing;
  const id = draft.id;
  const [mode, setMode] = useState(draft.mode);
  const [description, setDescription] = useState(draft.description);
  const [questions, setQuestions] = useState(draft.allowQuestions);
  const [shop, setShop] = useState(draft.includeInShop);
  const [destination, setDestination] = useState(draft.destinationId);
  const existingPrice = draft.priceSource?.price ?? listing.observation.price;
  const [amount, setAmount] = useState(existingPrice?.amount ?? '');
  const [currency, setCurrency] = useState(existingPrice?.currency ?? 'USD');
  const [minimum, setMinimum] = useState(draft.minimumOffer?.amount ?? '');
  const [minimumCurrency, setMinimumCurrency] = useState(
    draft.minimumOffer?.currency ?? 'USD',
  );
  const [review, setReview] = useState<Review | null>(null);
  const pricingChanged =
    amount !== (existingPrice?.amount ?? '') ||
    currency !== (existingPrice?.currency ?? 'USD');
  const dirty =
    mode !== draft.mode ||
    description !== draft.description ||
    questions !== draft.allowQuestions ||
    shop !== draft.includeInShop ||
    destination !== draft.destinationId ||
    pricingChanged ||
    minimum !== (draft.minimumOffer?.amount ?? '') ||
    minimumCurrency !== (draft.minimumOffer?.currency ?? 'USD');
  const publicState = !listing.published
    ? 'draft'
    : listing.availability === 'paused'
      ? 'paused'
      : listing.availability === 'available' &&
          listing.controlExpiresAt > Date.now() &&
          (listing.published.sourceValidUntil ?? Infinity) > Date.now()
        ? 'live'
        : 'needs-review';
  const change = (work: () => void) => {
    setReview(null);
    work();
  };
  return (
    <>
      <Line
        title="Public sale page"
        detail={
          publicSaleLabel(publicState) +
          ' · ' +
          publicationTerms(listing.published)
        }
      />
      <Label size={14} color={c.muted}>
        Changes are saved as a private draft until you publish.
      </Label>
      <Label weight={600}>Buyer action</Label>
      {(Object.keys(modes) as Mode[]).map((value) => (
        <Button
          key={value}
          title={modes[value]}
          disabled={busy || mode === value}
          subtle={mode !== value}
          onPress={() => change(() => setMode(value))}
        />
      ))}
      {(mode === 'buy-now' || mode === 'external') && (
        <>
          <Label weight={600}>Buyer destination</Label>
          {listing.destinations.map((item) => (
            <Button
              key={item.id}
              title={item.provider + ' · ' + new URL(item.url).hostname}
              disabled={busy || destination === item.id}
              subtle={destination !== item.id}
              onPress={() => change(() => setDestination(item.id))}
            />
          ))}
          {!listing.destinations.length && (
            <Label size={14} color={c.muted}>
              Add a buyer destination in advanced seller settings.
            </Label>
          )}
        </>
      )}
      <Field
        title="Asking price"
        value={amount}
        edit={(value) => change(() => setAmount(value))}
        max={17}
      />
      <Field
        title="Price currency"
        value={currency}
        edit={(value) => change(() => setCurrency(value.toUpperCase()))}
        max={3}
      />
      {mode === 'offer' && (
        <>
          <Field
            title="Minimum offer"
            value={minimum}
            edit={(value) => change(() => setMinimum(value))}
            max={17}
          />
          <Field
            title="Minimum offer currency"
            value={minimumCurrency}
            edit={(value) =>
              change(() => setMinimumCurrency(value.toUpperCase()))
            }
            max={3}
          />
        </>
      )}
      <Field
        title="Public description"
        value={description}
        edit={(value) => change(() => setDescription(value))}
        max={400}
        multiline
      />
      <Button
        title={'Buyer questions · ' + show(questions)}
        subtle
        onPress={() => change(() => setQuestions(!questions))}
        disabled={busy}
      />
      <Button
        title={'Include in Sales shop · ' + show(shop)}
        subtle
        onPress={() => change(() => setShop(!shop))}
        disabled={busy}
      />
      <Button
        title="Save private draft"
        disabled={busy || !dirty}
        onPress={() =>
          run(async () => {
            const patch = {
              mode,
              description,
              allowQuestions: questions,
              includeInShop: shop,
              destinationId:
                mode === 'buy-now' || mode === 'external' ? destination : null,
              minimumOffer:
                mode === 'offer' && minimum.trim()
                  ? { amount: minimum.trim(), currency: minimumCurrency }
                  : null,
              ...(pricingChanged
                ? {
                    price: amount.trim()
                      ? { amount: amount.trim(), currency }
                      : null,
                  }
                : {}),
            };
            await update(
              await send<Listing>({ kind: 'listingSave', id, revision, patch }),
            );
          })
        }
      />
      <Button
        title="Reload saved listing"
        subtle
        disabled={busy}
        onPress={() => {
          if (!dirty) reload();
          else
            Alert.alert(
              'Reload saved listing?',
              'Your unsaved edits will be cleared.',
              [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Reload', onPress: reload },
              ],
            );
        }}
      />
      <Button
        title="Preview saved draft"
        subtle
        disabled={busy || dirty}
        onPress={preview}
      />
      <Button
        title="Review publication"
        subtle
        disabled={busy || dirty}
        onPress={() =>
          run(async () => {
            setReview(
              await send<Review>({ kind: 'listingReview', id, revision }),
            );
          })
        }
      />
      {review?.items.map((item) => (
        <View key={review.id} style={{ gap: 8 }}>
          <Label weight={600}>Publication review</Label>
          <Line
            title="Current public terms"
            detail={publicationTerms(item.before)}
          />
          <Line
            title="Proposed public terms"
            detail={publicationTerms(item.after)}
          />
          {item.after.publicMinimumOffer && (
            <Line
              title="Minimum offer"
              detail={money(item.after.publicMinimumOffer)}
            />
          )}
          {item.after.destination && (
            <Line
              title="Buyer destination"
              detail={item.after.destination.url}
            />
          )}
          <Line title="Buyer questions" end={show(item.after.allowQuestions)} />
          <Line
            title="Sales shop"
            end={item.includeInShop ? 'Included' : 'Excluded'}
          />
          {item.profileImpacts.map((impact, index) => (
            <Label key={index} size={14}>
              {impact}
            </Label>
          ))}
          <Button
            title="Confirm publication"
            disabled={busy || dirty}
            onPress={() =>
              run(async () => {
                setReview(null);
                await update(
                  await approve<Listing>({
                    kind: 'publish',
                    id,
                    review: review.id,
                  }),
                );
              })
            }
          />
        </View>
      ))}
      {!!listing.published && (
        <Button
          title="Unpublish sale page"
          subtle
          disabled={busy}
          onPress={() => {
            Alert.alert(
              'Unpublish this page?',
              'The public link will stop accepting inquiries. Your private draft is kept.',
              [
                { text: 'Cancel', style: 'cancel' },
                {
                  text: 'Unpublish',
                  style: 'destructive',
                  onPress: () =>
                    run(async () => {
                      await update(
                        await send<Listing>({
                          kind: 'unpublish',
                          id,
                          revision,
                        }),
                      );
                    }),
                },
              ],
            );
          }}
        />
      )}
    </>
  );
}
