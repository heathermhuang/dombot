import { useState } from 'react';
import { Image, View, useWindowDimensions } from 'react-native';
import { Label, useColors, dark } from './ui';

export function Mark({ size = 40 }: { size?: number }) {
  return (
    <Image
      accessible={false}
      source={require('../assets/icon.png')}
      style={{ width: size, height: size, borderRadius: size * 0.23 }}
    />
  );
}
export function Brand({ large = false }: { large?: boolean }) {
  const c = useColors();
  const [width, setWidth] = useState(0);
  const mark = large ? 48 : width >= 202 ? 32 : 0;
  const size = Math.min(
    large ? 27 : 21,
    Math.floor((width - (mark ? mark + 9 : 0)) / 7.9),
  );
  const { fontScale } = useWindowDimensions();
  const onlyMark = width < 128 || fontScale > 1.1;
  return (
    <View
      onLayout={(e) => setWidth(e.nativeEvent.layout.width)}
      style={{
        width: '100%',
        flexDirection: 'row',
        alignItems: 'center',
        gap: 9,
        flexShrink: 1,
      }}
    >
      {(!!mark || onlyMark) && <Mark size={mark || 32} />}
      {!onlyMark && (
        <Label
          weight={700}
          size={size}
          style={{ letterSpacing: -0.07 * size, flexShrink: 1 }}
        >
          domains
          <Label
            weight={700}
            size={size}
            color={c === dark ? '#ff976c' : '#ae3b16'}
          >
            .
          </Label>
          domains
        </Label>
      )}
    </View>
  );
}
