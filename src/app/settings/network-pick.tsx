import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Button, Icon, Screen, Switch } from '@/components/ui';
import { BlockedNetworks, useRemoveNetwork } from '@/components/wallet/BlockedNetworks';
import { NetworkList } from '@/components/wallet/NetworkList';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { devLoopback, useDevLoopback } from '@/wallet/devLoopback';

/**
 * 7-7 ネットワークを選ぶ: the networks to pick from, reached from the one in use (settings/networks) and from Home's
 * sheet. A pick goes back to where it was opened. The added ones are removed here, and 「ネットワークを追加」 adds one
 * by its RPC URL. Test networks are listed only in development builds.
 */
export default function NetworkPickScreen() {
  const t = useTheme();
  const router = useRouter();
  const remove = useRemoveNetwork();
  const loopback = useDevLoopback();

  return (
    <Screen
      title={tl('ネットワークを選ぶ')}
      back
      scroll
      footer={<Button label={tl('ネットワークを追加')} variant="secondary" icon="plus" onPress={() => router.push('/settings/network-add')} />}
    >
      <BlockedNetworks />

      <NetworkList
        tone="screen"
        onPicked={() => router.back()}
        trailing={(id, on) =>
          !on && id.startsWith('custom:') ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={tl('このネットワークを消す')}
              onPress={() => void remove(id)}
              style={styles.remove}
            >
              <Icon name="close" color={t.colors.sub} />
            </Pressable>
          ) : null
        }
      />

      {/* Development builds, away from an Android emulator: the 'local' chain only by a switch that is off at every launch (audit L36). */}
      {__DEV__ && !devLoopback.onEmulator() ? (
        <View style={[styles.dev, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
          <View style={styles.devRow}>
            <Text style={[styles.devLabel, { color: t.colors.ink }]}>{tl('この Mac のチェーンを使う（この起動の間だけ）')}</Text>
            <Switch value={loopback.chain} onValueChange={(v) => devLoopback.set('chain', v)} accessibilityLabel={tl('この Mac のチェーンを使う')} />
          </View>
          <Text style={[styles.devNote, { color: t.colors.sub }]}>{tl('開発用。USB の adb reverse でつないだ時だけ、オンにしてください。ほかのアプリが同じ口で待っていると、にせのチェーンにつながります。')}</Text>
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  remove: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
  dev: { borderRadius: 26, padding: 16, gap: 8 },
  devRow: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  devLabel: { flex: 1, fontSize: 16, fontWeight: '800' },
  devNote: { fontSize: 13, fontWeight: '700' },
});
