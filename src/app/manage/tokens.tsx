import { useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';

import { domainOf } from '@/components/browser/bookmarkNote';
import { BottomSheet } from '@/components/motion/BottomSheet';
import { useToast } from '@/components/motion/Toast';
import { Button, Screen, Switch } from '@/components/ui';
import { TokenEditSheet } from '@/components/wallet/TokenEditSheet';
import { TokenMark } from '@/components/wallet/TokenMark';
import { readTokenInfo } from '@/core/tokens/info';
import { majorTokens } from '@/core/tokens/majorList';
import { tokenMemo, type Token } from '@/core/tokens/registry';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { toBrowser } from '@/wallet/browserScreen';
import { webParams } from '@/wallet/browserTabs';
import { getClient, useNetwork } from '@/wallet/chainState';
import { keptTokens, rememberTokenName, setTokenShown, useTokenPrefs } from '@/wallet/tokenState';
import { trySave } from '@/wallet/trySave';

/**
 * 7-9 トークンの管理: the tokens on this network, each shown on Home or
 * hidden. The network's own currency comes first and is always shown
 * (fees are paid in it); it is the one row with nothing to change. Every
 * other token, the listed ones (JPYC, COINU) as much as the ones the
 * owner added, has 編集: its look, an address and a note for it, and
 * taking it off the list (TokenEditSheet).
 *
 * Under each symbol stands the token's note: the owner's own, or else
 * the token's name (Ether, JPY Coin, Pepe). A token added before names
 * were kept has its name read from its contract here, once.
 *
 * トークンを追加 opens the major tokens of the network first (token-pick.tsx,
 * the owner's request of 2026-12-16); a network without such a list (one the
 * owner added) goes straight to typing the contract's address.
 */
export default function TokensScreen() {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const [network] = useNetwork();
  const prefs = useTokenPrefs();
  const all = keptTokens(network.id, prefs);
  const list = [...all.filter((x) => !x.address), ...all.filter((x) => !!x.address)];
  const [editing, setEditing] = useState<Token | null>(null);

  const nameless = all.filter((x) => x.address && !x.name && prefs.custom.some((c) => c.id === x.id));
  const asked = nameless.map((x) => x.id).join(' ');
  useEffect(() => {
    if (!asked) return;
    let live = true;
    for (const tok of nameless) {
      readTokenInfo(getClient(network.id), tok.address as string).then(
        (info) => live && info && rememberTokenName(tok.id, info.name),
        () => {},
      );
    }
    return () => {
      live = false;
    };
    // The tokens to ask about are named by `asked`.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asked, network.id]);

  return (
    <Screen
      title={tl('トークンの管理')}
      back
      scroll
      footer={<Button label={tl('トークンを追加')} variant="secondary" icon="plus" onPress={() => router.push(majorTokens(network.id).length ? '/manage/token-pick' : '/manage/token-add')} />}
    >
      <Text style={[styles.lead, { color: t.colors.sub }]}>{network.name}</Text>
      {list.map((tok) => {
        const fixed = !tok.address;
        const shown = fixed || !prefs.hidden.includes(tok.id);
        return (
          <View key={tok.id} style={[styles.row, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}>
            {fixed ? (
              <TokenMark token={tok} size={48} room={14} />
            ) : (
              <Pressable accessibilityRole="button" accessibilityLabel={tl('{symbol} を編集する', { symbol: tok.symbol })} onPress={() => setEditing(tok)} hitSlop={6}>
                <TokenMark token={tok} size={48} room={14} />
              </Pressable>
            )}
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={[styles.name, { color: t.colors.ink }]}>{tok.symbol}</Text>
              {/* An added token (audit L11), or an added network's own currency (A2-L51), that reads as a listed currency. */}
              {tok.imitates ? <Text style={[styles.fake, { color: t.colors.danger }]}>{tl('偽物の可能性：{symbol} ではありません', { symbol: tok.imitates })}</Text> : null}
              {tok.unsure ? (
                <Text testID="token-unsure" style={[styles.note, { color: tok.unsure === 'moved' ? t.colors.accent : t.colors.danger }]}>
                  {tok.unsure === 'moved'
                    ? tl('前の iPhone で追加したトークンです。「トークンを追加」から、もう一度追加してください。')
                    : tl('このトークンの設定が、アプリの外で書き換えられました。「トークンを追加」から、もう一度追加してください。')}
                </Text>
              ) : (
                <Text style={[styles.note, { color: t.colors.sub }]} numberOfLines={2}>
                  {tokenMemo(tok)}
                </Text>
              )}
              {/* Where 「サイトを開く」 goes, before it is pressed (audit A4-L5). */}
              {!fixed && tok.url ? (
                <Text style={[styles.note, { color: t.colors.sub }]} numberOfLines={1} ellipsizeMode="head">
                  {domainOf(tok.url)}
                </Text>
              ) : null}
              {fixed ? null : (
                <View style={styles.actions}>
                  <Pressable accessibilityRole="button" accessibilityLabel={tl('{symbol} の編集', { symbol: tok.symbol })} onPress={() => setEditing(tok)} style={styles.action}>
                    <Text style={[styles.actionText, { color: t.colors.accent }]}>{tl('編集')}</Text>
                  </Pressable>
                  {tok.url ? (
                    <Pressable
                      accessibilityRole="link"
                      accessibilityLabel={tl('{symbol} のサイトを開く', { symbol: tok.symbol })}
                      onPress={() => toBrowser(router, webParams(tok.url as string))}
                      style={styles.action}
                    >
                      <Text style={[styles.actionText, { color: t.colors.accent }]}>{tl('サイトを開く')}</Text>
                    </Pressable>
                  ) : null}
                </View>
              )}
            </View>
            {fixed ? null : <Switch value={shown} onValueChange={(v) => void trySave(toast, () => setTokenShown(tok.id, v))} accessibilityLabel={tl('{symbol} をホームに出す', { symbol: tok.symbol })} />}
          </View>
        );
      })}

      <BottomSheet visible={!!editing} onClose={() => setEditing(null)} accessibilityLabel={tl('トークンの編集')}>
        {editing ? <TokenEditSheet key={editing.id} token={editing} onClose={() => setEditing(null)} /> : null}
      </BottomSheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  lead: { fontSize: 15, fontWeight: '800' },
  row: { minHeight: 84, borderRadius: 26, paddingHorizontal: 18, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 14 },
  name: { fontSize: 18, fontWeight: '800' },
  note: { fontSize: 13, fontWeight: '700' },
  fake: { fontSize: 13, fontWeight: '800' },
  actions: { flexDirection: 'row', gap: 16 },
  action: { minHeight: 32, justifyContent: 'center' },
  actionText: { fontSize: 13, fontWeight: '800' },
});
