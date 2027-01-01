import { createContext, useContext, type ReactNode } from 'react';
import {
  ActivityIndicator,
  Pressable,
  Text,
  View,
  StyleSheet,
  type TextStyle,
} from 'react-native';
import { ChevronRight } from 'lucide-react-native';
import {
  priceExclusion,
  dateOf,
  formatDate,
  formatMoney,
  type Holding,
} from './portfolio';
export const light = {
  bg: '#f5f6f1',
  card: '#ffffff',
  ink: '#12372d',
  muted: '#52685f',
  line: '#dfe6dd',
  accent: '#176448',
  wash: '#e4f0e5',
  warn: '#9f4805',
  danger: '#a53828',
};
export const dark = {
  bg: '#0c1916',
  card: '#142822',
  ink: '#f0f6ec',
  muted: '#b4c6bb',
  line: '#30483f',
  accent: '#a4e4b4',
  wash: '#223e32',
  warn: '#ffbd79',
  danger: '#ffab9e',
};
export const Theme = createContext(light);
export const useColors = () => useContext(Theme);
export function Label({
  children,
  size = 16,
  weight = 400,
  color,
  style,
}: {
  children: ReactNode;
  size?: number;
  weight?: 400 | 500 | 600 | 700;
  color?: string;
  style?: TextStyle;
}) {
  const c = useColors();
  return (
    <Text
      style={[
        {
          color: color || c.ink,
          fontSize: size,
          lineHeight: Math.ceil(size * 1.28),
          fontFamily: {
            400: 'Archivo_400Regular',
            500: 'Archivo_500Medium',
            600: 'Archivo_600SemiBold',
            700: 'Archivo_700Bold',
          }[weight],
        },
        style,
      ]}
    >
      {children}
    </Text>
  );
}
export function Button({
  title,
  onPress,
  subtle = false,
  disabled = false,
  busy = false,
}: {
  title: string;
  onPress: () => void;
  subtle?: boolean;
  disabled?: boolean;
  busy?: boolean;
}) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      disabled={disabled || busy}
      onPress={onPress}
      style={({ pressed }) => ({
        backgroundColor: subtle ? c.wash : c.accent,
        opacity: pressed || disabled ? 0.6 : 1,
        borderRadius: 15,
        minHeight: 50,
        alignItems: 'center',
        justifyContent: 'center',
        padding: 12,
      })}
    >
      {busy ? (
        <ActivityIndicator color={subtle ? c.accent : c.bg} />
      ) : (
        <Label weight={600} color={subtle ? c.accent : c.bg}>
          {title}
        </Label>
      )}
    </Pressable>
  );
}
export function Panel({ children }: { children: ReactNode }) {
  const c = useColors();
  return (
    <View
      style={{
        backgroundColor: c.card,
        borderWidth: StyleSheet.hairlineWidth,
        borderColor: c.line,
        borderRadius: 19,
        overflow: 'hidden',
      }}
    >
      {children}
    </View>
  );
}
export function Line({
  title,
  detail,
  end,
  icon,
  action,
  tone,
  selected,
}: {
  title: string;
  detail?: string;
  end?: string;
  icon?: ReactNode;
  action?: () => void;
  tone?: string;
  selected?: boolean;
}) {
  const c = useColors();
  return (
    <Pressable
      disabled={!action}
      accessibilityState={selected === undefined ? undefined : { selected }}
      onPress={action}
      accessibilityRole={action ? 'button' : undefined}
      style={({ pressed }) => [
        styles.row,
        {
          minHeight: 58,
          padding: 16,
          borderBottomWidth: StyleSheet.hairlineWidth,
          borderColor: c.line,
          backgroundColor: pressed || selected ? c.wash : c.card,
        },
      ]}
    >
      {icon}
      <View style={{ flex: 1, gap: 4 }}>
        <Label weight={600} color={tone}>
          {title}
        </Label>
        {!!detail && (
          <Label size={14} color={c.muted}>
            {detail}
          </Label>
        )}
      </View>
      {end && (
        <Label
          size={14}
          weight={500}
          style={{ maxWidth: '42%', textAlign: 'right' }}
        >
          {end}
        </Label>
      )}
      {action && <ChevronRight color={c.muted} size={17} />}
    </Pressable>
  );
}
export function DomainRow({
  duplicates,
  row,
  accountTitle,
  open,
}: {
  row: Holding;
  duplicates?: Set<string>;
  accountTitle: string;
  open: (r: Holding) => void;
}) {
  return (
    <Line
      title={row.name}
      detail={
        accountTitle +
        ' · ' +
        (row.archive
          ? row.archive.replace(/^./, (c) => c.toUpperCase())
          : formatDate(dateOf(row)))
      }
      end={
        priceExclusion(row, duplicates)
          ? priceExclusion(row, duplicates) + (duplicates ? ' · Excluded' : '')
          : '≈ ' + formatMoney(row.price!.currency, row.price!.amount)
      }
      action={() => open(row)}
    />
  );
}
export const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  content: { padding: 20, gap: 16, paddingBottom: 40 },
  title: { letterSpacing: -1 },
  section: { marginTop: 8 },
  input: {
    fontSize: 16,
    fontFamily: 'Archivo_400Regular',
    minHeight: 50,
    paddingHorizontal: 15,
    paddingVertical: 12,
    borderRadius: 15,
    borderWidth: 1,
  },
});
