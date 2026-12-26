import { Pressable, StyleSheet, Text, View } from 'react-native';

import { haptic } from '@/components/motion/haptics';
import { useToast } from '@/components/motion/Toast';
import { Icon } from '@/components/ui';
import { selectableNetworks, type NetworkId } from '@/core/chain/networks';
import { t as tl } from '@/i18n';
import { flowGlow, flowGradient, useTheme } from '@/theme';
import { useNetwork } from '@/wallet/chainState';
import { useCustomNetworks } from '@/wallet/networkState';
import { trySave } from '@/wallet/trySave';

import { NetworkMark } from './NetworkMark';

const ORDER: NetworkId[] = ['ethereum', 'base', 'polygon', 'sepolia', 'local'];

type Props = {
  /** Called after a network was picked. */
  onPicked?: () => void;
  /** Shows 「ネットワークを追加・管理」 at the end when given. */
  onManage?: () => void;
  /** Renders after each row's label, e.g. a remove button on the settings screen. */
  trailing?: (id: NetworkId, on: boolean) => React.ReactNode;
  /** Row fill: `sheet` rows sit on a white sheet. */
  tone?: 'screen' | 'sheet';
};

/**
 * The networks to pick from (7-7), for the sheet behind Home's network pill
 * and the settings screen. The one in use is a solid ink row.
 */
export function NetworkList({ onPicked, onManage, trailing, tone = 'sheet' }: Props) {
  const t = useTheme();
  const toast = useToast();
  const [current, setNetwork] = useNetwork();
  useCustomNetworks(); // re-render when one is added or removed
  const rank = (id: NetworkId) => (ORDER.includes(id) ? ORDER.indexOf(id) : ORDER.length);
  const list = selectableNetworks(__DEV__).sort((a, b) => rank(a.id) - rank(b.id));
  const rest = tone === 'sheet' ? t.colors.bg : t.colors.surface;

  return (
    <View role="radiogroup" style={{ gap: 10 }}>
      {list.map((n) => {
        const on = n.id === current.id;
        const fg = on ? t.flow.brand.on : t.colors.ink;
        return (
          <Pressable
            key={n.id}
            role="radio"
            aria-checked={on}
            accessibilityLabel={`${n.name} ${n.note}`}
            onPress={() => {
              if (!on) haptic.select();
              // On a full phone the one in use stays, and that is said (audit A4-J183).
              void trySave(toast, () => setNetwork(n.id));
              onPicked?.();
            }}
            style={[
              styles.row,
              on
                ? { backgroundImage: flowGradient(t.flow.brand), boxShadow: flowGlow(t.flow.brand, t.scheme) }
                : { backgroundColor: rest, boxShadow: tone === 'screen' ? t.shadows.soft : t.shadows.none },
            ]}
          >
            <NetworkMark network={n} size={44} ground={on ? 'rgba(255,255,255,0.22)' : tone === 'sheet' ? t.colors.surface : t.colors.bg} ink={fg} />
            <View style={{ flex: 1, gap: 1 }}>
              <Text style={[styles.name, { color: fg }]} numberOfLines={1}>
                {n.name}
              </Text>
              <Text style={[styles.note, { color: on ? fg : t.colors.sub }]} numberOfLines={1}>
                {n.note}
              </Text>
            </View>
            {on ? <Icon name="check" color={fg} strokeWidth={2.8} /> : null}
            {trailing?.(n.id, on)}
          </Pressable>
        );
      })}
      {onManage ? (
        <Pressable accessibilityRole="button" onPress={onManage} style={styles.manage}>
          <Icon name="plus" size={20} color={t.colors.accent} />
          <Text style={[styles.manageText, { color: t.colors.accent }]}>{tl('ネットワークを追加・管理')}</Text>
        </Pressable>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { height: 72, borderRadius: 26, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 14 },
  name: { fontSize: 18, fontWeight: '800' },
  note: { fontSize: 13, fontWeight: '700', opacity: 0.85 },
  manage: { alignSelf: 'center', minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 6 },
  manageText: { fontSize: 16, fontWeight: '800' },
});
