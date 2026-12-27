import { useLocalSearchParams, useRouter } from 'expo-router';
import { useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View, type ScrollViewInstance } from 'react-native';

import { TxActionDialog } from '@/components/browser/TxActionDialog';
import { TxHistoryList } from '@/components/browser/TxHistoryList';
import { TxProgress } from '@/components/browser/TxProgress';
import { Icon, Screen } from '@/components/ui';
import { activeAccount } from '@/core/accounts/accounts';
import { finished, inProgress, type TxRecord } from '@/core/activity/activity';
import { explorerAddressUrl, explorerRecordUrl, getNetwork } from '@/core/chain/networks';
import { siteName } from '@/core/browser/siteUrl';
import { nativeToken } from '@/core/tokens/registry';
import { t as tl } from '@/i18n';
import { space, useTheme } from '@/theme';
import { toBrowser } from '@/wallet/browserScreen';
import { webParams } from '@/wallet/browserTabs';
import { useNetwork } from '@/wallet/chainState';
import { ownSendLine, useOwnSends } from '@/wallet/reserved';
import { useActivity } from '@/wallet/txActivity';
import { useTxFocus } from '@/wallet/txNotice';
import { useWallet } from '@/wallet/WalletProvider';

/**
 * 2-5 履歴: the transactions of one account on one network. The same
 * lists as in the browser's wallet sheet (docs/SCREENS.md 3-1), as a
 * screen of their own: the ones in progress on top (tapping one offers
 * what can be done about it), then the finished ones under their days.
 *
 * The app keeps no list of what came in (it runs no server that could tell): the line over the lists opens the
 * address's own page on the explorer, where both are seen, from the first day on (the owner, 2026-12-27).
 *
 * Opened from 「もっと見る」 on the home screen it shows the account and
 * the network in use. Opened from a notice ("approve 完了") it shows the
 * account and network of that transaction, and lights its row for a few
 * seconds.
 */
export default function HistoryScreen() {
  const t = useTheme();
  const router = useRouter();
  const wallet = useWallet();
  const [network] = useNetwork();
  const activity = useActivity();
  const params = useLocalSearchParams<{ tx?: string }>();
  const focus = useTxFocus();
  const scroll = useRef<ScrollViewInstance>(null);
  const [picked, setPicked] = useState<string | null>(null);
  // Where the finished ones start inside the scrolling area: the lit row's place is counted from there.
  const listTop = useRef(0);

  const led = params.tx ? activity.find((x) => x.id === params.tx) : undefined;
  const active = activeAccount(wallet.accounts);
  const from = led?.from ?? active?.address;
  const net = led ? getNetwork(led.network) : network;
  const owner = from ? wallet.accounts.accounts.find((a) => a.address.toLowerCase() === from.toLowerCase()) : undefined;
  // With the owner's own sends whose number is still asked for (発信待ち; audit A4-L71).
  const awaiting = useOwnSends();
  const busy = from ? inProgress([...awaiting.map(ownSendLine), ...activity], from, net.id) : [];
  const past = from ? finished(activity, from, net.id) : [];
  const linkOf = (r: TxRecord) => explorerRecordUrl(net, r);
  const all = from ? explorerAddressUrl(net, from) : null;
  const openLink = (url: string) => toBrowser(router, webParams(url));

  return (
    <Screen title={tl('履歴')} back contentStyle={styles.screen}>
      <Text style={[styles.whose, { color: t.colors.sub }]} numberOfLines={1}>
        {owner ? tl('{name}・{network}', { name: owner.name, network: net.name }) : net.name}
      </Text>
      {all ? (
        <Pressable accessibilityRole="link" onPress={() => openLink(all)} style={[styles.all, { backgroundColor: t.colors.accentSoft }]}>
          <Text style={[styles.allText, { color: t.colors.accent }]}>{tl('受け取りも含めて、{site} で全部見る', { site: siteName(all) })}</Text>
          <Icon name="external" size={18} color={t.colors.accent} strokeWidth={2.4} />
        </Pressable>
      ) : null}
      <ScrollView ref={scroll} style={styles.scroll} contentContainerStyle={styles.content} showsVerticalScrollIndicator={false}>
        <TxProgress records={busy} all={activity} linkOf={linkOf} onOpenLink={openLink} onPick={setPicked} />
        {past.length ? (
          <View testID="history-list" onLayout={(e) => (listTop.current = e.nativeEvent.layout.y)}>
            <TxHistoryList
              records={past}
              linkOf={linkOf}
              onOpenLink={openLink}
              onScreen
              litId={focus?.id ?? null}
              onLitLayout={(y) => scroll.current?.scrollTo({ y: Math.max(0, listTop.current + y - 12), animated: true })}
            />
          </View>
        ) : busy.length ? null : (
          <Text style={[styles.none, { color: t.colors.sub }]}>{tl('終わったトランザクションは、まだありません')}</Text>
        )}
      </ScrollView>
      <TxActionDialog
        record={picked ? (activity.find((x) => x.id === picked) ?? null) : null}
        feeSymbol={nativeToken(net.id).symbol}
        onClose={() => setPicked(null)}
        linkOf={linkOf}
        onOpenLink={openLink}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { gap: 10 },
  whose: { fontSize: 14, fontWeight: '800' },
  all: { minHeight: 48, borderRadius: 16, paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 10 },
  allText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 22 },
  // To the screen's edges, so that a row's ring of light is not cut at the sides.
  scroll: { flex: 1, marginHorizontal: -space.screen },
  content: { paddingHorizontal: space.screen, paddingTop: 6, paddingBottom: 40, gap: 16 },
  none: { fontSize: 15, fontWeight: '700', paddingVertical: 32, textAlign: 'center' },
});
