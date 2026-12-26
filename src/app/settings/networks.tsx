import { useRouter } from 'expo-router';
import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/motion/PressableScale';
import { Icon, Screen } from '@/components/ui';
import { BlockedNetworks } from '@/components/wallet/BlockedNetworks';
import { NetworkMark } from '@/components/wallet/NetworkMark';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { useNetwork } from '@/wallet/chainState';
import { useRpcKeyLabel } from '@/wallet/rpcKeys';

const MARK = 44;

/**
 * 7-7 ネットワークと接続先: the network Home and sends use, and where the app reaches it (the standard public
 * endpoints or the owner's own key, 3-2). Only what is in use now, one row each, so that both are in view at once (the
 * owner's request of 2026-12-26: the list of networks pushed the endpoint off the screen); a tap goes on to where it
 * is changed.
 */
export default function NetworksScreen() {
  const t = useTheme();
  const router = useRouter();
  const [network] = useNetwork();
  const rpcLabel = useRpcKeyLabel();

  return (
    <Screen title={tl('ネットワークと接続先')} back scroll>
      <BlockedNetworks />
      <InUse
        heading={tl('ネットワーク')}
        value={network.name}
        label={tl('ネットワーク {network}。変える', { network: network.name })}
        mark={<NetworkMark network={network} size={MARK} ground={t.colors.bg} ink={t.colors.ink} />}
        onPress={() => router.push('/settings/network-pick')}
      />
      <InUse
        heading={tl('接続先')}
        value={rpcLabel}
        label={tl('接続先 {label}', { label: rpcLabel })}
        mark={
          <View style={[styles.mark, { backgroundColor: t.colors.bg }]}>
            <Icon name="link" size={24} color={t.colors.ink} strokeWidth={2.4} />
          </View>
        }
        onPress={() => router.push('/settings/rpc-guide')}
      />
    </Screen>
  );
}

/** What is in use now, under its heading. `label` is what is read out for the row. */
function InUse({ heading, value, label, mark, onPress }: { heading: string; value: string; label: string; mark: ReactNode; onPress: () => void }) {
  const t = useTheme();
  return (
    <View style={{ gap: 10 }}>
      <Text style={[styles.section, { color: t.colors.sub }]}>{heading}</Text>
      <PressableScale
        accessibilityRole="button"
        accessibilityLabel={label}
        onPress={onPress}
        style={[styles.row, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
      >
        {mark}
        <Text style={[styles.name, { color: t.colors.ink }]} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.5}>
          {value}
        </Text>
        <Icon name="chevronRight" size={20} color={t.colors.sub} />
      </PressableScale>
    </View>
  );
}

const styles = StyleSheet.create({
  section: { fontSize: 15, fontWeight: '800', marginTop: 6 },
  row: { height: 72, borderRadius: 26, paddingHorizontal: 16, flexDirection: 'row', alignItems: 'center', gap: 14 },
  mark: { width: MARK, height: MARK, borderRadius: MARK / 2, alignItems: 'center', justifyContent: 'center' },
  name: { flex: 1, fontSize: 18, fontWeight: '800' },
});
