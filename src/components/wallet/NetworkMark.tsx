import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import Animated from 'react-native-reanimated';

import { haptic } from '@/components/motion/haptics';
import { usePress } from '@/components/motion/usePress';
import { Pill } from '@/components/ui';
import { NETWORK_ICONS } from '@/core/chain/networkIcons';
import type { Network } from '@/core/chain/networks';
import { useTheme } from '@/theme';

/** The picture of a network, carried in the app (scripts/network-icons.mjs), or none: by its chain id. */
export function networkIcon(network: Network) {
  return NETWORK_ICONS[network.chain.id] ?? null;
}

/**
 * A network's mark: its picture in a round white disc, or, for a network with none (one the owner added, the
 * developer's local chain), its letter on `ground`.
 */
export function NetworkMark({ network, size, ground, ink }: { network: Network; size: number; ground: string; ink: string }) {
  const t = useTheme();
  const icon = networkIcon(network);
  const round = { width: size, height: size, borderRadius: size / 2 };
  if (icon) {
    return (
      <View style={[styles.disc, round, { backgroundColor: '#FFFFFF' }]}>
        <Image source={icon} style={round} resizeMode="cover" accessibilityIgnoresInvertColors />
      </View>
    );
  }
  return (
    <View style={[styles.disc, round, { backgroundColor: ground }]}>
      <Text style={[t.type.num, { fontSize: Math.round(size * 0.43), color: ink }]}>{network.mark}</Text>
    </View>
  );
}

/**
 * Home's network button, top right (the owner's request of 2026-12-18): only the network's picture, kept quiet and
 * small; a network with no picture shows its name as before. Read out as the network's name. The small dot says the
 * balances are up to date, as the name's dot did.
 */
export function NetworkButton({ network, live, onPress }: { network: Network; live: boolean; onPress: () => void }) {
  const t = useTheme();
  const press = usePress('scale');
  if (!networkIcon(network)) return <Pill label={network.name} live={live} shrink={50} onPress={onPress} />;
  return (
    <Animated.View style={press.animatedStyle}>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={network.name}
        onPress={() => {
          haptic.select();
          onPress();
        }}
        onPressIn={press.onPressIn}
        onPressOut={press.onPressOut}
        style={[styles.button, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
      >
        <NetworkMark network={network} size={30} ground={t.colors.bg} ink={t.colors.ink} />
        {live ? <View style={[styles.live, { backgroundColor: t.colors.ok, borderColor: t.colors.surface }]} /> : null}
      </Pressable>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  disc: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  // As high as the account pill beside it (48), round.
  button: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  live: { position: 'absolute', right: 6, bottom: 6, width: 11, height: 11, borderRadius: 6, borderWidth: 2 },
});
