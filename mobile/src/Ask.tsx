import { useState } from 'react';
import { TextInput, View, Pressable, Linking } from 'react-native';
import { ArrowUp, LockKeyhole, Sparkles } from 'lucide-react-native';
import { ask, ApiError, connectAsk, forgetGrant, origin } from './client';
import {
  type Answer,
  type Holding,
  formatDate,
  formatMoney,
  prompts,
} from './portfolio';
import { useColors, Label, Panel, Line, Button, styles } from './ui';

export function Ask({
  token,
  connected,
  setConnected,
  rows,
  open,
}: {
  token: string;
  connected: boolean;
  setConnected: (v: boolean) => void;
  rows: Holding[];
  open: (r: Holding) => void;
}) {
  const c = useColors();
  const [question, setQuestion] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [answer, setAnswer] = useState<Answer | null>(null);
  const [submitted, setSubmitted] = useState('');
  async function run(prompt: string) {
    if (busy) return;
    setBusy(true);
    setError('');
    setAnswer(null);
    try {
      if (!connected) {
        await connectAsk();
        setConnected(true);
      }
      if (prompt.trim()) {
        setSubmitted(prompt);
        setAnswer(await ask(token, prompt.trim()));
        setQuestion('');
      }
    } catch (e) {
      if (e instanceof ApiError && e.status === 403) {
        await forgetGrant();
        setConnected(false);
      }
      setError(e instanceof Error ? e.message : 'Could not open Ask.');
    } finally {
      setBusy(false);
    }
  }
  return (
    <>
      <View style={[styles.row, { alignItems: 'flex-start' }]}>
        <Sparkles color={c.accent} size={24} />
        <View style={{ flex: 1, gap: 4 }}>
          <Label size={19} weight={600}>
            Ask your portfolio
          </Label>
          <Label size={14} color={c.muted}>
            Read-only MCP · Domains.Domains
          </Label>
        </View>
      </View>
      {token === 'sample' ? (
        <Panel>
          <Line
            title="Sign in to ask about your holdings"
            detail="This preview has no connection to a private portfolio."
          />
        </Panel>
      ) : (
        <>
          {!connected && (
            <>
              <Line
                icon={<LockKeyhole color={c.accent} size={20} />}
                title="Connect your account"
                detail="Enable MCP in settings, then approve read-only access. Cloudflare AI can interpret your question. Portfolio records stay out of the prompt."
                action={() => Linking.openURL(origin + '/account/mcp')}
              />
              <Button title="Connect Ask" onPress={() => run('')} busy={busy} />
            </>
          )}
          <View style={[styles.row, { alignItems: 'flex-end' }]}>
            <TextInput
              accessibilityLabel="Ask a portfolio question"
              value={question}
              onChangeText={setQuestion}
              multiline
              maxLength={360}
              placeholder="What expires in 14 days?"
              placeholderTextColor={c.muted}
              style={[
                styles.input,
                {
                  borderColor: c.line,
                  backgroundColor: c.card,
                  color: c.ink,
                  flex: 1,
                  maxHeight: 140,
                },
              ]}
            />
            <Pressable
              accessibilityLabel="Send question"
              accessibilityRole="button"
              disabled={busy || !question.trim()}
              onPress={() => run(question)}
              style={{
                padding: 13,
                borderRadius: 25,
                backgroundColor: c.accent,
                opacity: question.trim() ? 1 : 0.5,
              }}
            >
              <ArrowUp color={c.bg} size={24} />
            </Pressable>
          </View>
          {busy && <Label color={c.muted}>Checking your portfolio…</Label>}
          {!!error && <Label color={c.danger}>{error}</Label>}
          {answer && (
            <>
              <Label weight={600}>{submitted}</Label>
              <Label size={24} weight={700}>
                {answer.total} {answer.total === 1 ? 'match' : 'matches'}
              </Label>
              <Label size={14} color={c.muted}>
                {answer.tool} ·{' '}
                {Object.entries(answer.filters)
                  .filter(([k]) => !['limit', 'ownership'].includes(k))
                  .map(([k, v]) => k + ' = ' + v)
                  .join(' · ')}
              </Label>
              {answer.incomplete && (
                <Label color={c.warn}>
                  Some registrar data is stale or unavailable.
                </Label>
              )}
              {answer.total > answer.rows.length && (
                <Label color={c.muted}>
                  Showing the first {answer.rows.length} matches.
                </Label>
              )}
              <Panel>
                {answer.rows.map((r) => {
                  const row = rows.find(
                    (item) =>
                      item.name === r.domainName &&
                      (r.accountId
                        ? item.accountId === r.accountId
                        : item.imported),
                  );
                  return (
                    <Line
                      key={r.domainName + ':' + r.accountId}
                      title={r.domainName}
                      detail={
                        formatDate(r.expirationDate) +
                        ' · Auto-renew ' +
                        (r.autoRenew === null
                          ? 'unknown'
                          : r.autoRenew
                            ? 'on'
                            : 'off')
                      }
                      end={
                        r.renewalPrice
                          ? '≈ ' +
                            formatMoney(
                              r.renewalPrice.currency,
                              r.renewalPrice.amount,
                            )
                          : undefined
                      }
                      action={row ? () => open(row) : undefined}
                    />
                  );
                })}
              </Panel>
            </>
          )}
        </>
      )}
      <Label size={18} weight={600}>
        Try asking
      </Label>
      <Panel>
        {prompts.map((p) => (
          <Line
            key={p}
            title={p}
            action={token === 'sample' ? undefined : () => run(p)}
          />
        ))}
      </Panel>
    </>
  );
}
