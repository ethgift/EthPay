import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { PressableScale } from '@/components/motion/PressableScale';
import { useToast } from '@/components/motion/Toast';
import { Button, Icon, Screen } from '@/components/ui';
import { AuthAmountPad, typedAuthAmount } from '@/components/wallet/AuthAmountPad';
import { TokenMark } from '@/components/wallet/TokenMark';
import { useAmountInput } from '@/components/wallet/useAmountInput';
import { clockNowOrWall } from '@/core/guard/clock';
import { authAmount, setLimit, usedInWindow } from '@/core/limits/limits';
import { authAmountName, authAmountSays } from '@/core/limits/words';
import { formatAmount, toDecimalString } from '@/core/tokens/amount';
import type { Token } from '@/core/tokens/registry';
import { t as tl, tr } from '@/i18n';
import { useJsonStore } from '@/store/jsonStore';
import { tokenAccent, tokenColor, tokenFlow, useTheme } from '@/theme';
import { authPrompts } from '@/wallet/authPrompts';
import { useAuthorize } from '@/wallet/AuthProvider';
import { getHistoryStore, useNetwork, useTokens } from '@/wallet/chainState';
import { getContactsStore, getLimitsStore } from '@/wallet/protectedStores';
import { useTamperOnce } from '@/wallet/tamperOnce';
import { allTokens } from '@/wallet/tokenState';
import { trySave } from '@/wallet/trySave';
import { useAuthLabel } from '@/wallet/useAuthLabel';

/** As many as the number pad takes: an amount is shown as it was set (audit A4-I191). */
const DIGITS = 8;

/**
 * 7-11 送金認証の設定: per token, how much can go out in 24 hours with the
 * swipe alone, with a bar of what is used now. A send past that amount is
 * confirmed with Face ID or the PIN. Every token starts at 0, which means
 * every send is confirmed. People who are 「認証なしOK」 are never asked
 * about and not counted, whatever the amount.
 * Tap a token to change its amount. Every change needs Face ID or the PIN.
 */
export default function LimitsScreen() {
  const t = useTheme();
  const authLabel = useAuthLabel();
  const name = authAmountName();
  const [network] = useNetwork();
  const shown = useTokens();
  const store = getLimitsStore();
  const limits = useJsonStore(store);
  // An amount set for a token goes on counting when it is taken off Home: its row stays, to be seen and lowered (audit A4-L142).
  const tokens = [...shown, ...allTokens(network.id).filter((x) => authAmount(limits, x.id) > 0n && !shown.some((s) => s.id === x.id))];
  // Said on this visit; the zeros are saved, and it is not said again (audit A4, C306).
  const reset = useTamperOnce(store, 'limits.v1');
  const history = useJsonStore(getHistoryStore());
  const contacts = useJsonStore(getContactsStore());
  const [editing, setEditing] = useState<Token | null>(null);
  // The window is measured from when the screen opened, on the clock nobody can set.
  const [now] = useState(() => clockNowOrWall());

  return (
    <Screen title={authAmountName()} back scroll>
      {reset ? (
        <View style={[styles.warn, { backgroundColor: reset === 'moved' ? t.colors.accentSoft : t.colors.dangerSoft }]}>
          <Icon name={reset === 'moved' ? 'shield' : 'warning'} color={reset === 'moved' ? t.colors.accent : t.colors.danger} />
          <Text style={[styles.warnText, { color: reset === 'moved' ? t.colors.accent : t.colors.danger }]}>
            {reset === 'moved'
              ? tl('前の iPhone で決めた額は使いません。すべて 0（毎回たしかめる）になっています。')
              : tl('{name}がアプリの外で書き換えられました。安全のため、すべて 0（毎回たしかめる）に戻しています。', { name })}
          </Text>
        </View>
      ) : null}
      <View style={{ gap: 6 }}>
        <Text style={[styles.says, { color: t.colors.ink }]}>{authAmountSays(authLabel)}</Text>
        <Text style={[styles.leadSub, { color: t.colors.sub }]}>{tl('0 のときは毎回求めます。「認証なしOK」の相手には、額によらず求めません（同じ相手に続けて送る時や、注意が出る時などは求めます）。')}</Text>
        {/* A receipt can lie: a send said to be turned back still counts (audit H3). */}
        <Text style={[styles.leadSub, { color: t.colors.sub }]}>{tl('失敗した送金も、24時間はこの額に数えます。')}</Text>
      </View>

      {tokens.map((token) => {
        const cap = authAmount(limits, token.id);
        const set = cap > 0n;
        // An unlimited allowance fills the whole amount; show it as full rather than as its huge number.
        const counted = set ? usedInWindow(history, contacts, token.id, now) : 0n;
        const used = counted > cap ? cap : counted;
        const pct = set ? Math.min(100, Number((used * 100n) / cap)) : 0;
        return (
          <PressableScale
            key={token.id}
            accessibilityRole="button"
            accessibilityLabel={tl('{symbol} の{name} {amount} を変える', { symbol: token.symbol, name, amount: formatAmount(cap, token.decimals, DIGITS) })}
            onPress={() => setEditing(token)}
            style={[styles.row, { backgroundColor: t.colors.surface, boxShadow: t.shadows.soft }]}
          >
            <TokenMark token={token} size={52} room={16} />
            <View style={{ flex: 1, gap: 6 }}>
              <Text style={[styles.name, { color: t.colors.ink }]}>{set ? tl('{symbol}　24時間で', { symbol: token.symbol }) : token.symbol}</Text>
              <Text style={[t.type.amount, styles.amount, { color: set ? t.colors.ink : t.colors.sub }]}>
                {set ? (
                  <Text style={styles.made}>{tr('{amount} をこえたら', { amount: <Text style={styles.amount}>{formatAmount(cap, token.decimals, DIGITS)}</Text> })}</Text>
                ) : (
                  formatAmount(cap, token.decimals, DIGITS)
                )}
              </Text>
              {set ? (
                <>
                  <View style={[styles.bar, { backgroundColor: t.colors.raise }]} role="img" aria-label={tl('{pct}% 使用', { pct })}>
                    <View style={[styles.barFill, { width: `${pct}%`, backgroundColor: tokenAccent(tokenColor(token), t.scheme).main }]} />
                  </View>
                  <Text style={[styles.used, { color: t.colors.sub }]}>
                    {used > 0n ? tl('いま {amount} 使用', { amount: formatAmount(used, token.decimals, DIGITS) }) : tl('いまは使っていません')}
                  </Text>
                </>
              ) : (
                <Text style={[styles.used, { color: t.colors.sub }]}>{tl('毎回たしかめます')}</Text>
              )}
            </View>
            <Icon name="chevronRight" color={t.colors.sub} />
          </PressableScale>
        );
      })}

      <View style={[styles.note, { backgroundColor: t.colors.accentSoft }]}>
        <Icon name="faceId" color={t.colors.accent} />
        <Text style={[styles.noteText, { color: t.colors.accent }]}>{tl('変えるときは{auth}で確かめます', { auth: authLabel })}</Text>
      </View>

      <BottomSheet visible={!!editing} onClose={() => setEditing(null)} accessibilityLabel={name}>
        {editing ? (
          <AmountEditor key={editing.id} token={editing} current={authAmount(limits, editing.id)} authLabel={authLabel} onClose={() => setEditing(null)} />
        ) : null}
      </BottomSheet>
    </Screen>
  );
}

