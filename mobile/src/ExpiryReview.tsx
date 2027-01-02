import { useRef, useState } from 'react';
import { Modal, ScrollView, View, Pressable } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { ApiError, request } from './client';
import { Button, Panel, Label, Line, styles, useColors } from './ui';
import { type Holding, formatDate } from './portfolio';
import { suggestedExpiry } from './expiry';
import { today } from './portfolio';

type Item = {
  domain: string;
  date?: string;
  proof?: string;
  source?: 'WHOIS' | 'RDAP';
  reason?: string;
};
export function ExpiryReview({
  rows,
  token,
  refresh,
  covered,
  run,
  busy,
}: {
  rows: Holding[];
  token: string;
  refresh: () => Promise<unknown>;
  covered: boolean;
  busy: boolean;
  run: (fn: () => Promise<void>) => Promise<void>;
}) {
  const colors = useColors();
  const [queue, setQueue] = useState<string[]>([]),
    [items, setItems] = useState<Item[]>([]),
    [chosen, select] = useState<string[]>([]),
    [error, fail] = useState(''),
    [status, notify] = useState('');
  const offset = useRef(0);
  const available = rows
    .filter(
      (r) =>
        r.imported &&
        !r.archive &&
        !r.expires &&
        !r.renewal &&
        r.registrar !== 'parkio',
    )
    .map((r) => r.name);
  const close = () => {
    setQueue([]);
    setItems([]);
    select([]);
    fail('');
    notify('');
    offset.current = 0;
  };
  const start = () => {
    close();
    setQueue([...new Set(available)]);
  };
  const batch = queue.slice(offset.current, offset.current + 8);
  async function check() {
    fail('');
    notify('');
    try {
      const reply = await request<{ results: Item[] }>(token, {
        action: 'registryExpiries',
        review: { mode: 'check', names: batch },
      });
      const checked = reply.results.map((item) =>
        item.date &&
        item.proof &&
        suggestedExpiry(
          item.domain,
          {
            status: 'found',
            source: item.source,
            row: { domain: item.domain, expirationDate: item.date },
          },
          today(),
        )
          ? item
          : { domain: item.domain, reason: item.reason ?? 'No current date' },
      );
      offset.current += batch.length;
      setItems(checked);
      select(checked.filter((i) => 'proof' in i).map((i) => i.domain));
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) throw e;
      fail(e instanceof Error ? e.message : 'Could not check dates.');
    }
  }
  async function save() {
    fail('');
    const rows = items
      .filter((r) => chosen.includes(r.domain))
      .map(({ domain, date, proof }) => ({ domain, date, proof }));
    try {
      const reply = await request<{ saved: number }>(token, {
        action: 'registryExpiries',
        review: { mode: 'save', items: rows },
      });
      select([]);
      setItems([]);
      notify(
        'Saved ' +
          reply.saved +
          ' expiry ' +
          (reply.saved === 1 ? 'date' : 'dates') +
          '.',
      );
      try {
        await refresh();
      } catch (e) {
        if (e instanceof ApiError && e.status === 401) throw e;
        fail('Dates saved. Pull to refresh your portfolio.');
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) throw e;
      fail(
        e instanceof Error
          ? e.message
          : 'Save unconfirmed. Refresh before retrying.',
      );
    }
  }
  return (
    <>
      {!!available.length && (
        <Line
          title="Check missing dates"
          detail={available.length + ' imported · Review before saving'}
          action={busy ? undefined : start}
        />
      )}
      <Modal
        visible={!!queue.length}
        onRequestClose={() => {
          if (!busy) close();
        }}
        presentationStyle="pageSheet"
        animationType="slide"
      >
        <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
          {!covered && (
            <>
              <ScrollView contentContainerStyle={styles.content}>
                <View style={styles.row}>
                  <Label size={22} weight={700} style={{ flex: 1 }}>
                    Check missing dates
                  </Label>
                  <Button title="Done" subtle onPress={close} disabled={busy} />
                </View>
                <Label color={colors.muted}>
                  Only the names shown are sent to public registries. Select
                  dates to fill in your portfolio. Billing and auto-renew stay
                  unchanged.
                </Label>
                {!!status && <Label color={colors.accent}>{status}</Label>}
                {!!error && <Label color={colors.danger}>{error}</Label>}
                <Panel>
                  {items.length
                    ? items.map((r) =>
                        r.date && r.proof ? (
                          <Pressable
                            key={r.domain}
                            accessibilityRole="checkbox"
                            accessibilityState={{
                              checked: chosen.includes(r.domain),
                            }}
                            disabled={busy}
                            onPress={() =>
                              select((p) =>
                                p.includes(r.domain)
                                  ? p.filter((n) => n !== r.domain)
                                  : [...p, r.domain],
                              )
                            }
                            style={[styles.row, { padding: 16 }]}
                          >
                            <View style={{ flex: 1, gap: 5 }}>
                              <Label weight={600}>{r.domain}</Label>
                              <Label color={colors.muted}>
                                {r.source} · {formatDate(r.date)}
                              </Label>
                            </View>
                            <Label color={colors.accent}>
                              {chosen.includes(r.domain)
                                ? '✓ Selected'
                                : 'Select'}
                            </Label>
                          </Pressable>
                        ) : (
                          <Line
                            key={r.domain}
                            title={r.domain}
                            detail={r.reason}
                          />
                        ),
                      )
                    : batch.map((name) => <Line key={name} title={name} />)}
                </Panel>
                {items.length > 0 && (
                  <Button
                    title="Check these names again"
                    subtle
                    disabled={busy}
                    onPress={() => {
                      offset.current -= items.length;
                      setItems([]);
                      select([]);
                      fail('');
                    }}
                  />
                )}
                {items.length > 0 && batch.length > 0 && (
                  <Button
                    title="Skip to next group"
                    subtle
                    disabled={busy || !!chosen.length}
                    onPress={() => {
                      setItems([]);
                      select([]);
                      fail('');
                    }}
                  />
                )}
              </ScrollView>
              <View style={{ padding: 16 }}>
                {items.length ? (
                  <Button
                    title={'Save selected dates (' + chosen.length + ')'}
                    disabled={!chosen.length || busy}
                    busy={busy}
                    onPress={() => void run(save)}
                  />
                ) : batch.length ? (
                  <Button
                    title={
                      'Check ' +
                      batch.length +
                      (batch.length === 1 ? ' domain' : ' domains')
                    }
                    busy={busy}
                    onPress={() => void run(check)}
                  />
                ) : (
                  <Button
                    title="Back to portfolio"
                    onPress={close}
                    disabled={busy}
                  />
                )}
              </View>
            </>
          )}
        </SafeAreaView>
      </Modal>
    </>
  );
}
