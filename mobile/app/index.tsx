import { ExpiryReview } from '../src/ExpiryReview';
import { useKeyboardVisible } from '../src/useKeyboardVisible';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AppState,
  FlatList,
  KeyboardAvoidingView,
  Keyboard,
  Alert,
  Linking,
  Platform,
  Pressable,
  RefreshControl,
  ScrollView,
  Switch,
  TextInput,
  useColorScheme,
  View,
} from 'react-native';
import {
  SafeAreaView,
  useSafeAreaInsets,
} from 'react-native-safe-area-context';
import * as Store from 'expo-secure-store';
import * as LocalAuth from 'expo-local-authentication';
import * as Notifications from 'expo-notifications';
import {
  House,
  Bell,
  Plus,
  Globe2,
  CalendarClock,
  Inbox,
  Sparkles,
  Settings2,
  ChevronLeft,
  ArrowUpRight,
  Mail,
  CalendarDays,
  X,
} from 'lucide-react-native';
import {
  Button,
  DomainRow,
  Label,
  Line,
  Panel,
  Theme,
  light,
  dark,
  styles,
} from '../src/ui';
import {
  type Answer,
  type Holding,
  type Inquiry,
  type Portfolio,
  type Reminder,
  attention,
  dateOf,
  daysLeft,
  forecast,
  formatDate,
  importedRegistrars,
  formatMoney,
  renewalRows,
  isListed,
  publicSaleLabel,
  sample,
} from '../src/portfolio';
import {
  ApiError,
  clearSession,
  getGrant,
  getToken,
  logout,
  origin,
  request,
  syncAlerts,
  remoteAvailable,
  signIn,
  zone,
} from '../src/client';
import { InboxList, Conversation, type Draft } from '../src/Inbox';
import { ManageDomain } from '../src/ManageDomain';
import { accountRows, belongsTo, checkedLabel } from '../src/accounts';
import { Brand } from '../src/Brand';
import { defaultsFor, type AlertStatus } from '../src/alert-preferences';
import { scheduleLocal } from '../src/local-alerts';
import { Setup } from '../src/Setup';
import type { SetupPage } from '../src/setup-input';
import { useWorkspace, Panes } from '../src/Workspace';
import {
  PortfolioOverview,
  RenewalOverview,
  DomainHeading,
  HoldingItem,
  Results,
} from '../src/PortfolioWorkspace';
import { Views, viewName } from '../src/Views';
import { cacheSummary, readSummary } from '../src/client';
import {
  gaps,
  ambiguousNames,
  priceExclusion,
  emptyView,
  matchesView,
  quickView,
  scopedActivity,
} from '../src/portfolio';
import { Ask } from '../src/Ask';