/** Number pad for one token's amount ("送金認証の設定の入力"), in a sheet. It starts from the amount set now. */
function AmountEditor({ token, current, authLabel, onClose }: { token: Token; current: bigint; authLabel: string; onClose: () => void }) {
  const toast = useToast();
  const authorize = useAuthorize();
  const store = getLimitsStore();
  const input = useAmountInput(token.decimals, current > 0n ? toDecimalString(current, token.decimals) : '');
  const amount = typedAuthAmount(input.text, token.decimals);
  return (
    <View style={{ gap: 14 }}>
      <AuthAmountPad token={token} input={input} authLabel={authLabel} />
      <Button
        label={tl('{auth}で保存', { auth: authLabel })}
        flow={tokenFlow(tokenColor(token))}
        coin={token}
        disabled={amount === current}
        onPress={async () => {
          // Close this sheet first: the confirmation draws up in its place.
          onClose();
          const says = authPrompts.limitSet(token.symbol, amount > 0n ? formatAmount(amount, token.decimals, DIGITS) : null);
          if (!(await authorize(says, undefined, { high: true }))) return;
          if (await trySave(toast, () => store.update((l) => setLimit(l, token.id, amount)))) toast.show(tl('保存しました'));
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  warn: { borderRadius: 18, padding: 14, flexDirection: 'row', gap: 10 },
  warnText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 22 },
  says: { fontSize: 16, fontWeight: '800', lineHeight: 24 },
  leadSub: { fontSize: 15, fontWeight: '700', lineHeight: 22 },
  row: { minHeight: 104, borderRadius: 28, paddingHorizontal: 20, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 16 },
  name: { fontSize: 15, fontWeight: '800' },
  amount: { fontSize: 30, lineHeight: 34, letterSpacing: -0.5 },
  made: { fontSize: 15, letterSpacing: 0 },
  bar: { height: 8, borderRadius: 4, overflow: 'hidden' },
  barFill: { height: 8, borderRadius: 4 },
  used: { fontSize: 13, fontWeight: '700' },
  note: { marginTop: 8, borderRadius: 18, padding: 16, flexDirection: 'row', alignItems: 'center', gap: 12 },
  noteText: { flex: 1, fontSize: 15, fontWeight: '800', lineHeight: 22 },
});
