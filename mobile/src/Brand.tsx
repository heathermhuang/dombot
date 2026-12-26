import { Image, View } from 'react-native';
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
  const size = large ? 27 : 21;
  return (
    <View
      style={{
        flexDirection: 'row',
        alignItems: 'center',
        gap: 9,
        flexShrink: 1,
      }}
    >
      <Mark size={large ? 48 : 32} />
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
    </View>
  );
}
