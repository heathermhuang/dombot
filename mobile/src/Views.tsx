import { useEffect, useState } from 'react';
import {
  Keyboard,
  Modal,
  ScrollView,
  View,
  Pressable,
  TextInput,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import * as Store from 'expo-secure-store';
import { Label, Button, styles, useColors } from './ui';
import {
  choices,
  emptyView,
  restoreViews,
  validView,
  type ViewFilter,
} from './portfolio';

type Option = { id: string; title: string };
export function viewName(v: ViewFilter, accounts: Option[]) {
  return [
    v.account &&
      (accounts.find((a) => a.id === v.account)?.title || 'Missing account'),
    v.when !== 'Any' && v.when,
    v.auto !== 'Any' && 'Auto-renew ' + v.auto.toLowerCase(),
    v.listing !== 'Any' && v.listing,
    v.min && '≥ ' + v.currency + ' ' + v.min,
  ]
    .filter(Boolean)
    .join(' · ');
}
export function Views({
  value,
  accounts,
  workspace,
  apply,
  close,
  visible,
}: {
  value: ViewFilter;
  accounts: Option[];
  workspace: string;
  apply: (v: ViewFilter) => void;
  close: () => void;
  visible: boolean;
}) {
  const c = useColors();
  const [draft, set] = useState(value);
  const [saved, save] = useState<ViewFilter[]>([]);
  const [error, fail] = useState('');
  const [pending, wait] = useState(false);
  const key = 'domains-views-' + workspace;
  const persistent = workspace !== 'sample' && Platform.OS !== 'web';
  useEffect(() => {
    if (visible) set(value);
  }, [visible, value]);
  useEffect(() => {
    let live = true;
    if (persistent) {
      wait(true);
      Store.getItemAsync(key)
        .then((raw) => {
          if (live) save(restoreViews(raw));
        })
        .catch(() => {
          if (live) fail('Saved views unavailable.');
        })
        .finally(() => {
          if (live) wait(false);
        });
    }
    return () => {
      live = false;
    };
  }, [key, persistent]);
  async function change(next: ViewFilter[]) {
    wait(true);
    fail('');
    try {
      if (persistent)
        await Store.setItemAsync(key, JSON.stringify(next), {
          keychainAccessible: Store.WHEN_UNLOCKED_THIS_DEVICE_ONLY,
        });
      save(next);
    } catch {
      fail('Could not save views on this phone.');
    } finally {
      wait(false);
    }
  }
  const options = (
    label: string,
    field: 'when' | 'auto' | 'listing' | 'account',
    items: Option[],
  ) => (
    <View style={{ gap: 6 }}>
      <Label weight={600}>{label}</Label>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {items.map(({ id, title }) => (
          <Pressable
            key={id}
            accessibilityRole="button"
            accessibilityLabel={label + ' ' + title}
            accessibilityState={{ selected: draft[field] === id }}
            onPress={() => set({ ...draft, [field]: id })}
            style={{
              maxWidth: '100%',
              borderRadius: 20,
              justifyContent: 'center',
              paddingHorizontal: 13,
              minHeight: 44,
              backgroundColor: draft[field] === id ? c.accent : c.wash,
            }}
          >
            <Label size={14} color={draft[field] === id ? c.bg : c.accent}>
              {title}
            </Label>
          </Pressable>
        ))}
      </View>
    </View>
  );
  const name = viewName(draft, accounts);
  const valid =
    validView(draft) &&
    (!draft.account || accounts.some((a) => a.id === draft.account));
  return (
    <Modal
      visible={visible}
      animationType="slide"
      onRequestClose={close}
      presentationStyle="pageSheet"
    >
      <SafeAreaView style={{ flex: 1, backgroundColor: c.bg }}>
        <ScrollView
          automaticallyAdjustKeyboardInsets
          keyboardDismissMode={
            Platform.OS === 'ios' ? 'interactive' : 'on-drag'
          }
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={{ padding: 20, gap: 18 }}
        >
          <View style={styles.row}>
            <Label weight={700} size={23} style={{ flex: 1 }}>
              Filter domains
            </Label>
            <Button title="Cancel" onPress={close} subtle />
          </View>
          {saved.map((v, i) => (
            <View key={i} style={{ flexDirection: 'row', gap: 6 }}>
              <View style={{ flex: 1 }}>
                <Button
                  title={viewName(v, accounts)}
                  onPress={() => set(v)}
                  subtle
                />
              </View>
              <Button
                title="Remove"
                onPress={() => void change(saved.filter((_, j) => j !== i))}
                disabled={pending}
                subtle
              />
            </View>
          ))}
          {options(
            'Renewal date',
            'when',
            choices.when.map((id) => ({ id, title: id })),
          )}
          {options(
            'Auto-renew',
            'auto',
            choices.auto.map((id) => ({ id, title: id })),
          )}
          {options(
            'Listing',
            'listing',
            choices.listing.map((id) => ({ id, title: id })),
          )}
          <Label weight={600}>Minimum annual quote</Label>
          <View style={styles.row}>
            {(['min', 'currency'] as const).map((k) => (
              <TextInput
                key={k}
                accessibilityLabel={
                  k === 'min' ? 'Minimum amount' : 'Currency code'
                }
                keyboardType={k === 'min' ? 'decimal-pad' : 'default'}
                value={draft[k]}
                placeholder={k === 'min' ? 'Any amount' : 'USD'}
                placeholderTextColor={c.muted}
                autoCapitalize="characters"
                maxLength={k === 'min' ? 15 : 3}
                onChangeText={(v) => set({ ...draft, [k]: v.toUpperCase() })}
                style={[
                  styles.input,
                  {
                    flex: 1,
                    backgroundColor: c.card,
                    color: c.ink,
                    borderColor: c.line,
                  },
                ]}
              />
            ))}
          </View>
          <Label color={c.muted} size={14}>
            Only matching currencies count. Outdated and missing quotes are
            excluded when you set a minimum.
          </Label>
          {accounts.length > 0 &&
            options('Registrar', 'account', [
              { id: '', title: 'All' },
              ...accounts,
            ])}
          {!valid && (
            <Label color={c.warn}>
              Check the amount, three-letter currency and account.
            </Label>
          )}
          {!!error && <Label color={c.warn}>{error}</Label>}
          <Button
            title={persistent ? 'Save view on this phone' : 'Save sample view'}
            disabled={
              !valid ||
              !name ||
              pending ||
              saved.length >= 5 ||
              saved.some((v) => JSON.stringify(v) === JSON.stringify(draft))
            }
            onPress={() => void change([...saved, draft])}
            subtle
          />
          <Button title="Reset filters" onPress={() => set(emptyView)} subtle />
        </ScrollView>
        <View style={{ padding: 16 }}>
          <Button
            title="Show domains"
            disabled={!valid}
            onPress={() => {
              Keyboard.dismiss();
              apply(draft);
            }}
          />
        </View>
      </SafeAreaView>
    </Modal>
  );
}
