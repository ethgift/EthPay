import { View } from 'react-native';

import { useTheme } from '@/theme';

import { Icon, type IconName } from './Icon';

type Props = {
  name: IconName;
  /** `solid`: a filled rounded square (ink, or `color`). `soft`: a pale accent circle. */
  variant?: 'solid' | 'soft';
  /** Fill for `solid` tiles, e.g. one colour per management row. */
  color?: string;
  /** Icon colour on a `solid` tile with a custom colour. */
  onColor?: string;
  size?: number;
};

/** Icon on a solid rounded square or a soft accent circle. */
export function IconTile({ name, variant = 'solid', color, onColor, size = 44 }: Props) {
  const t = useTheme();
  const solid = variant === 'solid';
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: solid ? size * 0.34 : size / 2,
        alignItems: 'center',
        justifyContent: 'center',
        backgroundColor: solid ? (color ?? t.colors.action) : t.colors.accentSoft,
      }}
    >
      <Icon name={name} size={size * 0.55} color={solid ? (color ? (onColor ?? '#FFFFFF') : t.colors.onAction) : t.colors.accent} />
    </View>
  );
}
