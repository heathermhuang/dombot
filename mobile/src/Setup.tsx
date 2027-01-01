import { useKeyboardVisible } from './useKeyboardVisible';
import { useEffect, useRef, useState } from 'react';
import {
  AppState,
  Keyboard,
  KeyboardAvoidingView,
  Modal,
  Platform,
  Pressable,
  ScrollView,
  TextInput,
  View,
  type TextInputProps,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import {
  ChevronLeft,
  X,
  Search,
  Globe2,
  Building2,
  FileSpreadsheet,
  CheckCircle2,
  LockKeyhole,
} from 'lucide-react-native';
import { openBrowserAsync } from 'expo-web-browser';
import {
  nextActivation,
  activationDelay,
  connectionMessage,
  setupLinks,
  type Activation,
} from './registrar-setup';
import * as Picker from 'expo-document-picker';
import { File } from 'expo-file-system';
import { randomUUID } from 'expo-crypto';
import { type accountRows, checkedLabel } from './accounts';
import { formatDate } from './portfolio';
import { ApiError, request } from './client';
import {
  checkRows,
  parseList,
  type DomainInput,
  type SetupPage,
  type Counts,
  type Provider,
} from './setup-input';
import { Label, Panel, Line, Button, styles, useColors } from './ui';

type Lookup = {
  status: 'found' | 'notFound' | 'unavailable' | 'unsupported' | 'sample';
  row: DomainInput;
};
type Page = SetupPage | 'dynadot' | 'menu' | 'review' | 'success';
const titles = {
  menu: 'Add to portfolio',
  dynadot: 'Dynadot',
  'add-domain': 'Add a domain',
  import: 'Import a list',
  registrar: 'Connect a registrar',
  review: 'Review domains',
  success: 'Portfolio updated',
};
const options = [
  ['add-domain', Globe2, 'Track a domain you already own'],
  ['registrar', Building2, 'Sync domains and renewal dates'],
  ['import', FileSpreadsheet, 'Choose a CSV or paste domain names'],
] as const;

function Field({
  label,
  hint,
  ...props
}: TextInputProps & { label: string; hint?: string }) {
  const c = useColors();
  return (
    <View style={{ gap: 6 }}>
      <Label weight={600} size={15}>
        {label}
      </Label>
      <TextInput
        accessibilityLabel={label}
        placeholderTextColor={c.muted}
        autoCorrect={false}
        autoCapitalize="none"
        autoComplete="off"
        spellCheck={false}
        returnKeyType="done"
        onSubmitEditing={Keyboard.dismiss}
        {...props}
        style={[
          styles.input,
          { backgroundColor: c.card, color: c.ink, borderColor: c.line },
          props.multiline
            ? { minHeight: 132, maxHeight: 210, textAlignVertical: 'top' }
            : {},
        ]}
      />
      {!!hint && (
        <Label size={14} color={c.muted}>
          {hint.replaceAll('`', '')}
        </Label>
      )}
    </View>
  );
}
const sampleProviders: Provider[] = [
  '101domain',
  'Dynadot',
  'GoDaddy',
  'Porkbun',
].map((name) => ({
  id: name.toLowerCase(),
  name,
  summary: 'Sample account. No connection will be made.',
  fields: [],
}));
export function Setup({
  token,
  start,
  close,
  done,
  expired,
  covered,
  accounts = [],
  showAccount,
}: {
  accounts?: ReturnType<typeof accountRows>;
  showAccount?: (id: string) => void;
  token: string;
  start: SetupPage | 'menu';
  close: () => void;
  done: (message: string) => void;
  expired: () => void;
  covered: boolean;
}) {
  const c = useColors(),
    sample = token === 'sample';
  const [page, setPage] = useState<Page>(start);
  const [source, setSource] = useState<SetupPage | 'dynadot'>('add-domain');
  const [name, setName] = useState('');
  const [list, setList] = useState('');
  const [draft, setDraft] = useState<{
    rows: DomainInput[];
    importId: string;
    counts: Counts;
    lookup?: Lookup['status'];
  } | null>(null);
  const [busy, setBusy] = useState(false),
    [error, setError] = useState('');
  const [providers, setProviders] = useState<Provider[]>(
    sample ? sampleProviders : [],
  );
  const [search, setSearch] = useState(''),
    [provider, setProvider] = useState<Provider>();
  const [values, setValues] = useState<Record<string, string>>({}),
    [label, setLabel] = useState('');
  const [result, setResult] = useState('');
  const [saving, setSaving] = useState(false);
  const [waiting, setWaiting] = useState<Activation>();
  const typing = useKeyboardVisible();
  const working = useRef(false);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);

  function go(next: Page) {
    Keyboard.dismiss();
    setError('');
    setPage(next);
    scroll.current?.scrollTo({ y: 0, animated: false });
  }
  function back() {
    if (working.current) return;
    if (page === 'success') {
      done(result);
      return;
    }
    if (page === 'review' && source === 'dynadot') {
      setDraft(null);
      go('dynadot');
      return;
    }
    if (provider) {
      setWaiting(undefined);
      setValues({});
      setLabel('');
      if (page === 'registrar' && provider.id === 'dynadot' && !sample) {
        go('dynadot');
        return;
      }
      setProvider(undefined);
      go('registrar');
      return;
    }
    if (page === 'menu') {
      close();
      return;
    }
    go(page === 'review' ? source : 'menu');
  }
  async function perform(fn: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    Keyboard.dismiss();
    setBusy(true);
    setError('');
    try {
      await fn();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        expired();
        return;
      }
      setError(e instanceof Error ? e.message : 'Try again.');
      scroll.current?.scrollTo({ y: 0, animated: true });
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  const catalog = () =>
    perform(async () =>
      setProviders(
        (
          await request<{ providers: Provider[] }>(token, {
            action: 'setupCatalog',
          })
        ).providers,
      ),
    );
  useEffect(() => {
    if (page === 'registrar' && !providers.length && !sample) void catalog();
  }, [page]);
  async function pick() {
    const r = await Picker.getDocumentAsync({
      type: [
        'text/csv',
        'text/plain',
        'application/csv',
        'application/vnd.ms-excel',
        'text/comma-separated-values',
      ],
      copyToCacheDirectory: true,
      multiple: false,
    });
    if (r.canceled) return;
    const asset = r.assets[0],
      file = Platform.OS === 'web' ? null : new File(asset.uri);
    try {
      if ((asset.size ?? file?.size ?? 0) > 65536)
        throw Error('Use a CSV smaller than 64 KB.');
      const value = file ? await file.text() : await asset.file?.text();
      if (!value) throw Error('No rows found. Choose a different file.');
      if (page === 'dynadot') await preview(parseList(value, true));
      else {
        setList(value);
        parseList(value);
      }
    } finally {
      if (file?.exists) file.delete();
    }
  }
  async function preview(fileRows?: DomainInput[]) {
    let lookup: Lookup | undefined;
    let rows: DomainInput[];
    if (fileRows) rows = fileRows;
    else if (page === 'import') rows = parseList(list);
    else {
      const [{ domain }] = checkRows([
        { domain: name.trim().replace(/\.$/, '') },
      ]);
      lookup = sample
        ? { status: 'sample', row: { domain } }
        : await request<Lookup>(token, { action: 'lookupDomain', domain });
      rows = [lookup.row];
    }
    const importId = randomUUID();
    const { counts } = sample
      ? { counts: { new: rows.length, update: 0, unchanged: 0, history: 0 } }
      : await request<{ counts: Counts }>(token, {
          action: 'addDomains',
          rows,
          importId,
          preview: true,
        });
    setDraft({ rows, importId, counts, lookup: lookup?.status });
    setSource(
      page === 'dynadot'
        ? 'dynadot'
        : page === 'import'
          ? 'import'
          : 'add-domain',
    );
    go('review');
  }
  async function save() {
    if (!draft) return;
    const { rows, importId } = draft;
    const { counts } = sample
      ? draft
      : await request<{ counts: Counts }>(token, {
          action: 'addDomains',
          rows,
          importId,
          preview: false,
        });
    if (source === 'dynadot') setProvider(undefined);
    setResult(
      sample
        ? 'Preview complete. No domains were saved.'
        : counts.new === 1
          ? 'Added 1 domain.'
          : counts.new
            ? 'Added ' + counts.new + ' domains.'
            : 'These domains are already in your portfolio.',
    );
    go('success');
  }
  async function connect(previous?: Activation) {
    if (!provider) return;
    setWaiting(undefined);
    let message = 'Preview complete. No account was connected.';
    if (!sample) {
      const started = previous?.started ?? Date.now();
      try {
        const response = await request<{ ok: true; synced?: number | null }>(
          token,
          {
            action: 'connectRegistrar',
            registrar: provider.id,
            label: label.trim(),
            credentials: values,
          },
        );
        if (response.ok !== true)
          throw Error('Refresh your portfolio before trying again.');
        message = connectionMessage(provider.name, response.synced);
      } catch (error) {
        const next =
          error instanceof ApiError &&
          nextActivation(
            provider.id,
            error,
            started,
            previous?.attempt ?? 0,
            Date.now(),
          );
        if (!next) throw error;
        setWaiting(next);
        scroll.current?.scrollTo({ y: 0, animated: true });
        return;
      }
    }
    setValues({});
    setLabel('');
    setResult(message);
    setProvider(undefined);
    go('success');
  }
  // Keep the pending form in memory only. Backgrounding pauses the timer.
  // Closing, editing, signing out or locking the app cancels it.
  useEffect(() => {
    if (!waiting || covered || busy) return;
    const expiredWait = () => {
      setWaiting(undefined);
      setError(
        'Automatic checks ended. Check the key and secret, then try again.',
      );
    };
    const delay = activationDelay(waiting, Date.now());
    if (delay === null) return expiredWait();
    const timer = setTimeout(() => {
      if (AppState.currentState !== 'active') return;
      if (activationDelay(waiting, Date.now()) === null) return expiredWait();
      void perform(() => connect(waiting));
    }, delay);
    return () => clearTimeout(timer);
  }, [waiting, covered, busy]);
  const choices = providers.filter((p) =>
    p.name.toLowerCase().includes(search.trim().toLowerCase()),
  );
  return (
    <Modal
      animationType="slide"
      onRequestClose={back}
      presentationStyle={Platform.OS === 'ios' ? 'formSheet' : 'fullScreen'}
    >
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        <KeyboardAvoidingView
          enabled={Platform.OS !== 'ios' || typing}
          style={{ flex: 1 }}
          behavior="padding"
        >
          <View
            style={[
              styles.row,
              { paddingHorizontal: 14, minHeight: 58, gap: 6 },
            ]}
          >
            {page !== 'menu' && page !== 'success' && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Back"
                disabled={busy}
                style={{ padding: 10 }}
                onPress={back}
              >
                <ChevronLeft color={c.ink} />
              </Pressable>
            )}
            <Label
              weight={700}
              size={21}
              style={{ flex: 1, letterSpacing: -0.6 }}
            >
              {(page === 'review' ? undefined : provider?.name) ??
                (page === 'review' && draft?.lookup
                  ? 'Review domain'
                  : titles[page])}
            </Label>
            {typing ? (
              <Pressable
                accessibilityRole="button"
                style={{ padding: 11 }}
                onPress={Keyboard.dismiss}
              >
                <Label weight={600} color={c.accent}>
                  Done
                </Label>
              </Pressable>
            ) : (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close setup"
                style={{ padding: 10 }}
                disabled={busy}
                onPress={() => (page === 'success' ? done(result) : close())}
              >
                <X color={c.ink} />
              </Pressable>
            )}
          </View>
          <ScrollView
            ref={scroll}
            contentContainerStyle={styles.content}
            keyboardDismissMode={
              Platform.OS === 'ios' ? 'interactive' : 'on-drag'
            }
            keyboardShouldPersistTaps="handled"
          >
            {sample && (
              <Label color={c.warn} size={14}>
                Preview only · Use sample information
              </Label>
            )}
            {!!error && <Label color={c.danger}>{error}</Label>}
            {page === 'menu' && (
              <>
                <Label color={c.muted}>
                  How would you like to add domains?
                </Label>
                <Panel>
                  {options.map(([key, Icon, detail]) => (
                    <Line
                      key={key}
                      title={titles[key]}
                      detail={detail}
                      icon={<Icon size={21} color={c.accent} />}
                      action={() => go(key)}
                    />
                  ))}
                </Panel>
                <Label color={c.muted} size={14}>
                  Adding a domain tracks your holding. It does not register a
                  name or change DNS.
                </Label>
              </>
            )}
            {page === 'add-domain' && (
              <>
                <Field
                  label="Domain name"
                  placeholder="example.com"
                  keyboardType="url"
                  maxLength={253}
                  editable={!busy}
                  value={name}
                  onChangeText={setName}
                  returnKeyType="search"
                  onSubmitEditing={() => {
                    if (name.trim()) void perform(preview);
                  }}
                />
                <Button
                  title="Look up domain"
                  disabled={!name.trim()}
                  onPress={() => perform(preview)}
                  busy={busy}
                />
                <View style={[styles.row, { alignItems: 'flex-start' }]}>
                  <Globe2 size={19} color={c.muted} />
                  <Label color={c.muted} size={15} style={{ flex: 1 }}>
                    {busy
                      ? 'Checking the registry…'
                      : sample
                        ? 'Preview how to add a name without contacting a registry.'
                        : 'We’ll check the public registry for the registrar and dates. You can review the details before adding.'}
                  </Label>
                </View>
              </>
            )}
            {page === 'import' && (
              <>
                <Label color={c.muted}>
                  Choose a CSV or paste up to 100 domain names, one per line.
                </Label>
                <Button
                  title="Choose a file"
                  onPress={() => perform(pick)}
                  subtle
                  disabled={busy}
                />
                <Field
                  multiline
                  label="Domain list"
                  placeholder={'example.com\nexample.org'}
                  value={list}
                  onChangeText={setList}
                  submitBehavior="newline"
                  returnKeyType="default"
                />
                <Label color={c.muted} size={14}>
                  Optional CSV columns after Domain include Expiration date
                  (YYYY-MM-DD), Registrar, Auto-renew, Renewal price and
                  Currency.
                </Label>
                <Button
                  title="Review list"
                  disabled={!list.trim()}
                  busy={busy}
                  onPress={() => perform(preview)}
                />
              </>
            )}
            {page === 'review' && draft && (
              <>
                {draft.lookup ? (
                  <RegistrationReview
                    row={draft.rows[0]}
                    status={draft.lookup}
                    existing={draft.counts.new === 0}
                  />
                ) : (
                  <>
                    <Label weight={700} size={24}>
                      {draft.counts.new} new · {draft.counts.unchanged}{' '}
                      unchanged
                    </Label>
                    <Label color={c.muted}>
                      {source === 'dynadot'
                        ? 'One-time import. These rows won’t sync with Dynadot. Existing holdings stay unchanged.'
                        : 'Existing holdings won’t be overwritten.'}
                    </Label>
                    <Panel>
                      {draft.rows.map((r) => (
                        <Line
                          key={r.domain}
                          title={r.domain}
                          detail={[
                            r.registrarLabel,
                            r.expirationDate && 'Expires ' + r.expirationDate,
                            r.amount && r.currency + ' ' + r.amount,
                            r.autoRenew === undefined
                              ? ''
                              : 'Auto-renew ' + (r.autoRenew ? 'on' : 'off'),
                          ]
                            .filter(Boolean)
                            .join(' · ')}
                        />
                      ))}
                    </Panel>
                  </>
                )}
                <Button
                  title={
                    sample
                      ? 'Finish preview'
                      : draft.lookup && draft.lookup !== 'found'
                        ? 'Track name only'
                        : draft.rows.length === 1
                          ? 'Add domain'
                          : 'Add domains'
                  }
                  disabled={!draft.counts.new}
                  busy={busy}
                  onPress={() =>
                    perform(async () => {
                      setSaving(true);
                      try {
                        await save();
                      } finally {
                        setSaving(false);
                      }
                    })
                  }
                />
                {saving && !sample && (
                  <View accessibilityLiveRegion="polite">
                    <Label color={c.muted}>
                      Saving to your private portfolio… First-time setup can
                      take a minute. Keep this screen open.
                    </Label>
                  </View>
                )}
                {draft.lookup === 'unavailable' && (
                  <Button
                    title="Retry lookup"
                    disabled={busy}
                    subtle
                    onPress={() => perform(preview)}
                  />
                )}
                <Button
                  title={
                    source === 'dynadot'
                      ? 'Back to Dynadot'
                      : draft.lookup
                        ? 'Edit name'
                        : 'Edit'
                  }
                  subtle
                  disabled={busy}
                  onPress={back}
                />
              </>
            )}
            {page === 'dynadot' && provider && (
              <>
                {showAccount &&
                  accounts.some((a) => a.registrar === 'dynadot') && (
                    <>
                      <Label weight={600}>Already connected</Label>
                      <Panel>
                        {accounts
                          .filter((a) => a.registrar === 'dynadot')
                          .map((a) => (
                            <Line
                              key={a.id}
                              title={a.title}
                              detail={
                                a.count +
                                (a.count === 1 ? ' domain · ' : ' domains · ') +
                                checkedLabel(a.checked, a.failed)
                              }
                              action={
                                busy ? undefined : () => showAccount(a.id)
                              }
                            />
                          ))}
                      </Panel>
                    </>
                  )}
                <Label size={21} weight={600}>
                  Import without an API key
                </Label>
                <Label color={c.muted}>
                  In Dynadot, open My Domains → Folders and download a CSV.
                  Choose up to 100 domains. You can review them before adding.
                </Label>
                <Button
                  title="Choose Dynadot CSV"
                  busy={busy}
                  onPress={() => perform(pick)}
                />
                <Label color={c.muted} size={14}>
                  One-time import only. Contact details and notes stay out of
                  your portfolio.
                </Label>
                <Label size={21} weight={600}>
                  Keep domains in sync
                </Label>
                <Label color={c.muted}>
                  Connect a new Dynadot account with its API key and secret for
                  automatic refreshes.
                </Label>
                <Button
                  title="Connect with API key"
                  subtle
                  disabled={busy}
                  onPress={() => go('registrar')}
                />
              </>
            )}
            {page === 'registrar' && !provider && (
              <>
                <View style={styles.row}>
                  <Search color={c.muted} size={22} />
                  <TextInput
                    accessibilityLabel="Find a registrar"
                    style={[
                      styles.input,
                      {
                        flex: 1,
                        backgroundColor: c.card,
                        color: c.ink,
                        borderColor: c.line,
                      },
                    ]}
                    value={search}
                    onChangeText={setSearch}
                    placeholder="Find a registrar"
                    placeholderTextColor={c.muted}
                    autoCorrect={false}
                    autoCapitalize="none"
                    returnKeyType="search"
                    onSubmitEditing={Keyboard.dismiss}
                  />
                </View>
                {busy ? (
                  <Label>Loading registrars…</Label>
                ) : !providers.length ? (
                  <Button title="Retry" onPress={catalog} />
                ) : !choices.length ? (
                  <Label>No matching registrar. Try another name.</Label>
                ) : (
                  <Panel>
                    {choices.map((p) => (
                      <Line
                        key={p.id}
                        title={p.name}
                        action={() => {
                          setProvider(p);
                          setValues(
                            Object.fromEntries(
                              p.fields.map((f) => [f.name, f.initial ?? '']),
                            ),
                          );
                          go(
                            !sample && p.id === 'dynadot'
                              ? 'dynadot'
                              : 'registrar',
                          );
                        }}
                      />
                    ))}
                  </Panel>
                )}
              </>
            )}
            {page === 'registrar' &&
              provider &&
              (waiting ? (
                <View style={{ gap: 16 }} accessibilityLiveRegion="polite">
                  <Label size={21} weight={600}>
                    Waiting for Dynadot
                  </Label>
                  <Label color={c.muted}>
                    Dynadot hasn’t accepted the key yet. New settings can take
                    10 minutes or more. We’ll check again at{' '}
                    {new Date(waiting.due).toLocaleTimeString([], {
                      hour: 'numeric',
                      minute: '2-digit',
                      second: '2-digit',
                    })}{' '}
                    while this screen is open.
                  </Label>
                  <Label color={c.muted}>
                    Already using an active key? Check the key and secret, API
                    access and IP restrictions.
                  </Label>
                  <Button
                    title="Stop waiting and edit"
                    subtle
                    onPress={() => setWaiting(undefined)}
                  />
                </View>
              ) : (
                <>
                  <Label color={c.muted}>
                    {provider.summary.replaceAll('`', '')}
                  </Label>
                  {!!provider.notice && (
                    <Label color={c.warn}>{provider.notice}</Label>
                  )}
                  {setupLinks(provider, sample).map((link) => (
                    <Button
                      key={link.url}
                      title={link.label}
                      subtle
                      disabled={busy}
                      onPress={() =>
                        perform(async () => {
                          try {
                            await openBrowserAsync(link.url);
                          } catch {
                            throw Error(
                              'Could not open the registrar. Try again from your browser.',
                            );
                          }
                        })
                      }
                    />
                  ))}
                  <Field
                    editable={!busy}
                    label="Account name · Optional"
                    placeholder="e.g. Personal"
                    maxLength={100}
                    value={label}
                    onChangeText={setLabel}
                  />
                  {provider.fields.map((f) => (
                    <Field
                      key={f.name}
                      label={f.label + (f.required ? '' : ' · Optional')}
                      hint={
                        f.initial
                          ? 'Allowlist this IP in your registrar account.'
                          : f.hint
                      }
                      editable={!busy}
                      secureTextEntry={f.secret}
                      maxLength={4096}
                      textContentType="none"
                      importantForAutofill="noExcludeDescendants"
                      value={values[f.name] ?? ''}
                      onChangeText={(v) =>
                        setValues({ ...values, [f.name]: v })
                      }
                    />
                  ))}
                  <View style={styles.row}>
                    <LockKeyhole size={18} color={c.muted} />
                    <Label style={{ flex: 1 }} color={c.muted} size={14}>
                      Domains checks access before saving your account. Use a
                      read-only key where available.
                    </Label>
                  </View>
                  <Button
                    title={
                      sample ? 'Finish preview' : 'Connect ' + provider.name
                    }
                    busy={busy}
                    disabled={provider.fields.some(
                      (f) => f.required && !values[f.name]?.trim(),
                    )}
                    onPress={() => perform(connect)}
                  />
                </>
              ))}
            {page === 'success' && (
              <>
                <CheckCircle2 size={48} color={c.accent} />
                <Label weight={600} size={21}>
                  {result}
                </Label>
                <Button title="View portfolio" onPress={() => done(result)} />
              </>
            )}
          </ScrollView>
          {covered && (
            <View
              style={{ position: 'absolute', inset: 0, backgroundColor: c.bg }}
            />
          )}
        </KeyboardAvoidingView>
      </SafeAreaView>
    </Modal>
  );
}

