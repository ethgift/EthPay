import { Pressable, StyleSheet, Text, View } from 'react-native';

import type { NetworkId } from '@/core/chain/networks';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { useRpcSource } from '@/wallet/rpcSource';

/**
 * One small line saying the owner's own endpoint is the one answering (audit H3, R2-L2; auth-gates-rpc.md §4):
 * it decides balances, fees and what became of a send, and nothing on screen said so. Nothing on the standard
 * endpoints. The host only, never the key.
 */
export function RpcBadge({ networkId, onStandard }: { networkId: NetworkId; onStandard?: () => void }) {
  const t = useTheme();
  const src = useRpcSource(networkId);
  if (src.kind === 'public') return null;
  if (src.disagreed) {
    return (
      <View style={[styles.band, { backgroundColor: t.colors.dangerSoft }]}>
        <Text style={[styles.text, { color: t.colors.danger, flex: 1 }]}>{tl('接続先の答えがほかと合いませんでした')}</Text>
        {onStandard ? (
          <Pressable accessibilityRole="button" hitSlop={8} onPress={onStandard}>
            <Text style={[styles.text, styles.link, { color: t.colors.danger }]}>{tl('標準にもどす')}</Text>
          </Pressable>
        ) : null}
      </View>
    );
  }
  const known = src.provider !== null;
  const text = known
    ? tl('接続先：自分の {provider}', { provider: src.provider ?? '' })
    : src.custom
      ? tl('接続先：自分の接続先（{host}）', { host: src.host })
      : tl('接続先：知らない接続先（{host}）', { host: src.host });
  const warn = !known && !src.custom;
  return (
    <Text style={[styles.text, styles.line, { color: warn ? t.colors.accent : t.colors.sub }]} numberOfLines={1} ellipsizeMode="middle">
      {text}
    </Text>
  );
}

const styles = StyleSheet.create({
  band: { flexDirection: 'row', alignItems: 'center', gap: 10, borderRadius: 14, paddingVertical: 8, paddingHorizontal: 12 },
  text: { fontSize: 13, fontWeight: '700' },
  line: { textAlign: 'center' },
  link: { textDecorationLine: 'underline' },
});
