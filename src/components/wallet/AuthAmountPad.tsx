import { StyleSheet, Text, View } from 'react-native';

import { AmountText } from '@/components/motion/AmountText';
import { NumberPad, usePadRoom } from '@/components/ui';
import { authAct } from '@/core/limits/words';
import { formatTyped, parseAmount } from '@/core/tokens/amount';
import { t as tl } from '@/i18n';
import { tokenAccent, tokenColor, useTheme } from '@/theme';

import { TokenMark } from './TokenMark';
import type { useAmountInput } from './useAmountInput';

/** What is typed so far as an amount in the smallest unit. Nothing typed is 0. */
export function typedAuthAmount(text: string, decimals: number): bigint {
  return (text ? parseAmount(text.replace(/\.$/, ''), decimals) : null) ?? 0n;
}

type Props = {
  token: { id: string; symbol: string; decimals: number; mark?: string };
  input: ReturnType<typeof useAmountInput>;
  /** 「Face ID」, 「指紋認証」 or 「パスワード認証」: what the owner is asked for (useAuthLabel). */
  authLabel: string;
  /** On a screen of its own: the room its keys have there (usePadRoom), and the margin of the page. In a sheet, which scrolls, none. */
  room?: ReturnType<typeof usePadRoom>;
};

/** The sheet's own margin (BottomSheet). */
const SHEET_MARGIN = 24;

/**
 * The number pad for one token's 送金認証の設定 (7-11, and the second step
 * of adding a token): the 24-hour amount up to which the swipe alone
 * sends. It reads as a sentence around the number, and says in words what
 * 0 means: every send is confirmed.
 */
export function AuthAmountPad({ token, input, authLabel, room }: Props) {
  const t = useTheme();
  const c = tokenAccent(tokenColor(token), t.scheme);
  const zero = typedAuthAmount(input.text, token.decimals) === 0n;
  return (
    <View style={{ gap: Math.min(14, room?.gap ?? 14) }}>
      <View onLayout={room?.part('amount')} style={{ gap: 14 }}>
        <View style={styles.head}>
          <TokenMark token={token} size={40} room={12} />
          <Text style={[t.type.title, { color: t.colors.ink }]}>{tl('{symbol}　24時間で', { symbol: token.symbol })}</Text>
        </View>
        <View style={styles.amount}>
          <AmountText
            text={input.text ? formatTyped(input.text) : '0'}
            color={zero ? t.colors.sub : t.colors.ink}
            style={{ ...t.type.amount, fontSize: 56, lineHeight: 62 }}
            margin={room ? undefined : SHEET_MARGIN}
          />
          <Text style={[styles.says, { color: zero ? t.colors.accent : t.colors.sub }]}>
            {zero ? tl('毎回、{auth}を求めます', { auth: authAct(authLabel) }) : tl('これをこえる送金で、{auth}を求めます', { auth: authAct(authLabel) })}
          </Text>
        </View>
      </View>
      <NumberPad tint={c.main} onDigit={input.onDigit} onDelete={input.onDelete} extraKey="decimal" height={room?.pad} />
    </View>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12 },
  amount: { alignItems: 'center', gap: 4, paddingVertical: 4 },
  says: { fontSize: 15, fontWeight: '800', textAlign: 'center' },
});
