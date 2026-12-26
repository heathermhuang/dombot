import { Pressable, View } from 'react-native';
import {
  ArrowUpRight,
  ChevronRight,
  Mail,
  Plus,
  Sparkles,
  TriangleAlert,
  ArrowRight,
  CalendarClock,
  Globe2,
} from 'lucide-react-native';
import {
  type Portfolio,
  type Holding,
  type Answer,
  daysLeft,
  dateOf,
  formatDate,
  formatMoney,
  forecast,
} from './portfolio';
import { type accountRows, checkedLabel } from './accounts';
import { Label, Line, Panel, styles, useColors } from './ui';
import type { ReactNode } from 'react';
import Svg, { Circle, Ellipse, Path } from 'react-native-svg';

export function PortfolioOverview({
  profile,
  accounts,
  filter,
  showAll,
  ask,
  inbox,
  add,
}: {
  profile: Portfolio;
  accounts: ReturnType<typeof accountRows>;
  filter: (id: string) => void;
  showAll: () => void;
  ask: () => void;
  inbox: () => void;
  add: () => void;
}) {
  const c = useColors();
  const total = profile.rows.length;
  const listed = profile.rows.filter((r) => r.markets.length).length;
  const manual = profile.rows.filter((r) => r.auto === false).length;
  const sorted = accounts.slice().sort((a, b) => b.count - a.count);
  const colors = ['#86d9a8', '#f3be6d', '#72c4c6', '#df9883', '#b5adf0'];
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={'View all ' + total + ' domains'}
        onPress={showAll}
        style={{
          overflow: 'hidden',
          gap: 15,
          borderRadius: 21,
          backgroundColor: '#153f32',
          padding: 19,
        }}
      >
        <View
          style={{
            position: 'absolute',
            right: -38,
            top: -36,
            transform: [{ rotate: '-24deg' }],
          }}
          pointerEvents="none"
        >
          <Svg
            width={170}
            height={170}
            viewBox="0 0 170 170"
            fill="none"
            stroke="#8ad3af"
            opacity={0.23}
            strokeWidth={1.2}
          >
            <Circle cx={85} cy={85} r={76} />
            <Ellipse cx={85} cy={85} rx={36} ry={76} />
            <Ellipse cx={85} cy={85} rx={76} ry={29} />
            <Path d="M9 85H161M85 9V161" />
            <Circle cx={119} cy={111} r={6} fill="#c9e976" />
          </Svg>
        </View>
        <View style={styles.row}>
          <Label size={15} weight={600} color="#d4efde" style={{ flex: 1 }}>
            Total domains
          </Label>
          <ArrowUpRight size={20} color="#eaffef" />
        </View>
        <Label
          size={43}
          weight={700}
          color="#fff"
          style={{ letterSpacing: -1.5 }}
        >
          {total.toLocaleString()}
        </Label>
        <View
          style={{
            borderTopWidth: 1,
            borderColor: '#42715e',
            paddingTop: 13,
            flexDirection: 'row',
            gap: 10,
          }}
        >
          {[
            [manual, 'Manual renewal'],
            [listed, 'Listed'],
          ].map(([count, label]) => (
            <View key={label} style={{ flex: 1, gap: 3 }}>
              <Label size={21} weight={600} color="#fff">
                {count}
              </Label>
              <Label size={13} color="#c8e3d3">
                {label}
              </Label>
            </View>
          ))}
        </View>
      </Pressable>
      <Panel>
        <Line
          icon={<Sparkles color={c.accent} size={21} />}
          title="Ask Domains"
          action={ask}
        />
        <Line
          icon={<Mail color={c.accent} size={21} />}
          title="Buyer inquiries"
          end={String(profile.inquiries.length)}
          action={inbox}
        />
      </Panel>
      <View style={[styles.row, { gap: 6 }]}>
        <Label size={18} weight={600} style={{ flex: 1 }}>
          Registrar accounts
        </Label>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Connect a registrar"
          onPress={add}
          style={{
            height: 44,
            width: 44,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Plus color={c.accent} size={21} />
        </Pressable>
      </View>
      {sorted.some((a) => a.count > 0) && (
        <View
          style={{
            height: 8,
            flexDirection: 'row',
            gap: 3,
            borderRadius: 5,
            overflow: 'hidden',
          }}
        >
          {sorted.map((a, i) =>
            a.count > 0 ? (
              <View
                key={a.id}
                style={{
                  flex: a.count,
                  backgroundColor: colors[i % colors.length],
                }}
              />
            ) : null,
          )}
        </View>
      )}
      {!sorted.length ? (
        <Line
          title="Connect a registrar"
          detail="Sync your domains and renewal dates"
          action={add}
        />
      ) : (
        <Panel>
          {sorted.map((a, i) => (
            <Line
              key={a.id}
              icon={
                <View
                  style={{
                    width: 9,
                    height: 9,
                    borderRadius: 5,
                    backgroundColor: colors[i % colors.length],
                  }}
                />
              }
              title={a.title}
              detail={checkedLabel(a.checked, a.failed)}
              tone={a.failed ? c.warn : undefined}
              end={a.count.toLocaleString()}
              action={() => filter(a.id)}
            />
          ))}
        </Panel>
      )}
    </>
  );
}

export function RenewalOverview({
  due,
  alerts,
  attention,
  onRenewals,
  incomplete,
  open,
  days = 30,
}: {
  due: Holding[];
  alerts: ReactNode;
  attention: number;
  onRenewals: () => void;
  incomplete: boolean;
  open: (r: Holding) => void;
  days?: number;
}) {
  const c = useColors();
  const costs = forecast(due);
  const automatic = due.filter((r) => r.auto === true).slice(0, 3);
  const bins = [0, 0, 0, 0];
  for (const row of due)
    bins[
      Math.min(3, Math.floor((Math.max(0, daysLeft(row)) * 4) / (days + 1)))
    ]++;
  const peak = Math.max(1, ...bins);
  return (
    <>
      <View style={[styles.row, { minHeight: 44 }]}>
        <Label weight={700} size={23} style={{ flex: 1, letterSpacing: -0.6 }}>
          Renewals
        </Label>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Open renewal calendar"
          onPress={onRenewals}
          style={[styles.row, { gap: 6, minHeight: 44 }]}
        >
          <Label weight={600} size={14} color={c.accent}>
            View all
          </Label>
          <ArrowRight size={17} color={c.accent} />
        </Pressable>
      </View>
      <View
        style={{
          borderRadius: 20,
          borderColor: c.line,
          borderWidth: 1,
          padding: 18,
          backgroundColor: c.card,
          gap: 8,
        }}
      >
        <Label size={14} color={c.muted}>
          Estimated cost · Next {days} days
        </Label>
        <Label size={27} weight={700} style={{ letterSpacing: -0.8 }}>
          {costs.totals
            .map(([unit, amount]) => formatMoney(unit, amount))
            .join('\n') || (due.length ? 'No estimates' : 'Nothing due')}
        </Label>
        <Label size={14} color={c.muted}>
          {due.length} upcoming
          {costs.unpriced
            ? ' · ' + costs.unpriced + ' excluded from total'
            : ''}
        </Label>
        {!!costs.duplicates && (
          <Label size={14} color={c.warn}>
            Duplicate names are excluded.
          </Label>
        )}
        {!!due.length && (
          <View style={{ gap: 10, paddingTop: 10 }}>
            {bins.map((count, i) => {
              const start = Math.ceil((i * (days + 1)) / 4),
                end = Math.ceil(((i + 1) * (days + 1)) / 4) - 1;
              const label =
                start === 0
                  ? 'Next ' + end + ' days'
                  : start + '–' + end + ' days';
              return (
                <View
                  key={start}
                  accessible
                  accessibilityLabel={label + ', ' + count + ' renewals'}
                  style={[styles.row, { gap: 9 }]}
                >
                  <Label size={12} color={c.muted} style={{ width: 87 }}>
                    {label}
                  </Label>
                  <View
                    style={{
                      height: 9,
                      flex: 1,
                      backgroundColor: c.wash,
                      borderRadius: 5,
                      overflow: 'hidden',
                    }}
                  >
                    <View
                      style={{
                        width: ((100 * count) / peak + '%') as `${number}%`,
                        height: 9,
                        backgroundColor: i === 0 ? '#d69447' : c.accent,
                        borderRadius: 5,
                      }}
                    />
                  </View>
                  <Label
                    weight={600}
                    size={13}
                    style={{ minWidth: 20, textAlign: 'right' }}
                  >
                    {count}
                  </Label>
                </View>
              );
            })}
          </View>
        )}
      </View>
      <View style={[styles.row, { marginTop: 4 }]}>
        <Label size={18} weight={600} style={{ flex: 1 }}>
          Needs attention
        </Label>
        {attention > 0 && (
          <Label color={c.warn} weight={600}>
            {attention}
          </Label>
        )}
      </View>
      {!attention && !incomplete && (
        <Label color={c.muted}>No reminders need review.</Label>
      )}
      {alerts}
      {!!automatic.length && (
        <>
          <Label weight={600} size={18}>
            Upcoming auto-renewals
          </Label>
          <Panel>
            {automatic.map((r) => (
              <Line
                key={r.key}
                title={r.name}
                detail={formatDate(dateOf(r))}
                end={
                  r.price && r.price.age !== 'stale'
                    ? '≈ ' + formatMoney(r.price.currency, r.price.amount)
                    : undefined
                }
                action={() => open(r)}
              />
            ))}
          </Panel>
        </>
      )}
    </>
  );
}

export function HoldingItem({
  item,
  selected,
  open,
}: {
  item: Holding;
  selected: boolean;
  open: (r: Holding) => void;
}) {
  const c = useColors();
  const days = daysLeft(item);
  const needsReview = item.auto === false && days >= 0 && days <= 30;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityState={{ selected }}
      onPress={() => open(item)}
      style={({ pressed }) => [
        styles.row,
        {
          gap: 8,
          borderRadius: 14,
          padding: 13,
          marginBottom: 3,
          backgroundColor: selected || pressed ? c.wash : 'transparent',
        },
      ]}
    >
      <View style={{ flex: 1, gap: 5 }}>
        <Label size={16} weight={600} color={selected ? c.accent : c.ink}>
          {item.name}
        </Label>
        <Label size={13} color={c.muted}>
          {item.label} · {formatDate(dateOf(item))}
        </Label>
      </View>
      {needsReview && <TriangleAlert color={c.warn} size={17} />}
      <ChevronRight size={17} color={selected ? c.accent : c.muted} />
    </Pressable>
  );
}

