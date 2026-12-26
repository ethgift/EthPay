import { useRouter } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { useToast } from '@/components/motion/Toast';
import { Button, Screen } from '@/components/ui';
import { MajorTokenList } from '@/components/wallet/MajorTokens';
import { TokenMark } from '@/components/wallet/TokenMark';
import { activeAccount } from '@/core/accounts/accounts';
import { holdingsFirst, majorTokens, notAdded } from '@/core/tokens/majorList';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { useNetwork } from '@/wallet/chainState';
import { useMajorBalances } from '@/wallet/majorState';
import { everyToken, removedTokens, restoreToken, useTokenPrefs } from '@/wallet/tokenState';
import { trySave } from '@/wallet/trySave';
import { useWallet } from '@/wallet/WalletProvider';

/**
 * 7-8 トークンの追加 ⓪ (the owner's request of 2026-12-16): the major tokens of this network that are not on the
 * owner's list, those the address holds first, with a search by ticker. A row goes on to トークンの追加 ① with its
 * address, where its contract is read and checked as for one typed by hand (docs/TOKEN_LIST.md). Only a token not
 * on this list needs its address typed: 一覧にないトークン below.
 *
 * A listed currency the owner took off the list (JPYC, COINU) is put back from the top of this screen, as from ①.
 */
export default function TokenPickScreen() {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const wallet = useWallet();
  const [network] = useNetwork();
  const prefs = useTokenPrefs();
  const account = activeAccount(wallet.accounts);
  const gone = removedTokens(network.id, prefs);
  // One changed outside the app is offered too: トークンの管理 says to add it again from here (audit A4-L30, J14).
  const majors = notAdded(majorTokens(network.id), everyToken(network.id, prefs).filter((x) => !x.unsure));
  const major = useMajorBalances(account?.address, network.id, true);

  return (
    <Screen
      title={tl('トークンの追加')}
      back
      scroll
      footer={<Button label={tl('一覧にないトークンを追加')} variant="secondary" icon="plus" onPress={() => router.push('/manage/token-add')} />}
    >
      <Text style={[styles.lead, { color: t.colors.sub }]}>{tl('{network} の主なトークンから選んでください', { network: network.name })}</Text>
      {gone.length ? (
        <View style={{ gap: 10 }}>
          <Text style={[styles.lead, { color: t.colors.sub }]}>{tl('一覧から消した通貨')}</Text>
          {gone.map((tok) => (
            <View key={tok.id} style={[styles.gone, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
              <TokenMark token={tok} size={44} room={12} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.goneName, { color: t.colors.ink }]}>{tok.symbol}</Text>
                <Text style={[styles.note, { color: t.colors.sub }]}>{tl(tok.note)}</Text>
              </View>
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={tl('{symbol} を一覧に戻す', { symbol: tok.symbol })}
                onPress={async () => {
                  if (await trySave(toast, () => restoreToken(tok.id))) toast.show(tl('{symbol} を一覧に戻しました', { symbol: tok.symbol }));
                }}
                style={[styles.put, { backgroundColor: t.colors.raise }]}
              >
                <Text style={[styles.putText, { color: t.colors.accent }]}>{tl('戻す')}</Text>
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
      <MajorTokenList
        key={network.id}
        tokens={holdingsFirst(majors, major.balances)}
        balances={major.balances}
        status={major.status}
        onRetry={() => void major.refresh()}
        onPick={(m) => router.push({ pathname: '/manage/token-add', params: { address: m.address } })}
      />
    </Screen>
  );
}

const styles = StyleSheet.create({
  lead: { fontSize: 15, fontWeight: '800' },
  note: { fontSize: 14, fontWeight: '700' },
  gone: { minHeight: 72, borderRadius: 24, paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  goneName: { fontSize: 17, fontWeight: '800' },
  put: { minHeight: 44, minWidth: 68, borderRadius: 22, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  putText: { fontSize: 15, fontWeight: '800' },
});
