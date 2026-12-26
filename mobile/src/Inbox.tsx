import { useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator,
  Alert,
  Keyboard,
  Platform,
  BackHandler,
  Pressable,
  RefreshControl,
  ScrollView,
  TextInput,
  View,
} from 'react-native';
import { ArrowUp, ChevronLeft, Mail, ShieldBan } from 'lucide-react-native';
import { randomUUID } from 'expo-crypto';
import { ApiError, request } from './client';
import { type Inquiry, type Portfolio } from './portfolio';
import { Button, Label, Line, Panel, styles, useColors } from './ui';

type Message = {
  id: string;
  body: string;
  direction: 'buyer' | 'reply';
  createdAt: number;
  delivery?: string;
};
type Thread = {
  id: string;
  domain: string;
  revision: string;
  name: string;
  offer: { currency: string; amount: string } | null;
  receivedAt?: number;
  original: string;
  messages: Message[];
  cursor: string | null;
  canReply: boolean;
};
export type Draft = {
  text: string;
  attempt?: {
    body: string;
    revision: string;
    idempotencyKey: string;
    direction: 'reply';
  };
};
const timestamp = (ms: number) =>
  new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
const status: Record<string, string> = {
  new: 'New inquiry',
  negotiating: 'Negotiating',
  'awaiting-buyer': 'Awaiting buyer',
  agreed: 'Agreed',
  closed: 'Closed',
};
const delivery: Record<string, string> = {
  accepted: 'Sent',
  queued: 'Queued',
  leased: 'Sending',
  failed: 'Delivery failed',
  suppressed: 'Delivery blocked',
  unknown: 'Delivery unconfirmed',
  retryable: 'Retry pending',
};
export function InboxList({
  selectedId,
  profile,
  onOpen,
  enable,
  busy,
  more,
  refresh,
}: {
  profile: Portfolio;
  selectedId?: string;
  onOpen: (i: Inquiry) => void;
  enable: () => void;
  busy: boolean;
  more: () => void;
  refresh: () => void;
}) {
  const c = useColors();
  return (
    <>
      <Label size={19} weight={600}>
        Buyer inquiries
      </Label>
      {!profile.inboxAccess && profile.workspace !== 'sample' && (
        <View style={{ gap: 10 }}>
          <Label color={c.muted}>
            Reconnect once to read and reply to verified inquiries on this
            phone.
          </Label>
          <Button title="Enable conversations" onPress={enable} busy={busy} />
        </View>
      )}
      {!!profile.inquiries.length && (
        <Panel>
          {profile.inquiries.map((i) => (
            <Line
              key={i.id}
              selected={selectedId === i.id}
              icon={<Mail size={20} color={c.accent} />}
              title={i.domain}
              detail={
                (status[i.status] || 'Buyer inquiry') +
                ' · ' +
                timestamp(i.updatedAt)
              }
              action={profile.inboxAccess ? () => onOpen(i) : undefined}
            />
          ))}
        </Panel>
      )}
      {profile.inboxCursor ? (
        <Button subtle title="Load more inquiries" onPress={more} busy={busy} />
      ) : profile.inboxIncomplete ? (
        <Button
          subtle
          title="Retry loading inquiries"
          onPress={refresh}
          busy={busy}
        />
      ) : !profile.inquiries.length ? (
        <Label color={c.muted}>No verified buyer inquiries.</Label>
      ) : null}
    </>
  );
}

function preview(i: Inquiry): Thread {
  return {
    id: i.id,
    domain: i.domain,
    name: 'Alex',
    offer: null,
    revision: 'demo',
    canReply: true,
    receivedAt: i.updatedAt - 3600000,
    original: 'Hi, is this domain still available?',
    cursor: null,
    messages: [
      {
        id: 'demo-1',
        direction: 'reply',
        createdAt: i.updatedAt - 2700000,
        body: 'Yes, it is. What would you like to know?',
      },
      {
        id: 'demo-2',
        direction: 'buyer',
        createdAt: i.updatedAt,
        body: 'Do you have an asking price in mind?',
      },
    ],
  };
}

