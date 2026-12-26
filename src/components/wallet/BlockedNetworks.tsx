import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useToast } from '@/components/motion/Toast';
import { Icon } from '@/components/ui';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { authPrompts } from '@/wallet/authPrompts';
import { useAuthorize } from '@/wallet/AuthProvider';
import { keptName, listedAsUnusable, removeCustomNetwork, useCustomNetworks } from '@/wallet/networkState';
import { trySave } from '@/wallet/trySave';

/** Takes an added network (`custom:<chain id>`) off the list, after the owner's authentication. */
export function useRemoveNetwork(): (id: string) => Promise<void> {
  const toast = useToast();
  const authorize = useAuthorize();
  const added = useCustomNetworks();
  return async (id) => {
    const n = added.find((x) => `custom:${x.chainId}` === id);
    if (!n || !(await authorize(authPrompts.networkRemove(keptName(n)), 'network.remove'))) return;
    await trySave(toast, () => removeCustomNetwork(n.chainId));
  };
}

/**
 * The added networks that cannot be used any more: the list was found changed outside the app, or an endpoint is gone
 * from the Keychain (D134). They are no networks, only to be removed, here. Nothing while there are none. On both
 * screens of 7-7: Home leads straight to the second one, and a network missing from its list is explained there too.
 */
export function BlockedNetworks() {
  const t = useTheme();
  const remove = useRemoveNetwork();
  const blocked = useCustomNetworks().filter(listedAsUnusable);
  if (!blocked.length) return null;
  // All of them from another iPhone, whose key is not here: nobody edited them (audit A4, C259).
  const moved = blocked.every((n) => n.blocked === 'moved');
  return (
    <View testID="blocked-networks" style={[styles.box, { backgroundColor: moved ? t.colors.accentSoft : t.colors.dangerSoft }]}>
      <Text style={[styles.note, { color: moved ? t.colors.accent : t.colors.danger }]} accessibilityLiveRegion="polite">
        {moved
          ? tl('前の iPhone で追加したネットワークは、そのままでは使えません。消してから、もう一度追加してください。')
          : tl('追加したネットワークの設定が、アプリの外で書き換えられました。使えないようにしています。消してから、もう一度追加してください。')}
      </Text>
      {blocked.map((n) => (
        <View key={n.chainId} style={styles.row}>
          <Text style={[styles.name, { color: t.colors.ink }]} numberOfLines={1}>
            {keptName(n)}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tl('{name}を消す', { name: keptName(n) })}
            onPress={() => void remove(`custom:${n.chainId}`)}
            style={styles.remove}
          >
            <Icon name="close" color={t.colors.danger} />
          </Pressable>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  box: { borderRadius: 26, padding: 16, gap: 8 },
  note: { fontSize: 14, fontWeight: '700', lineHeight: 21 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { flex: 1, fontSize: 16, fontWeight: '800' },
  remove: { width: 44, height: 44, alignItems: 'center', justifyContent: 'center' },
});
