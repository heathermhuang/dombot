import { useState, type ReactNode } from 'react';
import {
  Platform,
  View,
  StyleSheet,
  useWindowDimensions,
  type ViewProps,
  type NativeSyntheticEvent,
} from 'react-native';
import { requireNativeViewManager } from 'expo-modules-core';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  type Geometry,
  type Workspace,
  workspaceLayout,
} from './window-layout';
import { useColors } from './ui';

const WindowView =
  Platform.OS === 'ios'
    ? requireNativeViewManager<
        ViewProps & {
          onWindowChange: (event: NativeSyntheticEvent<Geometry>) => void;
        }
      >('DomainsWindow')
    : null;
export function useWorkspace() {
  const { width, height, fontScale } = useWindowDimensions(),
    safe = useSafeAreaInsets();
  const [native, setNative] = useState<Geometry>();
  const size = {
    width: width - safe.left - safe.right,
    height: height - safe.top - safe.bottom,
  };
  const layout = workspaceLayout(size.width, size.height, native, fontScale);
  const sensor = WindowView ? (
    <WindowView
      style={StyleSheet.absoluteFill}
      pointerEvents="none"
      onWindowChange={(event) => setNative(event.nativeEvent)}
    />
  ) : null;
  return { layout, sensor };
}

// Both panes retain identity during a resize, including the chat composer,
// focused search field, draft replies and scroll positions.
export function Panes({
  layout,
  primary,
  secondary,
  focus = false,
  keyboard = false,
}: {
  layout: Workspace;
  primary: ReactNode;
  secondary: ReactNode;
  focus?: boolean;
  keyboard?: boolean;
}) {
  const c = useColors();
  const { split, stacked, gap } = layout;
  const single = !split || (stacked && keyboard);
  const hidePrimary = single && focus;
  const hideSecondary = single && !focus;
  return (
    <View
      style={{
        flex: 1,
        flexDirection: stacked ? 'column' : 'row',
        backgroundColor: c.bg,
      }}
    >
      <View
        style={{
          display: hidePrimary ? 'none' : 'flex',
          flexBasis: single ? 0 : layout.primary,
          flexGrow: single ? 1 : 0,
          flexShrink: 1,
          minWidth: 0,
          maxWidth: '100%',
        }}
      >
        {primary}
      </View>
      {!single && (
        <View
          style={{ backgroundColor: gap === 1 ? c.line : c.bg, flexBasis: gap }}
        />
      )}
      <View style={{ flex: 1, display: hideSecondary ? 'none' : 'flex' }}>
        {secondary}
      </View>
    </View>
  );
}
