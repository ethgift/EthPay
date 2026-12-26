import * as Clipboard from 'expo-clipboard';
import { useNetworkState } from 'expo-network';
import { useLocalSearchParams, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { Skeleton } from '@/components/motion/Skeleton';
import { useToast } from '@/components/motion/Toast';
import { Button, Screen, TextField } from '@/components/ui';
import { CautionNote } from '@/components/wallet/CautionNote';
import { TokenMark } from '@/components/wallet/TokenMark';
import type { TokenInfo } from '@/core/tokens/info';
import { passesForMajor, renamedMajor } from '@/core/tokens/majorList';
import { customToken } from '@/core/tokens/registry';
import { isAddressLike } from '@/core/tokens/transfer';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { useNetwork } from '@/wallet/chainState';
import { useFlowSteps } from '@/wallet/flowSteps';
import { isOffline } from '@/wallet/online';
import { tokenDraft } from '@/wallet/tokenDraft';
import { readTokenInfoChecked } from '@/wallet/tokenInfoCheck';
import { allTokens, removedTokens, restoreToken, useTokenPrefs } from '@/wallet/tokenState';
import { trySave } from '@/wallet/trySave';

/**
 * 7-8 トークンの追加 ①: one field for the contract address. When it is a
 * token on this network, its name and symbol are shown; つぎへ goes on to
 * its letter and colour (token-look.tsx), an address and a note for it
 * (token-options.tsx), then to its 送金認証の設定
 * (token-amount.tsx), where it is added.
 *
 * A listed currency the owner took off the list (7-9) is put back from
 * here: it is offered under the field with 戻す, and its address typed
 * into the field puts it back too. It is never added a second time by
 * hand, so it always comes back as the currency the app knows.
 *
 * Opened with `address` (after paying with a token that is not registered,
 * audit M15; or a token picked from the major tokens, token-pick.tsx and the
 * last page of Home), the field starts with it; everything else is as when it
 * is typed: the list is a convenience, not trust (docs/TOKEN_LIST.md). With
 * `from: 'home'`, adding it goes back to Home rather than to 7-9.
 *
 * A token whose symbol reads as a major token's while it is another contract
 * (a "USDC" that is not the list's) is added only after a caution under its
 * card, as a listed currency's lookalike is (audit L11).
 *
 * A contract that could not be asked is not one that is not there (audit
 * A4-I80): the screen says that the endpoint did not answer, reads again when
 * that line is pressed, and by itself once the phone is back on the internet.
 */
export default function TokenAddScreen() {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const [network] = useNetwork();
  const prefs = useTokenPrefs();
  const gone = removedTokens(network.id, prefs);
  const params = useLocalSearchParams<{ address?: string; from?: string }>();
  const [text, setText] = useState(() => (typeof params.address === 'string' && isAddressLike(params.address) ? params.address.trim() : ''));
  const [found, setFound] = useState<{ for: string; info: TokenInfo | null | 'unread' } | null>(null);
  const addr = /^0x[0-9a-fA-F]{40}$/.test(text.trim()) ? text.trim() : null;
  const asking = addr && `${network.id}|${addr}`;
  const offline = isOffline(useNetworkState());
  const [tries, setTries] = useState(0);
  // The question the chain has answered: not asked again when the phone's connection comes and goes.
  const answered = useRef<string | null>(null);

  // A new visit starts clean; within one visit, going on and back keeps what was typed on both screens.
  useEffect(() => {
    tokenDraft.clear();
    tokenDraft.setOrigin(params.from === 'home' ? 'home' : 'tokens');
    // Where the flow ends is fixed when it starts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const visited = useFlowSteps('token', 1);

  useEffect(() => {
    if (!addr || !asking) {
      answered.current = null;
      return;
    }
    if (answered.current === asking) return;
    let live = true;
    // What is kept for good is not one RPC's word: read otherwise by a public RPC, it is not found (audit A2-L33).
    readTokenInfoChecked(network.id, addr).then(
      (info) => {
        if (!live) return;
        answered.current = asking;
        setFound({ for: asking, info });
      },
      () => live && setFound({ for: asking, info: 'unread' }),
    );
    return () => {
      live = false;
    };
  }, [addr, asking, network.id, offline, tries]);

  const said = asking && found?.for === asking ? found.info : undefined;
  const unread = said === 'unread';
  const result = said === 'unread' ? undefined : said;
  // As it will be added: with the name its contract gave (the note of the new token starts as that, ③), and marked
  // when its symbol or name reads as a listed currency's (audit L11).
  const draft = result ? customToken(network.id, result.address, result.symbol, result.decimals, {}, result.name) : null;
  // Not the list's token of that ticker (a lookalike of USDC): said under the card, never for a listed currency's lookalike, which says more.
  const notMajor = result && draft && !draft.imitates ? passesForMajor(network.id, result.address, result.symbol) : undefined;
  // The list's own token, calling itself something else than when the list was made (audit A4-I35).
  const renamed = result && draft && !draft.imitates ? renamedMajor(network.id, result.address, result.symbol) : undefined;
  // The one of them that stands under the card; read again at the question that adds the token (C290).
  const warning = draft?.imitates
    ? tl('名前が {symbol} と同じか、よく似ています。アプリが知っている {symbol} とは、別のアドレスのトークンです。', { symbol: draft.imitates })
    : draft?.sameAs
      ? tl('{symbol} と同じアドレスです。ただし、このネットワークの接続先はあなたが入れたもので、アプリは本物か確かめられません。', { symbol: draft.sameAs })
      : notMajor
        ? tl('主なトークンの一覧の {symbol}（{address}）とは、別のアドレスのトークンです。偽物かもしれません。', {
            symbol: notMajor.symbol,
            address: `${notMajor.address.slice(0, 8)}…${notMajor.address.slice(-6)}`,
          })
        : renamed
          ? tl('主なトークンの一覧では {listed} ですが、いまは {symbol} と名乗っています。', { listed: renamed.symbol, symbol: result!.symbol })
          : null;
  const already = result ? allTokens(network.id, prefs).some((x) => x.address?.toLowerCase() === result.address.toLowerCase()) : false;
  // The address of a listed currency that was taken off: it is put back, not added by hand.
  const back = result ? gone.find((x) => x.address?.toLowerCase() === result.address.toLowerCase()) : undefined;
  const restore = async (id: string, symbol: string) => {
    if (!(await trySave(toast, () => restoreToken(id)))) return false;
    toast.show(tl('{symbol} を一覧に戻しました', { symbol }));
    return true;
  };
  const next = back
    ? async () => {
        if (!(await restore(back.id, back.symbol))) return;
        router.dismissTo(tokenDraft.origin() === 'home' ? '/' : '/manage/tokens');
      }
    : draft && !already
      ? () => {
          tokenDraft.set(draft, warning);
          router.push('/manage/token-look');
        }
      : undefined;

  return (
    <Screen
      title={tl('トークンの追加')}
      step={[1, 4, visited]}
      scroll
      onSwipeNext={next}
      back
      footer={
        <Button
          label={back ? tl('一覧に戻す') : already ? tl('もう入っています') : tl('つぎへ')}
          trailingIcon={back || already ? undefined : 'arrowRight'}
          disabled={!next}
          onPress={next}
        />
      }
    >
      <TextField
        label={tl('トークンのコントラクトアドレス')}
        value={text}
        onChangeText={setText}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="visible-password"
      />
      <Button label={tl('貼り付ける')} variant="secondary" icon="paste" onPress={async () => setText((await Clipboard.getStringAsync()).trim())} />
      {addr && said === undefined ? <Skeleton width="100%" height={96} radius={26} /> : null}
      {result && draft ? (
        <View style={[styles.card, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
          <TokenMark token={back ?? draft} size={52} room={14} />
          <View style={{ flex: 1, gap: 2 }}>
            <Text style={[styles.name, { color: t.colors.ink }]}>{draft.symbol}</Text>
            <Text style={[styles.note, { color: t.colors.sub }]}>{back ? tl('一覧から消した通貨です') : (draft.name ?? draft.symbol)}</Text>
          </View>
        </View>
      ) : null}
      {draft?.imitates && !back && !already ? (
        <View style={[styles.fake, { backgroundColor: t.colors.dangerSoft }]} accessibilityLiveRegion="polite">
          <Text style={[styles.fakeTitle, { color: t.colors.danger }]}>{tl('これは {symbol} ではありません', { symbol: draft.imitates })}</Text>
          <Text style={[styles.fakeText, { color: t.colors.danger }]}>{warning}</Text>
        </View>
      ) : null}
      {warning && !draft?.imitates && !back && !already ? (
        <CautionNote testID={draft?.sameAs ? 'same-address' : notMajor ? 'not-major' : 'renamed-major'} text={warning} />
      ) : null}
      {addr && result === null ? (
        <Text style={[styles.err, { color: t.colors.danger }]}>{tl('{network} では、このアドレスのトークンが見つかりません', { network: network.name })}</Text>
      ) : null}
      {unread ? (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            setFound(null);
            setTries((n) => n + 1);
          }}
          style={styles.retry}
        >
          <Text style={[styles.retryText, { color: t.colors.sub }]}>{tl('接続先が答えないので、確かめられませんでした　もう一度')}</Text>
        </Pressable>
      ) : null}
      <Text style={[styles.warn, { color: t.colors.sub }]}>
        {tl('同じ名前の偽物のトークンがあります。公式のサイトに書かれたアドレスだけを入れてください。')}
      </Text>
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
                onPress={() => void restore(tok.id, tok.symbol)}
                style={[styles.put, { backgroundColor: t.colors.raise }]}
              >
                <Text style={[styles.putText, { color: t.colors.accent }]}>{tl('戻す')}</Text>
              </Pressable>
            </View>
          ))}
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  card: { height: 96, borderRadius: 26, paddingHorizontal: 18, flexDirection: 'row', alignItems: 'center', gap: 14 },
  name: { fontSize: 20, fontWeight: '800' },
  note: { fontSize: 14, fontWeight: '700' },
  err: { fontSize: 16, fontWeight: '800' },
  retry: { minHeight: 44, justifyContent: 'center' },
  retryText: { fontSize: 15, fontWeight: '800', lineHeight: 22 },
  fake: { borderRadius: 22, padding: 16, gap: 6 },
  fakeTitle: { fontSize: 18, fontWeight: '800' },
  fakeText: { fontSize: 14, fontWeight: '700', lineHeight: 21 },
  warn: { fontSize: 14, fontWeight: '700', lineHeight: 21 },
  lead: { fontSize: 15, fontWeight: '800' },
  gone: { minHeight: 72, borderRadius: 24, paddingHorizontal: 16, paddingVertical: 10, flexDirection: 'row', alignItems: 'center', gap: 12 },
  goneName: { fontSize: 17, fontWeight: '800' },
  put: { minHeight: 44, minWidth: 68, borderRadius: 22, paddingHorizontal: 16, alignItems: 'center', justifyContent: 'center' },
  putText: { fontSize: 15, fontWeight: '800' },
});
