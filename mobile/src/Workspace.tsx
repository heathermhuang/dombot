import { useState, type ReactNode } from 'react';
import {
  Platform,
  View,
  StyleSheet,
  useWindowDimensions,
  type ViewProps,
  type LayoutChangeEvent,
  type NativeSyntheticEvent,
} from 'react-native';
import { requireNativeViewManager } from 'expo-modules-core';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import {
  type Geometry,
  type Workspace,
  workspaceLayout,
  paneFrames,
  verticalTabs,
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
  const window = useWindowDimensions();
  const [bounds, setBounds] = useState<{ width: number; height: number }>();
  const { width, height } = bounds ?? window;
  const fontScale = window.fontScale;
  const safe = useSafeAreaInsets();
  function measure(event: LayoutChangeEvent) {
    const { width, height } = event.nativeEvent.layout;
    if (width > 0 && height > 0) setBounds({ width, height });
  }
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
  return {
    layout,
    sensor,
    measure,
    bar: verticalTabs(native, safe, width, height),
  };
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
  const [availableHeight, setAvailableHeight] = useState(0);
  const frames = paneFrames(layout, keyboard, availableHeight || layout.height);
  const hidePrimary = frames.single && focus;
  const hideSecondary = frames.single && !focus;
  const border = !frames.single && layout.gap === 1;
  return (
    <View
      onLayout={(e) => setAvailableHeight(e.nativeEvent.layout.height)}
      style={{ flex: 1, backgroundColor: c.bg, overflow: 'hidden' }}
    >
      <View
        testID="primary-pane"
        style={[
          StyleSheet.absoluteFill,
          frames.primary,
          { display: hidePrimary ? 'none' : 'flex', overflow: 'hidden' },
        ]}
      >
        {primary}
      </View>
      <View
        testID="detail-pane"
        style={[
          StyleSheet.absoluteFill,
          frames.secondary,
          {
            display: hideSecondary ? 'none' : 'flex',
            overflow: 'hidden',
            borderLeftWidth: border ? StyleSheet.hairlineWidth : 0,
            borderLeftColor: c.line,
          },
        ]}
      >
        {secondary}
      </View>
    </View>
  );
}