function RegistrationReview({
  row,
  status,
  existing,
}: {
  row: DomainInput;
  status: Lookup['status'];
  existing: boolean;
}) {
  const c = useColors();
  return (
    <>
      <Label size={26} weight={700} style={{ letterSpacing: -0.7 }}>
        {row.domain}
      </Label>
      {existing ? (
        <Label color={c.muted}>This domain is already in your portfolio.</Label>
      ) : status === 'found' ? (
        <>
          <Label size={14} weight={600} color={c.accent}>
            Public registry · RDAP
          </Label>
          <Panel>
            <Line
              title="Registrar"
              detail={row.registrarLabel ?? 'Not published'}
            />
            <Line
              title="Registered"
              detail={
                row.createdDate ? formatDate(row.createdDate) : 'Not published'
              }
            />
            <Line
              title="Registry expiry"
              detail={
                row.expirationDate
                  ? formatDate(row.expirationDate)
                  : 'Not published'
              }
            />
          </Panel>
          <Label color={c.muted} size={14}>
            Your registrar may renew or bill earlier. Connect it for account
            details such as auto-renew and pricing.
          </Label>
        </>
      ) : (
        <Label color={c.muted}>
          {
            {
              sample:
                'This preview stays offline. A signed-in lookup checks the public registration record.',
              notFound:
                'The registry returned no matching record. Check the spelling or track only the name.',
              unsupported:
                'This extension has no public RDAP service listed. You can still track the name.',
              unavailable:
                'The registry didn’t return a usable record. Retry or track the name without dates.',
            }[status]
          }
        </Label>
      )}
    </>
  );
}