type Props = {
  token: string;
  inquiry: Inquiry;
  draft: Draft;
  onBack: () => void;
  onBlocked: () => void;
  onExpired: () => void;
  onUpdated: () => void;
};
export function Conversation({
  token,
  inquiry,
  draft,
  onBack,
  onBlocked,
  onExpired,
  onUpdated,
}: Props) {
  const c = useColors();
  const demo = token === 'sample';
  const [data, setData] = useState<Thread | null>(() =>
    demo ? preview(inquiry) : null,
  );
  const [text, setText] = useState(draft.text);
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const working = useRef(false);
  const mounted = useRef(false);
  const scroll = useRef<React.ComponentRef<typeof ScrollView>>(null);
  const scrollToEnd = useRef(true);
  async function perform(task: () => Promise<void>) {
    if (working.current) return;
    working.current = true;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      await task();
    } catch (e) {
      if (!mounted.current) return;
      if (e instanceof ApiError && e.status === 401) {
        onExpired();
        return;
      }
      if (e instanceof ApiError && e.status === 409) {
        draft.attempt = undefined;
        setError(
          'The conversation changed. Refresh and review your draft before sending.',
        );
      } else if (e instanceof ApiError && e.status === 404) {
        setData(null);
        setError('This inquiry is no longer available.');
      } else
        setError(
          e instanceof ApiError
            ? e.message
            : 'Connection interrupted. Refresh to check the conversation.',
        );
    } finally {
      working.current = false;
      if (mounted.current) setBusy(false);
    }
  }
  async function load(cursor?: string) {
    if (demo) return;
    const fresh = await request<Thread>(token, {
      action: 'thread',
      lead: inquiry.id,
      cursor,
    });
    if (!mounted.current) return;
    if (cursor && data) {
      if (fresh.revision !== data.revision)
        throw new ApiError('Conversation changed', 409);
      setData({
        ...data,
        messages: [...fresh.messages, ...data.messages],
        cursor: fresh.cursor,
      });
    } else {
      scrollToEnd.current = true;
      setData(fresh);
    }
  }
  useEffect(() => {
    mounted.current = true;
    void perform(() => load());
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      if (!working.current) onBack();
      return true;
    });
    return () => back.remove();
  }, [onBack]);
  async function send() {
    if (!data || !data.canReply || !text.trim()) return;
    const body = text.trim();
    const attempt =
      draft.attempt?.body === body
        ? draft.attempt
        : {
            body,
            direction: 'reply' as const,
            revision: data.revision,
            idempotencyKey: randomUUID(),
          };
    draft.attempt = attempt;
    const result = demo
      ? { id: attempt.idempotencyKey }
      : await request<{ id: string }>(token, {
          action: 'reply',
          lead: inquiry.id,
          message: attempt,
        });
    draft.text = '';
    draft.attempt = undefined;
    if (!mounted.current) return;
    setText('');
    scrollToEnd.current = true;
    setData({
      ...data,
      messages: [
        ...data.messages,
        {
          id: result.id,
          body,
          createdAt: Date.now(),
          direction: 'reply',
          delivery: demo ? undefined : 'queued',
        },
      ],
    });
    if (!demo) {
      onUpdated();
      await load();
    } else setNotice('Sample reply · visible only in this preview');
  }
  function confirmBlock() {
    if (!data || busy) return;
    Alert.alert(
      'Block this sender?',
      'This marks the inquiry as spam, suppresses further messages and removes the conversation from your inbox.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Block sender',
          style: 'destructive',
          onPress: () =>
            void perform(async () => {
              if (!demo)
                await request(token, {
                  action: 'block',
                  lead: inquiry.id,
                  revision: data.revision,
                });
              if (mounted.current) onBlocked();
            }),
        },
      ],
    );
  }
  return (
    <View style={{ flex: 1 }}>
      <View
        style={[
          styles.row,
          {
            paddingHorizontal: 12,
            paddingVertical: 8,
            borderBottomWidth: 1,
            borderColor: c.line,
          },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to Inbox"
          disabled={busy}
          style={{ padding: 10 }}
          onPress={onBack}
        >
          <ChevronLeft color={c.ink} size={25} />
        </Pressable>
        <View style={{ flex: 1, gap: 2 }}>
          <Label size={20} weight={700}>
            {inquiry.domain}
          </Label>
          <Label size={13} color={c.muted}>
            {demo ? 'Sample conversation' : data?.name || 'Buyer inquiry'}
          </Label>
        </View>
        {data && !demo && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Block sender and mark as spam"
            disabled={busy}
            style={{ padding: 11 }}
            onPress={confirmBlock}
          >
            <ShieldBan color={c.danger} size={21} />
          </Pressable>
        )}
      </View>
      <ScrollView
        ref={scroll}
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        keyboardShouldPersistTaps="handled"
        onLayout={() => {
          if (scrollToEnd.current && data)
            scroll.current?.scrollToEnd({ animated: false });
        }}
        contentContainerStyle={{ padding: 18, gap: 18, flexGrow: 1 }}
        onContentSizeChange={() => {
          if (scrollToEnd.current && data) {
            scroll.current?.scrollToEnd({ animated: false });
            scrollToEnd.current = false;
          }
        }}
        refreshControl={
          demo ? undefined : (
            <RefreshControl
              refreshing={busy}
              onRefresh={() => perform(() => load())}
            />
          )
        }
      >
        {busy && !data && <ActivityIndicator color={c.accent} />}
        {data && (
          <>
            {data.cursor ? (
              <Button
                title="Earlier messages"
                subtle
                busy={busy}
                onPress={() => perform(() => load(data.cursor!))}
              />
            ) : (
              <View style={{ gap: 6 }}>
                <Label size={13} color={c.muted}>
                  {data.name || 'Buyer'}
                  {data.receivedAt ? ' · ' + timestamp(data.receivedAt) : ''}
                </Label>
                <View
                  style={{
                    borderRadius: 18,
                    borderBottomLeftRadius: 5,
                    backgroundColor: c.card,
                    padding: 16,
                    gap: 9,
                    alignSelf: 'flex-start',
                    maxWidth: '90%',
                  }}
                >
                  {data.offer && (
                    <Label color={c.accent} weight={700}>
                      Offer · {data.offer.currency} {data.offer.amount}
                    </Label>
                  )}
                  <Label>{data.original}</Label>
                </View>
              </View>
            )}
            {data.messages.map((m) => {
              const mine = m.direction === 'reply';
              return (
                <View
                  key={m.id}
                  style={{
                    gap: 6,
                    maxWidth: '90%',
                    alignSelf: mine ? 'flex-end' : 'flex-start',
                  }}
                >
                  <View
                    style={{
                      backgroundColor: mine ? c.accent : c.card,
                      paddingHorizontal: 16,
                      paddingVertical: 13,
                      borderRadius: 18,
                      borderBottomLeftRadius: mine ? 18 : 5,
                      borderBottomRightRadius: mine ? 5 : 18,
                    }}
                  >
                    <Label color={mine ? c.bg : c.ink}>{m.body}</Label>
                  </View>
                  <Label
                    size={12}
                    color={c.muted}
                    style={{ textAlign: mine ? 'right' : 'left' }}
                  >
                    {mine ? 'You' : data.name || 'Buyer'} ·{' '}
                    {timestamp(m.createdAt)}
                    {mine && m.delivery
                      ? ' · ' + (delivery[m.delivery] || 'Pending')
                      : ''}
                  </Label>
                </View>
              );
            })}
          </>
        )}
      </ScrollView>
      <View
        style={{
          padding: 14,
          gap: 10,
          backgroundColor: c.card,
          borderTopWidth: 1,
          borderColor: c.line,
        }}
      >
        {!!error && (
          <>
            <Label color={c.danger} size={14}>
              {error}
            </Label>
            <Button
              title="Refresh conversation"
              subtle
              onPress={() => perform(() => load())}
              busy={busy}
            />
          </>
        )}
        {!!notice && (
          <Label size={14} color={c.muted}>
            {notice}
          </Label>
        )}
        {data?.canReply ? (
          <View style={[styles.row, { alignItems: 'flex-end' }]}>
            <TextInput
              accessibilityLabel="Reply to buyer"
              onFocus={() => {
                scrollToEnd.current = true;
              }}
              onBlur={() => {
                scrollToEnd.current = false;
              }}
              placeholder={demo ? 'Try a sample reply' : 'Reply to buyer'}
              placeholderTextColor={c.muted}
              value={text}
              editable={!busy}
              maxLength={4000}
              onChangeText={(value) => {
                draft.text = value;
                setText(value);
              }}
              multiline
              style={[
                styles.input,
                {
                  color: c.ink,
                  borderColor: c.line,
                  flex: 1,
                  maxHeight: 136,
                  backgroundColor: c.bg,
                },
              ]}
            />
            <Pressable
              accessibilityLabel={
                demo ? 'Send sample reply' : 'Send reply to buyer'
              }
              accessibilityRole="button"
              disabled={!text.trim() || busy}
              onPress={() => {
                Keyboard.dismiss();
                perform(send);
              }}
              style={{
                borderRadius: 25,
                backgroundColor: c.accent,
                padding: 13,
                opacity: !text.trim() || busy ? 0.45 : 1,
              }}
            >
              <ArrowUp size={24} color={c.bg} />
            </Pressable>
          </View>
        ) : data ? (
          <Label color={c.muted}>
            Replies are unavailable. Check that your account email is verified.
          </Label>
        ) : null}
      </View>
    </View>
  );
}
