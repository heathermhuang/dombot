import { useEffect, useRef, useState } from 'react';
import {
  TextInput,
  View,
  Pressable,
  Linking,
  Keyboard,
  Platform,
  ScrollView,
  ActivityIndicator,
} from 'react-native';
import { ArrowUp, SquarePen, ArrowUpRight } from 'lucide-react-native';
import { ask, ApiError, connectAsk, forgetGrant, origin } from './client';
import {
  type Answer,
  type Holding,
  formatDate,
  formatMoney,
  prompts,
} from './portfolio';
import { useColors, Label, Panel, Line, Button, styles } from './ui';
import { describe, sampleAnswer } from './chat';
import { Mark } from './Brand';

type Turn = {
  question: string;
  answer?: Answer;
  error?: string;
  expanded?: boolean;
};
export function Ask({
  onAnswer,
  expandedLayout,
  token,
  connected,
  setConnected,
  rows,
  open,
  typing,
  onExpired,
}: {
  token: string;
  onAnswer: (a: Answer | null) => void;
  expandedLayout: boolean;
  connected: boolean;
  setConnected: (v: boolean) => void;
  rows: Holding[];
  open: (r: Holding) => void;
  typing: boolean;
  onExpired: () => void;
}) {
  const c = useColors();
  const sample = token === 'sample';
  const [question, setQuestion] = useState('');
  const [turns, setTurns] = useState<Turn[]>([]);
  useEffect(() => {
    onAnswer(turns.at(-1)?.answer ?? null);
  }, [turns, onAnswer]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const follow = useRef(true);
  const latestTop = useRef(0);
  const previous = turns
    .slice()
    .reverse()
    .find((t) => t.answer)?.answer?.criteria;
  function update(i: number, patch: Partial<Turn>) {
    setTurns((items) =>
      items.map((t, j) => (i === j ? { ...t, ...patch } : t)),
    );
  }
  async function run(prompt: string, more?: number) {
    if (busy) return;
    Keyboard.dismiss();
    const q = prompt.trim();
    const prior = more !== undefined ? turns[more].answer : undefined;
    const index = more ?? turns.length;
    follow.current = more === undefined;
    setBusy(true);
    setError('');
    if (!prior && q) {
      setTurns([...turns, { question: q }]);
      setQuestion('');
    }
    try {
      if (!sample && !connected) {
        await connectAsk();
        setConnected(true);
      }
      if (!q) return;
      const answer = sample
        ? sampleAnswer(q, rows, previous)
        : await ask(token, q, prior?.criteria ?? previous, prior?.rows.length);
      if (prior) {
        if (!answer.rows.length || answer.total !== prior.total)
          throw Error(
            'Your portfolio changed. Ask the question again for updated results.',
          );
        answer.rows = [...prior.rows, ...answer.rows];
        answer.incomplete ||= prior.incomplete;
      }
      update(index, { answer, error: undefined });
    } catch (e) {
      if (e instanceof ApiError && e.status === 401) {
        onExpired();
        return;
      }
      if (e instanceof ApiError && e.status === 403) {
        await forgetGrant();
        setConnected(false);
      }
      const message = e instanceof Error ? e.message : 'Please try again.';
      if (q) update(index, { error: message });
      else setError(message);
    } finally {
      setBusy(false);
    }
  }
  function end() {
    if (follow.current)
      scroll.current?.scrollTo({
        y: Math.max(0, latestTop.current - 10),
        animated: false,
      });
  }
  return (
    <View style={{ flex: 1 }}>
      <ScrollView
        ref={scroll}
        onScrollBeginDrag={() => {
          follow.current = false;
        }}
        onContentSizeChange={end}
        onLayout={end}
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        keyboardShouldPersistTaps="handled"
        contentContainerStyle={{
          paddingHorizontal: 18,
          paddingBottom: 14,
          gap: 18,
          flexGrow: 1,
        }}
      >
        <View style={[styles.row, { minHeight: 44 }]}>
          <Label size={13} color={c.muted} style={{ flex: 1 }}>
            {sample
              ? 'Sample portfolio · Offline'
              : connected
                ? 'Portfolio connected · Read only'
                : 'Read-only portfolio access'}
          </Label>
          {!!turns.length && (
            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={() => {
                latestTop.current = 0;
                setTurns([]);
                setQuestion('');
                setError('');
              }}
              style={[styles.row, { minHeight: 44, gap: 6 }]}
            >
              <SquarePen size={17} color={c.accent} />
              <Label size={14} weight={600} color={c.accent}>
                New chat
              </Label>
            </Pressable>
          )}
        </View>
        {!sample && !connected && (
          <View style={{ gap: 10 }}>
            <Label weight={600} size={19}>
              Connect your portfolio
            </Label>
            <Label size={15} color={c.muted}>
              Enable MCP in settings, then approve read-only access. Cloudflare
              AI can interpret your question and earlier filters. Keep passwords
              and keys out of chat.
            </Label>

            <Button
              title="Open MCP settings"
              onPress={() => Linking.openURL(origin + '/account/mcp')}
            />
            <Button
              title="Connect Ask"
              subtle
              onPress={() => run('')}
              busy={busy}
            />
          </View>
        )}
        {!!error && <Label color={c.danger}>{error}</Label>}
        {!turns.length && (
          <View style={{ gap: 14, justifyContent: 'center', flexGrow: 1 }}>
            <Mark size={44} />
            <Label size={25} weight={700} style={styles.title}>
              What would you like to know?
            </Label>
            <Panel>
              {prompts.slice(0, 3).map((p) => (
                <Pressable
                  accessibilityRole="button"
                  key={p}
                  onPress={() => run(p)}
                  disabled={busy}
                  style={[
                    styles.row,
                    {
                      padding: 14,
                      minHeight: 52,
                      borderBottomWidth: 1,
                      borderColor: c.line,
                    },
                  ]}
                >
                  <Label style={{ flex: 1 }} weight={500} size={15}>
                    {p}
                  </Label>
                  <ArrowUpRight size={18} color={c.accent} />
                </Pressable>
              ))}
            </Panel>
          </View>
        )}
        {turns.map(
          ({ question: q, answer: a, error: problem, expanded }, i) => (
            <View
              key={i}
              style={{ gap: 12 }}
              onLayout={(e) => {
                if (i === turns.length - 1) {
                  latestTop.current = e.nativeEvent.layout.y;
                  end();
                }
              }}
            >
              <View
                style={{
                  backgroundColor: c.wash,
                  paddingVertical: 11,
                  paddingHorizontal: 15,
                  borderRadius: 19,
                  borderBottomRightRadius: 5,
                  maxWidth: '92%',
                  alignSelf: 'flex-end',
                }}
              >
                <Label weight={500}>{q}</Label>
              </View>
              {!!a && (
                <>
                  <View style={[styles.row, { alignItems: 'flex-start' }]}>
                    <Mark size={28} />
                    <Label style={{ flex: 1, lineHeight: 23 }}>
                      {describe(a)}
                    </Label>
                  </View>
                  {a.incomplete && (
                    <Label color={c.warn} size={14}>
                      Some registrar data is missing or out of date. Check
                      before renewing.
                    </Label>
                  )}
                  {(!expandedLayout || i !== turns.length - 1) && (
                    <>
                      {!!a.rows.length && (
                        <Panel>
                          {a.rows
                            .slice(0, expanded ? undefined : 2)
                            .map((r, j) => {
                              const row = rows.find(
                                (h) =>
                                  h.name === r.domainName &&
                                  (r.accountId
                                    ? h.accountId === r.accountId
                                    : h.imported),
                              );
                              return (
                                <Line
                                  key={j}
                                  title={r.domainName}
                                  detail={[
                                    formatDate(r.expirationDate),
                                    'Auto-renew ' +
                                      (r.autoRenew === null
                                        ? 'unknown'
                                        : r.autoRenew
                                          ? 'on'
                                          : 'off'),
                                    expanded &&
                                    r.renewalPrice &&
                                    r.renewalPrice.priceAge !== 'stale'
                                      ? '\n≈ ' +
                                        formatMoney(
                                          r.renewalPrice.currency,
                                          r.renewalPrice.amount,
                                        )
                                      : '',
                                  ]
                                    .filter(Boolean)
                                    .join(' · ')
                                    .replace(' · \n', '\n')}
                                  action={row ? () => open(row) : undefined}
                                />
                              );
                            })}
                        </Panel>
                      )}
                      {a.rows.length > 2 && (
                        <Button
                          subtle
                          title={
                            expanded
                              ? 'Show fewer'
                              : a.rows.length === a.total
                                ? 'View all ' + a.total
                                : 'Show ' + a.rows.length + ' domains'
                          }
                          onPress={() => {
                            follow.current = false;
                            update(i, { expanded: !expanded });
                          }}
                        />
                      )}
                    </>
                  )}
                  {((expandedLayout && i === turns.length - 1) ||
                    expanded ||
                    a.rows.length <= 2) &&
                    a.rows.length < a.total && (
                      <Button
                        subtle
                        disabled={busy}
                        title="Load more domains"
                        onPress={() => run(q, i)}
                      />
                    )}
                </>
              )}
              {!!problem && (
                <>
                  <Label color={c.warn}>{problem}</Label>
                  <Button
                    subtle
                    disabled={busy}
                    title={a ? 'Retry loading' : 'Edit question'}
                    onPress={() => (a ? run(q, i) : setQuestion(q))}
                  />
                </>
              )}
            </View>
          ),
        )}
        {busy && (
          <View style={styles.row}>
            <ActivityIndicator color={c.accent} />
            <Label color={c.muted}>Checking your portfolio…</Label>
          </View>
        )}
        {!busy && previous && (
          <View style={[styles.row, { flexWrap: 'wrap' }]}>
            {[
              previous.autoRenew === undefined
                ? 'Only those with auto-renew off?'
                : 'What about 7 days?',
            ].map((q) => (
              <Pressable
                key={q}
                accessibilityRole="button"
                onPress={() => run(q)}
                style={{
                  paddingHorizontal: 12,
                  minHeight: 44,
                  justifyContent: 'center',
                  borderRadius: 20,
                  borderColor: c.line,
                  borderWidth: 1,
                }}
              >
                <Label color={c.accent} size={14} weight={600}>
                  {q}
                </Label>
              </Pressable>
            ))}
          </View>
        )}
      </ScrollView>
      <View
        style={[
          styles.row,
          {
            paddingHorizontal: 14,
            paddingVertical: 10,
            backgroundColor: c.bg,
            gap: 8,
          },
        ]}
      >
        <TextInput
          accessibilityLabel="Ask a portfolio question"
          value={question}
          onChangeText={setQuestion}
          onFocus={() => {
            follow.current = true;
            end();
          }}
          maxLength={360}
          placeholder={
            previous ? 'Ask a follow-up…' : 'Ask about your domains…'
          }
          placeholderTextColor={c.muted}
          returnKeyType="send"
          submitBehavior="submit"
          onSubmitEditing={() => {
            if (question.trim()) void run(question);
          }}
          multiline
          style={[
            styles.input,
            {
              flex: 1,
              maxHeight: 112,
              backgroundColor: c.card,
              borderColor: c.line,
              color: c.ink,
            },
          ]}
        />
        {typing && !question.trim() ? (
          <Pressable
            accessibilityRole="button"
            onPress={Keyboard.dismiss}
            style={{ paddingVertical: 14 }}
          >
            <Label weight={600} color={c.accent}>
              Done
            </Label>
          </Pressable>
        ) : (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send question"
            disabled={busy || !question.trim()}
            onPress={() => run(question)}
            style={{
              borderRadius: 24,
              height: 48,
              width: 48,
              alignItems: 'center',
              justifyContent: 'center',
              backgroundColor: question.trim() && !busy ? c.accent : c.wash,
            }}
          >
            <ArrowUp
              size={23}
              color={question.trim() && !busy ? c.bg : c.muted}
            />
          </Pressable>
        )}
      </View>
    </View>
  );
}