Notifications.setNotificationHandler({
  handleNotification: async () => ({
    shouldPlaySound: true,
    shouldSetBadge: false,
    shouldShowBanner: true,
    shouldShowList: true,
  }),
});
const tabs = [
  ['Home', House],
  ['Domains', Globe2],
  ['Renewals', CalendarClock],
  ['Inbox', Inbox],
  ['Ask', Sparkles],
] as const;
type Tab = (typeof tabs)[number][0];
const web = (path: string) => Linking.openURL(origin + path);
const defaultPrefs = () => defaultsFor(zone());
function message(e: unknown) {
  return e instanceof Error ? e.message : 'Please try again.';
}
export default function Domains() {
  const c = useColorScheme() === 'dark' ? dark : light;
  const { layout, sensor, bar, measure } = useWorkspace();
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [tab, setTab] = useState<Tab>('Home');
  const [token, setToken] = useState('');
  const [profile, setProfile] = useState<Portfolio | null>(null);
  const [connected, setConnected] = useState(false);
  const [selected, setSelected] = useState('');
  const [conversation, setConversation] = useState<Inquiry | null>(null);
  const drafts = useRef(new Map<string, Draft>());
  const [view, setView] = useState(emptyView);
  const [accountId, setAccountId] = useState('');
  const accounts = useMemo(
    () => (profile ? accountRows(profile) : []),
    [profile?.rows, profile?.accounts],
  );
  const imports = useMemo(
    () => importedRegistrars(profile?.rows ?? []),
    [profile?.rows],
  );
  const sources = useMemo(() => [...accounts, ...imports], [accounts, imports]);
  const selectedAccount = accounts.find((a) => a.id === accountId);
  useEffect(() => {
    if (profile && accountId && !selectedAccount) {
      setView((v) => ({ ...v, account: accountId }));
      setAccountId('');
    }
  }, [profile, accountId, selectedAccount]);
  const holdingAccountTitle = (holding: Holding) =>
    accounts.find((account) => belongsTo(holding, account))?.title ??
    [holding.label, holding.account !== holding.label ? holding.account : '']
      .filter(Boolean)
      .join(' · ');
  const [settings, setSettings] = useState(false);
  const [preview, setPreview] =
    useState<Awaited<ReturnType<typeof readSummary>>>(null);
  useEffect(() => {
    if (!preview) return;
    const until = Math.min(preview.expires, preview.at + 86400000);
    const timer = setTimeout(
      () => setPreview(null),
      Math.max(0, until - Date.now()),
    );
    return () => clearTimeout(timer);
  }, [preview]);
  const [sheet, setSheet] = useState(false);
  const [query, setQuery] = useState('');
  const [filter, setFilter] = useState('All');
  const [alertLimit, setAlertLimit] = useState(5);
  const [renewalLimit, setRenewalLimit] = useState(25);
  const [days, setDays] = useState(30);
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [locked, setLocked] = useState(false);
  const [biometric, setBiometric] = useState(false);
  const [covered, setCovered] = useState(false);
  const [localCount, setLocalCount] = useState<number | null>(null);
  const [alertStatus, setAlertStatus] = useState<AlertStatus>('pending');
  const [prefs, setPrefs] = useState(defaultPrefs);
  const current = useRef('');
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const working = useRef(false);
  const activeAccount = token === 'sample' ? '' : token;
  const typing = useKeyboardVisible();
  // The keyboard reports screen coordinates. This view starts inside the safe area.
  const { top: safeTop } = useSafeAreaInsets();
  const [adding, setAdding] = useState<SetupPage | 'menu' | false>(false);

  function setup(path: SetupPage | 'menu') {
    Keyboard.dismiss();
    if (token === 'sample' || profile?.setupAccess) {
      setAdding(path);
      return;
    }
    Alert.alert(
      'Approve portfolio setup',
      'This phone was connected before native setup was available. Sign in once to allow adding domains and registrar accounts.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Sign in',
          onPress: () =>
            void action(async () => {
              const previous = token;
              const next = await signIn();
              reset();
              setBiometric(biometric);
              await enter(next);
              if (current.current === next) setAdding(path);
              await request(previous, { action: 'logout' }).catch(
                () => undefined,
              );
            }),
        },
      ],
    );
  }
  function navigate(destination: Tab) {
    Keyboard.dismiss();
    setAdding(false);
    setConversation(null);
    setTab(destination);
    setAlertLimit(destination === 'Home' ? 5 : 20);
    setRenewalLimit(25);
    setSettings(false);
    setSelected('');
    setNotice('');
    setError('');
    scroll.current?.scrollTo({ y: 0, animated: false });
  }
  function reset() {
    current.current = '';
    setPreview(null);
    drafts.current.clear();
    setAnswer(null);
    setAccountId('');
    setProfile(null);
    setToken('');
    setLocked(false);
    setBiometric(false);
    setConnected(false);
    setQuery('');
    setView(emptyView);
    setSheet(false);
    setFilter('All');
    setLocalCount(null);
    void scheduleLocal().catch(() => undefined);
    setAlertStatus('pending');
    setPrefs(defaultPrefs());
    navigate('Home');
  }
  async function action(fn: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await fn();
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        await clearSession();
        reset();
      }
      setError(message(e));
    } finally {
      working.current = false;
      setBusy(false);
    }
  }
  async function applyAlerts(
    session: string,
    result: Portfolio,
    run: Parameters<typeof syncAlerts>[3] = {},
  ) {
    const live = () => current.current === session;
    let updated = result;
    let canSchedule = false;
    try {
      const { status, preferences } = await syncAlerts(
        session,
        result,
        live,
        run,
      );
      if (!live()) return;
      canSchedule = status === 'local' || status === 'push';
      setAlertStatus(status);
      setPrefs(preferences);
      if (status === 'blocked') {
        if (run.manual)
          setNotice(
            'Allow notifications in phone settings before saving alerts.',
          );
      } else if (status !== 'pending') {
        updated = { ...result, preferences, pushEnrolled: status === 'push' };
        setProfile(updated);
        if (run.manual)
          setNotice(
            status === 'off' ? 'Alerts turned off.' : 'Alert settings saved.',
          );
      }
    } catch (e) {
      if (!live()) return;
      if (e instanceof ApiError && e.status === 401) throw e;
      setAlertStatus('pending');
      if (run.manual) throw e;
      canSchedule = !!result.preferences?.renewals;
      // A provider failure must not prevent a portfolio from opening.
    }
    const count = await scheduleLocal(canSchedule ? updated : undefined).catch(
      () => null,
    );
    if (live()) setLocalCount(count);
  }
  async function load(session: string, refreshToken = false) {
    if (!session || session === 'sample') return;
    const result = await request<Portfolio>(session, {
      action: 'portfolio',
      zone: zone(),
    });
    if (current.current !== session) return;
    setPreview(null);
    void cacheSummary(session, result).catch(() => undefined);
    setProfile(result);
    setPrefs(result.preferences ?? defaultPrefs());
    await applyAlerts(session, result, { refreshToken });
    return result;
  }
  const [pulling, setPulling] = useState(false);
  async function pullToRefresh() {
    if (working.current) return;
    setPulling(true);
    try {
      await refresh();
    } finally {
      setPulling(false);
    }
  }
  function refresh() {
    return action(async () => {
      await load(token);
    });
  }
  async function enter(session: string) {
    current.current = session;
    setToken(session);
    void readSummary(session)
      .then((v) => {
        if (current.current === session) setPreview(v);
      })
      .catch(() => undefined);
    void getGrant()
      .then((g) => {
        if (current.current === session) setConnected(!!g);
      })
      .catch(() => undefined);
    await load(session, true);
  }
  async function unlock() {
    const result = await LocalAuth.authenticateAsync({
      promptMessage: 'Unlock Domains',
    });
    if (!result.success) return;
    setLocked(false);
    const session = await getToken();
    if (session) await enter(session);
    else reset();
  }
  useEffect(() => {
    // A local browser preview has no native keychain or notification registration.
    if (Platform.OS === 'web') {
      setBusy(false);
      return;
    }
    void action(async () => {
      const session = await getToken();
      if (!session) return;
      if ((await Store.getItemAsync('domains-lock')) === 'yes') {
        setBiometric(true);
        setLocked(true);
        return;
      }
      await enter(session);
    });
    function tapped(response: Notifications.NotificationResponse) {
      const category = response.notification.request.content.data?.category;
      if (category === 'buyers' || category === 'renewals') {
        navigate(category === 'buyers' ? 'Inbox' : 'Renewals');
        if (current.current)
          void action(async () => {
            await load(current.current);
          });
      }
    }
    const last = Notifications.getLastNotificationResponse();
    if (last) {
      tapped(last);
      Notifications.clearLastNotificationResponse();
    }
    const listener =
      Notifications.addNotificationResponseReceivedListener(tapped);
    return () => listener.remove();
  }, []);
  useEffect(() => {
    // Dismissing a permission prompt only transitions through inactive.
    // Refresh once on a real background return, not again after sign-in.
    let backgrounded = AppState.currentState === 'background';
    const subscription = AppState.addEventListener('change', (state) => {
      setCovered(state !== 'active');
      if (state === 'background') {
        backgrounded = true;
        if (biometric) setLocked(true);
      }
      if (state === 'active' && backgrounded) {
        backgrounded = false;
        if (!biometric && activeAccount)
          void action(async () => {
            await load(activeAccount);
          });
      }
    });
    return () => subscription.remove();
  }, [biometric, activeAccount]);
  useEffect(() => {
    if (
      !activeAccount ||
      !profile?.pushEnrolled ||
      locked ||
      Platform.OS === 'web'
    )
      return;
    const listener = Notifications.addPushTokenListener((device) => {
      if (
        device.type !== Platform.OS ||
        !device.data ||
        current.current !== activeAccount
      )
        return;
      const replacement =
        (device.type === 'ios' ? 'apns:' : 'fcm:') + device.data;
      void action(() =>
        applyAlerts(activeAccount, profile, {
          replacement,
          refreshToken: true,
        }),
      );
    });
    return () => listener.remove();
  }, [activeAccount, profile, locked]);
  const expiry = profile?.sessionExpires;
  useEffect(() => {
    if (!expiry || !activeAccount || busy) return;
    const expire = () => {
      if (current.current !== activeAccount) return;
      reset();
      void clearSession().catch(() => undefined);
      setError('Phone access expired. Sign in again to restart alerts.');
    };
    const timer = setTimeout(expire, Math.max(0, expiry - Date.now()));
    return () => clearTimeout(timer);
  }, [activeAccount, expiry, busy]);
  const remote = remoteAvailable(profile?.pushPlatforms);

  const pending = useMemo(
    () => (profile ? attention(profile) : []),
    [profile?.reminders],
  );
  const due = useMemo(
    () => renewalRows(profile?.rows ?? [], tab === 'Home' ? 30 : days),
    [profile?.rows, tab, days],
  );
  const costs = useMemo(() => forecast(due), [due]);
  const duplicates = useMemo(() => ambiguousNames(due), [due]);
  const undated = useMemo(() => gaps(profile?.rows ?? []), [profile?.rows]);
  const uncertain = !!(
    undated.length ||
    profile?.incomplete ||
    profile?.reviewIncomplete ||
    accounts.some((a) => a.failed)
  );
  const expiryReview = (rows: Holding[]) =>
    activeAccount && profile?.setupAccess && profile.managementAccess ? (
      <ExpiryReview
        key={profile.workspace}
        rows={rows}
        token={activeAccount}
        covered={covered}
        busy={busy}
        run={action}
        refresh={() => load(activeAccount)}
      />
    ) : null;
  const dateReview =
    undated.length > 0 ? (
      <Panel>
        <Line
          title={undated.length + ' without a renewal or expiry date'}
          detail="Outside the forecast · Review domains"
          tone={c.warn}
          action={() => {
            setFilter('All');
            setAccountId('');
            setQuery('');
            setView({ ...emptyView, when: 'Undated' });
            navigate('Domains');
          }}
        />
        {expiryReview(undated)}
      </Panel>
    ) : null;
  const viewLabel = viewName(view, sources);
  const chipScroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  useEffect(() => {
    if (filter === 'All')
      chipScroll.current?.scrollTo({ x: 0, animated: false });
  }, [filter]);
  const draftView = useMemo(
    () => ({
      ...view,
      account: accountId || view.account,
      ...(filter === 'Manual'
        ? { auto: 'Off' }
        : filter === 'Unknown'
          ? { auto: 'Unknown' }
          : filter === 'Due soon'
            ? { when: '30 days' }
            : filter === 'Listed'
              ? { listing: 'Listed' }
              : {}),
    }),
    [view, accountId, filter],
  );
  const list = useMemo(
    () =>
      tab !== 'Domains' || filter === 'Activity'
        ? []
        : (filter === 'Archive'
            ? (profile?.archive ?? [])
            : (profile?.rows ?? [])
          )
            .filter((r) => {
              if (
                accountId &&
                (!selectedAccount || !belongsTo(r, selectedAccount))
              )
                return false;
              if (!matchesView(r, view)) return false;
              if (filter === 'Unknown' && r.auto !== null) return false;
              if (filter === 'Manual' && r.auto !== false) return false;
              if (filter === 'Listed' && !isListed(r)) return false;
              if (
                filter === 'Due soon' &&
                (!r.renewing || daysLeft(r) > 30 || daysLeft(r) < 0)
              )
                return false;
              return [r.name, r.label, r.account]
                .join(' ')
                .toLowerCase()
                .includes(query.trim().toLowerCase());
            })
            .sort((a, b) => a.name.localeCompare(b.name)),
    [
      tab,
      profile?.rows,
      profile?.archive,
      query,
      filter,
      accountId,
      selectedAccount,
      view,
    ],
  );

  const split = layout.split;
  const rail = !!bar;
  const showDetails = !!selected || !!conversation || settings;
  const fallback =
    split && !settings && !conversation
      ? tab === 'Domains'
        ? filter === 'Activity'
          ? undefined
          : list[0]
        : tab === 'Renewals'
          ? due[0]
          : undefined
      : undefined;
  const row = selected
    ? (profile?.rows.find((r) => r.key === selected) ??
      profile?.archive?.find((r) => r.key === selected))
    : fallback;
  const updateAnswer = useCallback(
    (next: Answer | null) => {
      setAnswer(next);
      if (tab === 'Ask') setSelected('');
    },
    [tab],
  );
  const reminder = profile?.reminders.find((r) => r.domain === row?.name);
  function showInquiry(inquiry: Inquiry) {
    Keyboard.dismiss();
    setSelected('');
    setSettings(false);
    if (!drafts.current.has(inquiry.id))
      drafts.current.set(inquiry.id, { text: '' });
    setConversation(inquiry);
  }
  function showAccount(id: string) {
    const imported = imports.some((group) => group.id === id);
    setQuery('');
    setView(imported ? { ...emptyView, account: id } : emptyView);
    setSheet(false);
    setFilter('All');
    setAccountId(imported ? '' : id);
    navigate('Domains');
  }
  function showRenewals() {
    setDays(30);
    navigate('Renewals');
  }
  const open = (r: Holding) => {
    Keyboard.dismiss();
    setConversation(null);
    setSettings(false);
    setSelected(r.key);
    setNotice('');
    setError('');
  };
  const openReminder = (r: Reminder) => {
    const records = profile?.rows.filter((row) => row.name === r.domain);
    if (records?.length === 1) open(records[0]);
    else {
      setView(emptyView);
      setSheet(false);
      setFilter('All');
      setAccountId('');
      setQuery(r.domain);
      navigate('Domains');
    }
  };
  function close() {
    if (!settings) setSelected('');
    setSettings(false);
    setError('');
    setNotice('');
  }
  async function signOut() {
    const session = activeAccount;
    reset();
    if (session) await logout(session);
  }
  async function mark(r: Reminder, value: 'expire' | 'handled' | null) {
    if (token === 'sample') {
      if (profile)
        setProfile({
          ...profile,
          reminders: profile.reminders.map((item) =>
            item.key === r.key
              ? { ...r, decision: value ? { value, revision: 'sample' } : null }
              : item,
          ),
        });
    } else {
      const cycle = value === 'expire' || r.decision?.value === 'expire';
      await request(token, {
        action: 'decision',
        value,
        key: cycle ? r.cycle : r.key,
        revision: r.decision?.revision ?? null,
        timeZone: zone(),
      });
      await load(token);
    }
    setNotice(
      value
        ? 'Reminder updated. The registrar controls renewal.'
        : 'Reminders resumed.',
    );
  }
  async function sync(r: Holding) {
    await request(token, {
      action: 'sync',
      accountId: r.accountId,
      registrar: r.registrar,
    });
    const updated = (await load(token))?.rows.find(
      (item) => item.key === r.key,
    );
    if (
      !updated ||
      updated.failed ||
      !updated.checked ||
      updated.checked <= (r.checked || 0)
    )
      throw Error(
        'Waiting for a new registrar observation. Check again later.',
      );
    setNotice(
      updated.expires && r.expires && updated.expires > r.expires
        ? 'The registrar now reports a later expiry.'
        : 'The registrar has not reported a later expiry yet.',
    );
  }
  const summary = (
    <View
      style={{
        backgroundColor: '#153f32',
        borderRadius: 24,
        padding: 21,
        gap: 10,
      }}
    >
      <View style={[styles.row, { justifyContent: 'space-between' }]}>
        <Label size={15} weight={500} color="#cae2d5">
          Next {days} days
        </Label>
        <CalendarDays color="#cbefc2" size={21} />
      </View>
      <Label size={30} weight={700} color="#fff" style={styles.title}>
        {costs.totals
          .map(([currency, amount]) => formatMoney(currency, amount))
          .join('\n') ||
          (due.length
            ? 'No estimates'
            : uncertain
              ? 'No confirmed dates'
              : 'Nothing due')}
      </Label>
      <Label color="#d7eadb" size={14}>
        {due.length} upcoming · {costs.unpriced} excluded from estimate
      </Label>
      {!!costs.duplicates && (
        <Label color="#ffd7a2" size={14}>
          Check duplicate holdings before budgeting.
        </Label>
      )}
    </View>
  );
  const alerts = (tab === 'Home' || tab === 'Renewals' || tab === 'Inbox') && (
    <>
      {profile?.reviewIncomplete && (
        <Label color={c.warn}>
          Renewal review is incomplete. Refresh or check the web portfolio.
        </Label>
      )}
      {accounts
        .filter((a) => a.failed)
        .map((a) => (
          <Line
            key={a.id}
            title={a.title + ' needs attention'}
            detail={checkedLabel(a.checked, a.failed)}
            action={() => {
              setAccountId(a.id);
              setView(emptyView);
              setSheet(false);
              setFilter('All');
              setQuery('');
              navigate('Domains');
            }}
          />
        ))}
      <Panel>
        {pending.slice(0, alertLimit).map((r) => (
          <Line
            key={r.key}
            title={r.domain}
            detail={
              r.stale
                ? 'Verify saved date'
                : r.stage === 'failure' || r.stage === 'past-expiry'
                  ? 'Check registrar'
                  : 'Review renewal'
            }
            tone={
              r.stale || r.stage === 'failure' || r.stage === 'past-expiry'
                ? c.warn
                : undefined
            }
            end={formatDate(r.date)}
            selected={split && row?.name === r.domain}
            action={() => openReminder(r)}
          />
        ))}
        {pending.length > alertLimit && (
          <Line
            title="Show more reminders"
            end={String(pending.length - alertLimit) + ' more'}
            action={() => setAlertLimit((n) => n + 20)}
          />
        )}
      </Panel>
    </>
  );
  const chips = (
    values: string[],
    active: string,
    choose: (v: string) => void,
  ) => (
    <ScrollView
      ref={tab === 'Domains' ? chipScroll : undefined}
      horizontal
      keyboardShouldPersistTaps="handled"
      style={{ flexGrow: 0, flexShrink: 1, minWidth: 0 }}
      showsHorizontalScrollIndicator={false}
      contentContainerStyle={{ gap: 8, paddingRight: 4 }}
    >
      {values.map((label) => (
        <Pressable
          key={label}
          accessibilityRole="button"
          accessibilityState={{ selected: label === active }}
          onPress={() => choose(label)}
          style={{
            paddingHorizontal: 15,
            minHeight: 44,
            borderRadius: 22,
            justifyContent: 'center',
            backgroundColor: label === active ? c.accent : c.wash,
          }}
        >
          <Label
            weight={600}
            size={14}
            color={label === active ? c.bg : c.accent}
          >
            {label}
          </Label>
        </Pressable>
      ))}
    </ScrollView>
  );
  const title = tab === 'Home' ? 'Portfolio' : tab;
  const feedback = (
    <>
      {!!error && <Label color={c.danger}>{error}</Label>}
      {!!notice && <Label color={c.accent}>{notice}</Label>}
    </>
  );
  const controls = profile && (
    <>
      {token === 'sample' && (
        <Label color={c.warn} size={14} weight={600}>
          Sample portfolio · Illustrative data
        </Label>
      )}
      {profile.incomplete && (
        <Label color={c.warn}>Some holdings could not be refreshed.</Label>
      )}
      {!!activeAccount && tab === 'Home' && !settings && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Notification settings"
          onPress={() => setSettings(true)}
          style={[styles.row, { minHeight: 44, gap: 8 }]}
        >
          <Bell size={17} color={c.muted} />
          <Label
            size={14}
            weight={500}
            style={{ flex: 1 }}
            color={alertStatus === 'blocked' ? c.warn : c.muted}
          >
            {
              {
                blocked: 'Allow notifications in Settings',
                off: 'Notifications off',
                pending: busy
                  ? 'Checking notifications…'
                  : 'Check notification setup',
                local:
                  localCount === null
                    ? 'Check local reminder setup'
                    : 'Local reminders',
                push:
                  prefs.renewals && prefs.buyers
                    ? 'Renewal and buyer alerts'
                    : prefs.renewals
                      ? 'Renewal alerts'
                      : 'Buyer alerts',
              }[alertStatus]
            }
            {(alertStatus === 'push' || alertStatus === 'local') &&
              (expiry
                ? ' · Sign in again by ' + new Date(expiry).toLocaleString()
                : ' · End date unavailable')}
          </Label>
          <ArrowUpRight size={16} color={c.muted} />
        </Pressable>
      )}
      {!(settings || row || selected) && feedback}
    </>
  );
  const detail = () => {
    if (settings && profile)
      return (
        <>
          {activeAccount ? (
            <>
              <Label weight={600} size={18}>
                Notifications
              </Label>
              {alertStatus === 'blocked' ? (
                <>
                  <Label color={c.warn} size={15}>
                    Notifications are off in your phone settings. Allow them to
                    receive alerts.
                  </Label>
                  <Button
                    title="Open notification settings"
                    subtle
                    onPress={() => void Linking.openSettings()}
                  />
                </>
              ) : alertStatus === 'pending' ? (
                <Label color={c.muted} size={15}>
                  {busy
                    ? 'Setting up notifications…'
                    : 'Could not confirm registration. Tap Save alerts to retry.'}
                </Label>
              ) : alertStatus === 'off' ? (
                <Label color={c.muted} size={15}>
                  Alerts are off on this phone.
                </Label>
              ) : remote ? (
                <Label color={c.accent} size={15}>
                  Push alerts are registered on this phone.
                </Label>
              ) : null}
              {!remote && (
                <Label color={c.muted} size={15}>
                  Renewal reminders run on this phone at 9 am. Open Domains to
                  refresh dates. Buyer alerts need remote push, which is still
                  being set up.
                </Label>
              )}
              {alertStatus === 'local' && profile.preferences?.renewals && (
                <Label
                  color={localCount === null ? c.warn : c.accent}
                  size={14}
                >
                  {localCount === null
                    ? 'Could not schedule reminders. Check system notification permissions.'
                    : localCount
                      ? localCount + ' reminder days scheduled on this phone.'
                      : 'No reminder dates before your sign-in expires.'}
                </Label>
              )}
              <Panel>
                {(['renewals', 'buyers', 'quiet'] as const).map((k) => (
                  <View key={k} style={[styles.row, { padding: 16 }]}>
                    <Label style={{ flex: 1 }}>
                      {
                        {
                          renewals: 'Renewal reminders',
                          buyers: 'Verified buyer activity',
                          quiet: 'Quiet hours · 10 pm – 8 am',
                        }[k]
                      }
                    </Label>
                    <Switch
                      accessibilityLabel={k}
                      disabled={busy || (k === 'buyers' && !remote)}
                      value={k === 'buyers' && !remote ? false : prefs[k]}
                      onValueChange={(v) => setPrefs({ ...prefs, [k]: v })}
                    />
                  </View>
                ))}
              </Panel>
              <Label size={14} color={c.muted}>
                Times use {zone()}. Alerts hide domain and buyer details. Sign
                in again when your session expires to keep alerts active.
              </Label>
              {!!expiry && (
                <Label color={c.muted} size={14}>
                  Phone access ends {new Date(expiry).toLocaleString()}.{' '}
                  {localCount === null && alertStatus === 'push'
                    ? 'The expiry warning could not be scheduled.'
                    : ''}
                </Label>
              )}
              <Button
                title="Renew phone access"
                subtle
                busy={busy}
                onPress={() =>
                  action(async () => {
                    const previous = token;
                    const next = await signIn(true);
                    reset();
                    setBiometric(biometric);
                    await request(previous, { action: 'logout' }).catch(
                      () => undefined,
                    );
                    await enter(next);
                  })
                }
              />
              <Button
                title="Save alerts"
                busy={busy}
                onPress={() =>
                  action(async () => {
                    await applyAlerts(token, profile, {
                      manual: {
                        ...prefs,
                        buyers: remote && prefs.buyers,
                        zone: zone(),
                      },
                    });
                  })
                }
              />
              {remote && alertStatus === 'push' && profile.pushEnrolled && (
                <Button
                  title="Send test notification"
                  subtle
                  disabled={busy}
                  onPress={() =>
                    action(async () => {
                      const status = await Notifications.getPermissionsAsync();
                      if (!status.granted)
                        throw Error(
                          'Allow notifications in system settings first.',
                        );
                      const result = await request<{ accepted: boolean }>(
                        token,
                        { action: 'testPush' },
                      );
                      if (result.accepted)
                        setNotice(
                          'Test accepted. Check this phone for a Domains notification.',
                        );
                    })
                  }
                />
              )}
              <Button
                subtle
                title={biometric ? 'Turn off app lock' : 'Turn on app lock'}
                onPress={() =>
                  action(async () => {
                    if (!(await LocalAuth.isEnrolledAsync()))
                      throw Error('Set up biometrics on your phone first.');
                    const check = await LocalAuth.authenticateAsync({
                      promptMessage: 'Confirm app lock',
                    });
                    if (check.success) {
                      await Store.setItemAsync(
                        'domains-lock',
                        biometric ? 'no' : 'yes',
                      );
                      setBiometric(!biometric);
                    }
                  })
                }
              />
              <Panel>
                <Line title="Add a domain" action={() => setup('add-domain')} />
                <Line
                  title="Connect a registrar"
                  action={() => setup('registrar')}
                />
                <Line
                  title="Manage MCP access"
                  action={() => web('/account/mcp')}
                />
                <Line title="Privacy" action={() => web('/privacy')} />
                <Line
                  title="Close and delete account"
                  action={() => web('/account/close')}
                />
              </Panel>
            </>
          ) : null}
          <Button
            title={activeAccount ? 'Sign out' : 'Exit preview'}
            onPress={() => action(signOut)}
            subtle
          />
        </>
      );
    if ((selected || row) && profile)
      return row ? (
        <>
          {split ? (
            <DomainHeading row={row} accountTitle={holdingAccountTitle(row)} />
          ) : (
            <Label size={29} weight={700}>
              {row.name}
            </Label>
          )}
          <Panel>
            {!split && (
              <Line
                title={holdingAccountTitle(row)}
                detail={row.imported ? 'Added manually' : 'Registrar account'}
              />
            )}
            {!dateOf(row) &&
              (row.imported &&
              !row.archive &&
              row.registrar !== 'parkio' &&
              activeAccount &&
              profile.setupAccess &&
              profile.managementAccess ? (
                expiryReview([row])
              ) : (
                <Line
                  title="Date needed"
                  detail="This domain is outside forecasts. Check the expiry with your registrar."
                />
              ))}
            {row.renewal && row.renewal === row.expires ? (
              <Line title="Renewal and expiry" end={formatDate(row.renewal)} />
            ) : (
              <>
                <Line title="Expiry" end={formatDate(row.expires)} />
                {row.renewal && (
                  <Line title="Renewal" end={formatDate(row.renewal)} />
                )}
              </>
            )}
            <Line
              title="Auto-renew"
              tone={row.auto === false ? c.warn : undefined}
              end={row.auto === null ? 'Unknown' : row.auto ? 'On' : 'Off'}
            />
            <Line
              title="Annual estimate"
              end={
                row.price
                  ? row.price.age === 'stale'
                    ? 'Outdated · Excluded'
                    : formatMoney(row.price.currency, row.price.amount)
                  : 'Unknown'
              }
              detail={
                row.price
                  ? [
                      row.price.source === 'api'
                        ? 'Registrar'
                        : row.price.source,
                      row.price.age === 'current' ? '' : row.price.age,
                      row.price.observed
                        ? new Date(row.price.observed).toLocaleDateString()
                        : '',
                    ]
                      .filter(Boolean)
                      .join(' · ')
                  : undefined
              }
            />
          </Panel>
          {row.provider && (
            <Button
              title={'Open ' + row.label}
              onPress={() => Linking.openURL(row.provider!)}
            />
          )}
          <Panel>
            {row.created && (
              <Line title="Registered" end={formatDate(row.created)} />
            )}
            <Line
              title="Inventory checked"
              detail={checkedLabel(row.checked, row.failed)}
              tone={row.failed ? c.warn : undefined}
            />
            <Line
              title="Public sale page"
              detail={publicSaleLabel(row.publicSale)}
            />
            {row.archive && (
              <Line
                title="Archive"
                end={row.archive.replace(/^./, (c) => c.toUpperCase())}
              />
            )}
            {row.imported && (
              <Line
                title="Public registration"
                end={
                  row.registered === true
                    ? 'Registered'
                    : row.registered === false
                      ? 'Unregistered'
                      : 'Unknown'
                }
              />
            )}
            <Line
              title="Marketplace"
              detail={
                row.markets.join(', ') || 'No active marketplace recorded'
              }
            />
          </Panel>
          {activeAccount && (
            <ManageDomain
              key={row.key}
              row={row}
              accountTitle={holdingAccountTitle(row)}
              token={activeAccount}
              profile={profile}
              refresh={() => load(activeAccount)}
              reconnect={() =>
                action(async () => {
                  const previous = token;
                  const next = await signIn();
                  reset();
                  setBiometric(biometric);
                  await enter(next);
                  await request(previous, { action: 'logout' }).catch(
                    () => undefined,
                  );
                })
              }
            />
          )}
          {row.canSync && (
            <Button
              title="Recheck this registrar account"
              busy={busy}
              onPress={() => action(() => sync(row))}
              subtle
            />
          )}
          {reminder && (
            <>
              <Label size={14} color={c.muted}>
                These controls only affect reminders. Confirm renewal and
                billing with your registrar.
              </Label>
              {reminder.decision ? (
                <Button
                  title="Resume reminders"
                  onPress={() => action(() => mark(reminder, null))}
                />
              ) : (
                <>
                  <Button
                    title="Mark handled"
                    subtle
                    onPress={() => action(() => mark(reminder, 'handled'))}
                  />
                  <Button
                    title="Mute this renewal cycle"
                    subtle
                    onPress={() => action(() => mark(reminder, 'expire'))}
                  />
                </>
              )}
            </>
          )}
        </>
      ) : (
        <Label>This holding is no longer in your portfolio.</Label>
      );
    return null;
  };
  const mainContent = () => {
    if (!profile) return null;
    if (tab === 'Inbox')
      return (
        <>
          <InboxList
            profile={profile}
            busy={busy}
            refresh={refresh}
            selectedId={conversation?.id}
            onOpen={showInquiry}
            enable={() =>
              action(async () => {
                const previous = token;
                const next = await signIn();
                reset();
                setBiometric(biometric);
                await enter(next);
                navigate('Inbox');
                await request(previous, { action: 'logout' }).catch(
                  () => undefined,
                );
              })
            }
            more={() =>
              action(async () => {
                const page = await request<{
                  items: Inquiry[];
                  cursor: string | null;
                }>(token, { action: 'inquiries', cursor: profile.inboxCursor });
                const ids = new Set(profile.inquiries.map((i) => i.id));
                setProfile({
                  ...profile,
                  inboxCursor: page.cursor,
                  inboxIncomplete: !!page.cursor,
                  inquiries: [
                    ...profile.inquiries,
                    ...page.items.filter((i) => !ids.has(i.id)),
                  ],
                });
              })
            }
          />
          <Label weight={600} size={18}>
            Renewal alerts
          </Label>
          {!pending.length && <Label color={c.muted}>No open reminders.</Label>}
          {alerts}
        </>
      );
    if (tab === 'Renewals')
      return (
        <>
          {chips(['30 days', '90 days', '365 days'], days + ' days', (v) => {
            setSelected('');
            setRenewalLimit(25);
            setDays(parseInt(v));
          })}
          {split ? (
            <View style={{ gap: 4 }}>
              <Label color={c.muted} size={14}>
                Estimated renewals · {due.length} upcoming
              </Label>
              <Label weight={700} size={23}>
                {costs.totals
                  .map(([currency, amount]) => formatMoney(currency, amount))
                  .join('\n') ||
                  (due.length
                    ? 'No estimates'
                    : uncertain
                      ? 'No confirmed dates'
                      : 'Nothing due')}
              </Label>
              {!!costs.unpriced && (
                <Label color={c.muted} size={14}>
                  {costs.unpriced} excluded from estimate
                </Label>
              )}
              {!!costs.duplicates && (
                <Label color={c.warn} size={14}>
                  Check duplicate holdings before budgeting.
                </Label>
              )}
            </View>
          ) : (
            <>
              {summary}
              {alerts}
            </>
          )}
          {dateReview}
          <Label weight={600} size={18}>
            Renewal calendar
          </Label>

          <Panel>
            {due
              .slice(0, renewalLimit)
              .map((r) =>
                split ? (
                  <HoldingItem
                    key={r.key}
                    excluded={priceExclusion(r, duplicates)}
                    item={r}
                    accountTitle={holdingAccountTitle(r)}
                    selected={r.key === row?.key}
                    open={open}
                  />
                ) : (
                  <DomainRow
                    key={r.key}
                    duplicates={duplicates}
                    row={r}
                    accountTitle={holdingAccountTitle(r)}
                    open={open}
                  />
                ),
              )}
            {due.length > renewalLimit && (
              <Line
                title="Show more renewals"
                end={String(due.length - renewalLimit) + ' more'}
                action={() => setRenewalLimit((n) => n + 25)}
              />
            )}
          </Panel>
          {split && !!due.length && alerts}
        </>
      );
    if (!profile.rows.length)
      return (
        <>
          <Label size={24} weight={600}>
            {profile.incomplete
              ? 'Waiting for inventory'
              : 'Bring in your first domain'}
          </Label>
          <Button title="Add a domain" onPress={() => setup('add-domain')} />
          <Button
            title="Connect a registrar"
            onPress={() => setup('registrar')}
            subtle
          />
          <Button
            title="Import a list"
            subtle
            onPress={() => setup('import')}
          />
          <Button title="Refresh portfolio" onPress={refresh} />
        </>
      );
    return (
      <PortfolioOverview
        profile={profile}
        accounts={accounts}
        imports={imports}
        showAll={() => showAccount('')}
        filter={showAccount}
        inbox={() => navigate('Inbox')}
        add={() => setup('registrar')}
        alerts={
          <>
            {dateReview}
            {alerts}
          </>
        }

        count={
          pending.length +
          accounts.filter((a) => a.failed).length +
          undated.length
        }
        forecastLink={
          !split ? (
            <Line
              title="Next 30 days"
              detail={
                due.length +
                ' upcoming' +
                (costs.unpriced ? ' · ' + costs.unpriced + ' excluded' : '')
              }
              end={
                costs.totals
                  .map(([unit, amount]) => '≈ ' + formatMoney(unit, amount))
                  .join('\n') || undefined
              }
              action={showRenewals}
            />
          ) : null
        }
      />
    );
  };
  const saved =
    preview &&
    preview.expires > Date.now() &&
    Date.now() - preview.at < 86400000
      ? preview
      : null;
  const signInActions = () => (
    <>
      {feedback}
      <Button
        title={token ? 'Retry portfolio' : 'Sign in to Domains'}
        busy={busy}
        onPress={() => action(async () => enter(token || (await signIn())))}
      />
      {token ? (
        <Button title="Sign out" subtle onPress={() => action(signOut)} />
      ) : (
        <Button
          title="Explore sample portfolio"
          disabled={busy}
          subtle
          onPress={() => {
            current.current = 'sample';
            setToken('sample');
            setError('');
            setProfile(sample());
          }}
        />
      )}
      <Pressable
        onPress={() => web('/privacy')}
        style={{ paddingVertical: 12 }}
      >
        <Label size={14} color={c.muted}>
          Privacy policy
        </Label>
      </Pressable>
    </>
  );
  const secondary = () => {
    if (!profile || (!split && !showDetails)) return null;
    if (conversation && !settings)
      return (
        <Conversation
          key={conversation.id}
          token={token}
          inquiry={conversation}
          draft={drafts.current.get(conversation.id)!}
          onBack={() => setConversation(null)}
          onExpired={() =>
            void action(async () => {
              await clearSession();
              reset();
              setError('Sign in again to open your inbox.');
            })
          }
          onUpdated={() => {
            if (current.current === token) void refresh();
          }}
          onBlocked={() => {
            drafts.current.delete(conversation.id);
            setProfile({
              ...profile,
              inquiries: profile.inquiries.filter(
                (i) => i.id !== conversation.id,
              ),
            });
            setConversation(null);
            setNotice('Sender blocked and marked as spam.');
          }}
        />
      );
    const showClose =
      settings ||
      (!!selected && (!split || (tab !== 'Domains' && tab !== 'Renewals')));
    const detailTitle = tab === 'Renewals' ? 'Renewal' : 'Domain';
    const context =
      tab === 'Ask' && answer ? (
        <Results answer={answer} rows={profile.rows} open={open} />
      ) : tab === 'Domains' ? (
        <>
          <Label weight={700} size={23}>
            No matching domains
          </Label>
          <Label color={c.muted}>
            Change the search or filter, or add a domain.
          </Label>
          <Button title="Add a domain" onPress={() => setup('add-domain')} />
        </>
      ) : tab === 'Inbox' ? (
        <>
          <Label weight={700} size={23}>
            Conversations
          </Label>
          <Label color={c.muted}>
            {profile.inquiries.length
              ? 'Choose a buyer inquiry to read and reply here.'
              : 'New verified inquiries will appear here.'}
          </Label>
          {profile.inquiries.slice(0, 1).map((i) => (
            <Panel key={i.id}>
              <Line
                title={i.domain}
                icon={<Mail size={19} color={c.accent} />}
                detail="Latest inquiry"
                action={profile.inboxAccess ? () => showInquiry(i) : undefined}
              />
            </Panel>
          ))}
        </>
      ) : tab === 'Renewals' ? (
        <>
          {summary}
          {alerts}
        </>
      ) : (
        <RenewalOverview
          uncertain={uncertain}
          due={due}
          days={tab === 'Home' ? 30 : days}
          open={open}
          onRenewals={showRenewals}
        />
      );
    return (
      <>
        {showClose && (
          <View style={[styles.row, { minHeight: 56, paddingHorizontal: 16 }]}>
            {showClose && !split && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Back"
                style={{ paddingVertical: 10 }}
                onPress={close}
              >
                <ChevronLeft size={25} color={c.ink} />
              </Pressable>
            )}
            <Label
              weight={600}
              size={split ? 16 : 22}
              color={split ? c.muted : c.ink}
              style={{ flex: 1 }}
            >
              {settings
                ? 'Settings'
                : split && tab === 'Ask'
                  ? 'Domain details'
                  : detailTitle}
            </Label>
            {showClose && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Close"
                style={{ padding: 11 }}
                onPress={close}
              >
                <X size={22} color={c.ink} />
              </Pressable>
            )}
          </View>
        )}
        <ScrollView
          key={settings ? 'settings' : (row?.key ?? tab)}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[
            styles.content,
            { paddingTop: split && !row ? 12 : 20 },
          ]}
          refreshControl={
            split ? undefined : (
              <RefreshControl refreshing={pulling} onRefresh={pullToRefresh} />
            )
          }
        >
          {(showClose || row) && feedback}
          {settings || row || selected ? detail() : context}
        </ScrollView>
      </>
    );
  };
  const navigation =
    profile && !locked && !typing && (split || !conversation) ? (
      <View
        style={[
          {
            flexDirection: rail ? 'column' : 'row',
            backgroundColor: c.card,
            borderColor: c.line,
          },
          bar
            ? {
                position: 'absolute',
                ...bar,
                borderRadius: bar.width / 2,
                borderWidth: bar.width >= 48 ? 1 : 0,
                padding: bar.width >= 48 ? 1 : 0,
              }
            : { borderTopWidth: 1, paddingVertical: 6 },
        ]}
      >
        {tabs.map(([name, Icon]) => {
          const active = tab === name;
          const color = active ? c.accent : c.muted;
          return (
            <Pressable
              key={name}
              accessibilityRole="tab"
              accessibilityLabel={name}
              accessibilityState={{ selected: active }}
              onPress={() => navigate(name)}
              style={{
                flex: 1,
                minHeight: rail ? undefined : 48,
                justifyContent: 'center',
                alignItems: 'center',
                gap: 3,
                borderRadius: rail ? 32 : 0,
                backgroundColor: rail && active ? c.wash : undefined,
              }}
            >
              <Icon size={23} color={color} strokeWidth={active ? 2.5 : 1.75} />
              {!rail && (
                <Label weight={active ? 700 : 500} size={12} color={color}>
                  {name}
                </Label>
              )}
            </Pressable>
          );
        })}
      </View>
    ) : null;
  return (
    <Theme.Provider value={c}>
      <View onLayout={measure} style={{ flex: 1, backgroundColor: c.bg }}>
        {sensor}
        <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
          <View style={{ flex: 1 }}>
            <KeyboardAvoidingView
              enabled={Platform.OS !== 'ios' || typing}
              keyboardVerticalOffset={safeTop}
              style={{ flex: 1 }}
              behavior="padding"
            >
              {locked ? (
                <View
                  style={[
                    styles.content,
                    { flex: 1, justifyContent: 'center' },
                  ]}
                >
                  <Button
                    title="Unlock Domains"
                    onPress={() => action(unlock)}
                  />
                  {feedback}
                  <Button
                    title="Sign out"
                    subtle
                    onPress={() =>
                      action(async () => {
                        const s = await getToken();
                        reset();
                        if (s) await logout(s);
                      })
                    }
                  />
                </View>
              ) : !profile ? (
                <Panes
                  layout={layout}
                  primary={
                    <ScrollView
                      contentContainerStyle={[
                        styles.content,
                        {
                          flexGrow: 1,
                          justifyContent: saved ? 'flex-start' : 'center',
                          gap: saved ? 14 : 22,
                        },
                      ]}
                    >
                      <Brand large={!saved} />
                      {busy && !saved ? (
                        <Label color={c.muted}>Opening portfolio…</Label>
                      ) : saved ? (
                        <>
                          <View
                            style={{
                              gap: 8,
                              padding: 17,
                              borderRadius: 20,
                              backgroundColor: '#153f32',
                            }}
                          >
                            <Label size={28} weight={700} color="#fff">
                              {saved.total.toLocaleString()}{' '}
                              {saved.total === 1 ? 'domain' : 'domains'}
                            </Label>
                            <Label size={14} color="#d4efde">
                              Saved {new Date(saved.at).toLocaleString()}
                            </Label>
                          </View>
                          {saved.counts && (
                            <Panel>
                              <Line
                                title="Due within 30 days"
                                end={String(saved.counts.due)}
                              />
                              <Line
                                title="Missing dates"
                                end={String(saved.counts.undated)}
                              />
                              {saved.counts.listed !== undefined && (
                                <Line
                                  title="Listed"
                                  end={String(saved.counts.listed)}
                                />
                              )}
                            </Panel>
                          )}
                          <Label color={c.muted}>
                            {busy
                              ? 'Refreshing portfolio…'
                              : 'Unable to refresh portfolio'}
                          </Label>
                        </>
                      ) : (
                        <>
                          <Label weight={700} size={39} style={styles.title}>
                            Your domain portfolio, in one place.
                          </Label>
                          <Label color={c.muted} size={18}>
                            Review upcoming renewals, follow buyer inquiries and
                            ask about your domains.
                          </Label>
                        </>
                      )}
                      {!split && !busy && signInActions()}
                    </ScrollView>
                  }
                  secondary={
                    split && !busy ? (
                      <ScrollView
                        contentContainerStyle={[
                          styles.content,
                          { flexGrow: 1, justifyContent: 'center', gap: 18 },
                        ]}
                      >
                        <Label size={26} weight={700}>
                          Open your portfolio
                        </Label>
                        {signInActions()}
                      </ScrollView>
                    ) : null
                  }
                />
              ) : (
                <>
                  {adding && (
                    <Setup
                      token={token}
                      start={adding}
                      accounts={accounts}
                      showAccount={showAccount}
                      covered={covered}
                      close={() => setAdding(false)}
                      expired={() =>
                        void action(async () => {
                          if (current.current !== token) return;
                          await clearSession();
                          reset();
                          setError('Sign in again to add domains.');
                        })
                      }
                      done={(result) => {
                        if (current.current !== token) return;
                        navigate('Home');
                        setAccountId('');
                        setQuery('');
                        setView(emptyView);
                        setSheet(false);
                        setFilter('All');
                        void action(async () => {
                          await load(token);
                          if (current.current === token) setNotice(result);
                        });
                      }}
                    />
                  )}
                  <View style={{ flex: 1 }}>
                    <Panes
                      layout={layout}
                      focus={
                        typing && layout.stacked ? !!conversation : showDetails
                      }
                      keyboard={typing}
                      primary={
                        <>
                          <View
                            style={[
                              styles.row,
                              {
                                paddingHorizontal: 16,
                                paddingVertical: 6,
                                gap: 5,
                              },
                            ]}
                          >
                            {title === 'Portfolio' ? (
                              <View style={{ flex: 1 }}>
                                <Brand />
                              </View>
                            ) : (
                              <Label
                                weight={700}
                                size={24}
                                style={{ flex: 1, letterSpacing: -0.6 }}
                              >
                                {title}
                              </Label>
                            )}
                            {(tab === 'Home' || tab === 'Domains') && (
                              <Pressable
                                accessibilityRole="button"
                                accessibilityLabel="Add to portfolio"
                                style={{
                                  height: 44,
                                  width: 44,
                                  alignItems: 'center',
                                  justifyContent: 'center',
                                  borderRadius: 22,
                                  backgroundColor: c.wash,
                                }}
                                onPress={() => {
                                  Keyboard.dismiss();
                                  setup('menu');
                                }}
                              >
                                <Plus size={24} color={c.accent} />
                              </Pressable>
                            )}
                            <Pressable
                              accessibilityRole="button"
                              accessibilityLabel={
                                settings ? 'Close settings' : 'Settings'
                              }
                              style={{ padding: 11 }}
                              onPress={
                                settings
                                  ? close
                                  : () => {
                                      Keyboard.dismiss();
                                      setSettings(true);
                                    }
                              }
                            >
                              {settings ? (
                                <X size={22} color={c.ink} />
                              ) : (
                                <Settings2 size={22} color={c.ink} />
                              )}
                            </Pressable>
                          </View>
                          <View
                            style={{
                              flex: 1,
                              display: tab === 'Ask' ? 'flex' : 'none',
                            }}
                          >
                            <Ask
                              key={profile.workspace}
                              token={token}
                              rows={profile.rows}
                              connected={connected}
                              setConnected={setConnected}
                              open={open}
                              typing={typing}
                              onAnswer={updateAnswer}
                              expandedLayout={split}
                              onExpired={() =>
                                void action(async () => {
                                  await clearSession();
                                  reset();
                                  setError('Sign in again to open Ask.');
                                })
                              }
                            />
                          </View>
                          {tab === 'Ask' ? null : tab === 'Domains' ? (
                            <View
                              style={{
                                flex: 1,
                                paddingHorizontal: 18,
                                gap: 12,
                              }}
                            >
                              {controls}
                              <Views
                                key={profile.workspace}
                                workspace={profile.workspace}
                                accounts={sources}
                                visible={sheet && !covered && !locked}
                                value={draftView}
                                close={() => setSheet(false)}
                                apply={(v) => {
                                  setFilter('All');
                                  setSelected('');
                                  setAccountId('');
                                  setView(v);
                                  setSheet(false);
                                }}
                              />
                              {selectedAccount && (
                                <View
                                  style={[
                                    styles.row,
                                    {
                                      borderRadius: 14,
                                      paddingHorizontal: 14,
                                      backgroundColor: c.wash,
                                    },
                                  ]}
                                >
                                  <View
                                    style={{
                                      flex: 1,
                                      paddingVertical: 10,
                                      gap: 4,
                                    }}
                                  >
                                    <Label weight={600}>
                                      {selectedAccount.title}
                                    </Label>
                                    <Label size={13} color={c.muted}>
                                      {checkedLabel(
                                        selectedAccount.checked,
                                        selectedAccount.failed,
                                      )}
                                    </Label>
                                  </View>
                                  <Pressable
                                    style={{ padding: 12 }}
                                    accessibilityLabel="Clear registrar filter"
                                    accessibilityRole="button"
                                    onPress={() => {
                                      setSelected('');
                                      setAccountId('');
                                    }}
                                  >
                                    <X size={20} color={c.accent} />
                                  </Pressable>
                                </View>
                              )}
                              <View style={[styles.row, { gap: 8 }]}>
                                <View
                                  style={{ flex: 1, justifyContent: 'center' }}
                                >
                                  <TextInput
                                    accessibilityLabel="Search domains"
                                    returnKeyType="search"
                                    submitBehavior="blurAndSubmit"
                                    onSubmitEditing={Keyboard.dismiss}
                                    spellCheck={false}
                                    autoComplete="off"
                                    placeholder={
                                      typing
                                        ? 'Search domains'
                                        : 'Search domains or registrars'
                                    }
                                    placeholderTextColor={c.muted}
                                    autoCapitalize="none"
                                    autoCorrect={false}
                                    value={query}
                                    onChangeText={(value) => {
                                      setSelected('');
                                      setQuery(value);
                                    }}
                                    style={[
                                      styles.input,
                                      {
                                        color: c.ink,
                                        paddingRight: query ? 44 : 14,
                                        backgroundColor: c.card,
                                        borderColor: c.line,
                                      },
                                    ]}
                                  />
                                  {!!query && (
                                    <Pressable
                                      accessibilityRole="button"
                                      accessibilityLabel="Clear search"
                                      style={{
                                        position: 'absolute',
                                        right: 0,
                                        padding: 12,
                                      }}
                                      onPress={() => {
                                        setSelected('');
                                        setQuery('');
                                      }}
                                    >
                                      <X size={20} color={c.muted} />
                                    </Pressable>
                                  )}
                                </View>
                                {typing && (
                                  <Pressable
                                    accessibilityRole="button"
                                    style={{
                                      paddingVertical: 13,
                                      paddingHorizontal: 4,
                                    }}
                                    onPress={Keyboard.dismiss}
                                  >
                                    <Label color={c.accent} weight={600}>
                                      Done
                                    </Label>
                                  </Pressable>
                                )}
                              </View>
                              {(!typing || filter !== 'All') && (
                                <View>
                                  <View style={styles.row}>
                                    <Pressable
                                      accessibilityRole="button"
                                      accessibilityLabel="Filter domains"
                                      onPress={() => {
                                        Keyboard.dismiss();
                                        setSheet(true);
                                      }}
                                      style={{
                                        minHeight: 44,
                                        paddingHorizontal: 10,
                                        justifyContent: 'center',
                                        borderRadius: 12,
                                        backgroundColor: viewLabel
                                          ? c.accent
                                          : c.card,
                                      }}
                                    >
                                      <Label
                                        size={14}
                                        color={viewLabel ? c.bg : c.accent}
                                        weight={600}
                                      >
                                        Filters
                                      </Label>
                                    </Pressable>
                                    {chips(
                                      [
                                        'All',
                                        'Due soon',
                                        'Manual',
                                        'Unknown',
                                        'Listed',
                                        'Archive',
                                        'Activity',
                                      ],
                                      filter,
                                      (v) => {
                                        setSelected('');
                                        setView(quickView);
                                        setFilter(v);
                                      },
                                    )}
                                  </View>
                                  {!!viewLabel && (
                                    <Pressable
                                      accessibilityRole="button"
                                      accessibilityLabel="Clear filters"
                                      style={{
                                        minHeight: 44,
                                        justifyContent: 'center',
                                      }}
                                      onPress={() => {
                                        setView(emptyView);
                                        setSelected('');
                                      }}
                                    >
                                      <Label size={14} color={c.accent}>
                                        {viewLabel} · Clear ×
                                      </Label>
                                    </Pressable>
                                  )}
                                </View>
                              )}
                              {view.when === 'Undated' &&
                                !typing &&
                                expiryReview(list)}
                              {filter === 'Activity' ? (
                                <FlatList
                                  data={scopedActivity(
                                    profile,
                                    accountId || view.account,
                                  ).filter((event) =>
                                    event.domain.includes(
                                      query.trim().toLowerCase(),
                                    ),
                                  )}
                                  keyExtractor={(event) => event.id}
                                  refreshing={pulling}
                                  onRefresh={pullToRefresh}
                                  renderItem={({ item }) => {
                                    const candidates = [
                                      ...profile.rows,
                                      ...(profile.archive ?? []),
                                    ].filter(
                                      (r) =>
                                        r.name === item.domain &&
                                        (!item.accountId ||
                                          r.accountId === item.accountId),
                                    );
                                    const holding =
                                      candidates.length === 1
                                        ? candidates[0]
                                        : undefined;
                                    return (
                                      <Line
                                        title={item.domain}
                                        detail={(
                                          item.setting ?? item.type
                                        ).replaceAll('-', ' ')}
                                        end={formatDate(
                                          item.date ??
                                            new Date(item.createdAt)
                                              .toISOString()
                                              .slice(0, 10),
                                        )}
                                        action={
                                          holding
                                            ? () => open(holding)
                                            : undefined
                                        }
                                      />
                                    );
                                  }}
                                  ListEmptyComponent={
                                    <Label size={14} color={c.muted}>
                                      No recent activity.
                                    </Label>
                                  }
                                />
                              ) : (
                                <>
                                  <Label size={14} color={c.muted}>
                                    {list.length}{' '}
                                    {list.length === 1 ? 'holding' : 'holdings'}
                                  </Label>
                                  <FlatList
                                    data={list}
                                    keyboardDismissMode={
                                      Platform.OS === 'ios'
                                        ? 'interactive'
                                        : 'on-drag'
                                    }
                                    keyboardShouldPersistTaps="handled"
                                    keyExtractor={(r) => r.key}
                                    renderItem={({ item }) =>
                                      split ? (
                                        <HoldingItem
                                          item={item}
                                          accountTitle={holdingAccountTitle(
                                            item,
                                          )}
                                          selected={item.key === row?.key}
                                          open={open}
                                        />
                                      ) : (
                                        <DomainRow
                                          row={item}
                                          accountTitle={holdingAccountTitle(
                                            item,
                                          )}
                                          open={open}
                                        />
                                      )
                                    }
                                    refreshing={pulling}
                                    onRefresh={pullToRefresh}
                                    ListEmptyComponent={
                                      selectedAccount &&
                                      !query &&
                                      filter === 'All' ? (
                                        <View
                                          style={{ gap: 12, paddingTop: 10 }}
                                        >
                                          <Label color={c.muted}>
                                            No domains are saved for this
                                            account.
                                          </Label>
                                          <Button
                                            title="Recheck registrar"
                                            busy={busy}
                                            onPress={() =>
                                              action(async () => {
                                                await request(token, {
                                                  action: 'sync',
                                                  registrar:
                                                    selectedAccount.registrar,
                                                  accountId: selectedAccount.id,
                                                });
                                                await load(token);
                                              })
                                            }
                                          />
                                        </View>
                                      ) : (
                                        <Label>
                                          No matching holdings. Clear filters or
                                          change your search.
                                        </Label>
                                      )
                                    }
                                  />
                                </>
                              )}
                            </View>
                          ) : (
                            <ScrollView
                              ref={scroll}
                              keyboardShouldPersistTaps="handled"
                              refreshControl={
                                <RefreshControl
                                  refreshing={pulling}
                                  onRefresh={pullToRefresh}
                                />
                              }
                              contentContainerStyle={styles.content}
                            >
                              {controls}
                              {mainContent()}
                            </ScrollView>
                          )}
                        </>
                      }
                      secondary={secondary()}
                    />
                    {!rail && navigation}
                  </View>
                </>
              )}
              {covered && (
                <View
                  style={{
                    position: 'absolute',
                    top: 0,
                    left: 0,
                    right: 0,
                    bottom: 0,
                    backgroundColor: c.bg,
                  }}
                />
              )}
            </KeyboardAvoidingView>
          </View>
        </SafeAreaView>
        {rail && !covered && navigation}
      </View>
    </Theme.Provider>
  );
}