export function DomainHeading({ row }: { row: Holding }) {
  const c = useColors();
  const days = daysLeft(row);
  return (
    <View style={{ gap: 12, paddingTop: 3, paddingBottom: 6 }}>
      <View style={styles.row}>
        <Globe2 size={23} color={c.accent} />
        <Label size={14} color={c.muted} weight={600} style={{ flex: 1 }}>
          {[
            row.label,
            row.account && row.account !== row.label
              ? row.account
              : row.imported
                ? 'Added manually'
                : '',
          ]
            .filter(Boolean)
            .join(' · ')}
        </Label>
      </View>
      <Label size={28} weight={700} style={{ letterSpacing: -0.9 }}>
        {row.name}
      </Label>
      {Number.isFinite(days) && (
        <View style={[styles.row, { gap: 7 }]}>
          <CalendarClock size={17} color={c.muted} />
          <Label size={14} style={{ flex: 1 }} color={c.muted}>
            {row.renewal ? 'Renewal' : 'Expiry'}{' '}
            {days === 0
              ? 'today'
              : days < 0
                ? Math.abs(days) + (days === -1 ? ' day ago' : ' days ago')
                : 'in ' + days + (days === 1 ? ' day' : ' days')}
          </Label>
        </View>
      )}
    </View>
  );
}
export function Results({
  answer,
  rows,
  open,
}: {
  answer: Answer;
  rows: Holding[];
  open: (r: Holding) => void;
}) {
  const c = useColors();
  const byName = new Map(
    rows.map((r) => [
      JSON.stringify([r.name, r.imported ? null : r.accountId]),
      r,
    ]),
  );
  return (
    <>
      <Label size={23} weight={700}>
        Matching domains
      </Label>
      <Label color={c.muted}>
        {answer.rows.length} of {answer.total}{' '}
        {answer.total === 1 ? 'holding' : 'holdings'}
      </Label>
      {answer.incomplete && (
        <Label color={c.warn}>Some registrar details may be out of date.</Label>
      )}
      {!answer.total && (
        <Label color={c.muted}>
          Try a longer renewal window or fewer filters.
        </Label>
      )}
      <Panel>
        {answer.rows.map((r, i) => {
          const item = byName.get(JSON.stringify([r.domainName, r.accountId]));
          return (
            <Line
              key={i}
              title={r.domainName}
              detail={
                formatDate(r.expirationDate) +
                ' · Auto-renew ' +
                (r.autoRenew === null ? 'unknown' : r.autoRenew ? 'on' : 'off')
              }
              end={
                r.renewalPrice && r.renewalPrice.priceAge !== 'stale'
                  ? '≈ ' +
                    formatMoney(r.renewalPrice.currency, r.renewalPrice.amount)
                  : undefined
              }
              action={item ? () => open(item) : undefined}
            />
          );
        })}
      </Panel>
    </>
  );
}
