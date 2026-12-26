import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useToast } from '@/components/motion/Toast';
import { Button, Icon, Screen } from '@/components/ui';
import { RPC_GUIDES, rpcStepsPath } from '@/core/guide/rpcGuides';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { authPrompts } from '@/wallet/authPrompts';
import { useAuthorize } from '@/wallet/AuthProvider';
import { useNetwork } from '@/wallet/chainState';
import { maskRpcUrl, OWN_RPC_NOT_HERE, ownRpcAllowed, setRpcUrl, useRpcUnread, useRpcUrl } from '@/wallet/rpcKeys';
import { trySave } from '@/wallet/trySave';

/**
 * 接続先: shows the current endpoint (public or your own), and leads to 3-2,
 * how to get an API key at a provider (rpc-steps), and to 7-6 to paste one.
 */
export default function RpcGuideScreen() {
  const t = useTheme();
  const router = useRouter();
  const authorize = useAuthorize();
  const toast = useToast();
  const [network] = useNetwork();
  const own = useRpcUrl(network.id);
  // The owner's own could not be read: what stands above is used meanwhile, and is not what they chose (audit A4, C305).
  const unread = useRpcUnread(network.id);
  // An added network's endpoint is the one given when it was added: none of the owner's own is set over it, and what
  // the card shows is that one, never 「標準」 (found 2026-12-17: a paste here asked for the PIN and kept nothing).
  const allowed = ownRpcAllowed(network.id);

  return (
    <Screen title={tl('接続先')} back scroll>
      <View style={[styles.current, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
        <Text style={[styles.label, { color: t.colors.sub }]}>{tl('{network} のいまの接続先', { network: network.name })}</Text>
        <Text style={[styles.value, { color: t.colors.ink }]}>
          {own ? maskRpcUrl(own) : allowed || !network.rpcs[0] ? tl('標準（公開の接続先）') : maskRpcUrl(network.rpcs[0])}
        </Text>
        {unread ? (
          <Text testID="rpc-unread" style={[styles.label, { color: t.colors.accent }]} accessibilityLiveRegion="polite">
            {tl('自分の接続先を登録していても、いまは読めません。スマホを再起動しても同じなら、もう一度貼り付けてください。')}
          </Text>
        ) : null}
        {own ? (
          <Pressable
            accessibilityRole="button"
            // Changing the endpoint asks for the PIN, back to the standard one too (D77).
            onPress={async () => {
              if (await authorize(authPrompts.rpcRemove(network.name), 'rpc.remove')) await trySave(toast, () => setRpcUrl(network.id, null));
            }}
            style={styles.remove}
          >
            <Text style={[styles.removeText, { color: t.colors.danger }]}>{tl('標準にもどす')}</Text>
          </Pressable>
        ) : null}
      </View>
      {!allowed ? (
        <Text testID="rpc-not-here" style={[styles.lead, { color: t.colors.ink }]}>
          {tl(OWN_RPC_NOT_HERE)}
        </Text>
      ) : null}
      {allowed ? (
        <Text style={[styles.lead, { color: t.colors.ink }]}>
          {tl('自分の APIキーを使うと、残高の読み込みや送金が安定します。無料で作れます。')}
        </Text>
      ) : null}
      {(allowed ? RPC_GUIDES : []).map((g) => (
        <Pressable
          key={g.id}
          accessibilityRole="button"
          onPress={() => router.push(rpcStepsPath(g.id))}
          style={[styles.provider, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
        >
          <View style={[styles.mark, { backgroundColor: t.colors.action }]}>
            <Text style={[styles.markText, { color: t.colors.onAction }]}>{g.name.slice(0, 1)}</Text>
          </View>
          <View style={{ flex: 1 }}>
            <Text style={[styles.value, { color: t.colors.ink }]}>{tl('{name} で作る', { name: g.name })}</Text>
            <Text style={[styles.label, { color: t.colors.sub }]}>{tl('手順を見ながら、公式サイトで作ります')}</Text>
          </View>
          <Icon name="chevronRight" color={t.colors.sub} />
        </Pressable>
      ))}
      {allowed ? <Button label={tl('もう持っている（貼り付ける）')} variant="secondary" icon="paste" onPress={() => router.push('/settings/rpc-paste')} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  current: { borderRadius: 26, padding: 18, gap: 6 },
  label: { fontSize: 14, fontWeight: '700' },
  value: { fontSize: 18, fontWeight: '800' },
  remove: { alignSelf: 'flex-start', minHeight: 36, justifyContent: 'center' },
  removeText: { fontSize: 15, fontWeight: '800' },
  lead: { fontSize: 16, fontWeight: '700', lineHeight: 25 },
  provider: { minHeight: 84, borderRadius: 26, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', gap: 14 },
  mark: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center' },
  markText: { fontSize: 20, fontWeight: '800' },
});
