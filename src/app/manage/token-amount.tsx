import { Redirect, useRouter } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { ScrollView } from 'react-native-gesture-handler';

import { useToast } from '@/components/motion/Toast';
import { Button, Screen, usePadRoom } from '@/components/ui';
import { AuthAmountPad, typedAuthAmount } from '@/components/wallet/AuthAmountPad';
import { useAmountInput } from '@/components/wallet/useAmountInput';
import { authAmountName, authAmountSays } from '@/core/limits/words';
import { formatAmount } from '@/core/tokens/amount';
import type { Token } from '@/core/tokens/registry';
import { t as tl } from '@/i18n';
import { tokenColor, tokenFlow, useTheme } from '@/theme';
import { authPrompts } from '@/wallet/authPrompts';
import { useAuthorize } from '@/wallet/AuthProvider';
import { useFlowSteps } from '@/wallet/flowSteps';
import { tokenDraft } from '@/wallet/tokenDraft';
import { addCustomToken } from '@/wallet/tokenState';
import { trySave } from '@/wallet/trySave';
import { useAuthLabel } from '@/wallet/useAuthLabel';

/**
 * 7-8 トークンの追加 ④: the token's 送金認証の設定, set as part of adding
 * it. It starts at 0, so every send of the new token is confirmed unless
 * the owner types an amount here. Adding is confirmed with Face ID or the
 * PIN once, at 0 too (audit L32, D78).
 */
export default function TokenAmountScreen() {
  // The token found on the screen before; opened any other way, there is nothing to add.
  // Read when this screen opens: it carries the letter and colour, the address and the note from the screens before.
  const [token] = useState(() => tokenDraft.get());
  return token ? <AmountStep token={token} /> : <Redirect href="/manage/token-add" />;
}

function AmountStep({ token }: { token: Token }) {
  const t = useTheme();
  const router = useRouter();
  const toast = useToast();
  const authorize = useAuthorize();
  const authLabel = useAuthLabel();
  const visited = useFlowSteps('token', 4);
  const room = usePadRoom(2);
  // Starts from what was typed before, if the owner went back to the address and came here again.
  const input = useAmountInput(token.decimals, tokenDraft.amountText());
  const amount = typedAuthAmount(input.text, token.decimals);
  const text = input.text;
  useEffect(() => {
    tokenDraft.setAmountText(text);
  }, [text]);

  const add = async () => {
    // Asked once, at 0 too (audit L32, D78): with an amount, the same question says what the amount does.
    const says = authPrompts.tokenAdd(token, amount > 0n ? formatAmount(amount, token.decimals, 8) : null);
    const warning = tokenDraft.warning();
    if (!(await (warning ? authorize(says, 'token.add', { warning }) : authorize(says, 'token.add')))) return;
    if (!(await trySave(toast, () => addCustomToken(token, amount)))) return;
    // Back where adding began: 7-9, or Home when the token was picked from its last page (docs/TOKEN_LIST.md).
    const home = tokenDraft.origin() === 'home';
    tokenDraft.clear();
    toast.show(tl('{symbol} を追加しました', { symbol: token.symbol }));
    router.dismissTo(home ? '/' : '/manage/tokens');
  };

  return (
    <Screen title={authAmountName()} back step={[4, 4, visited]} footer={<Button label={tl('追加する')} flow={tokenFlow(tokenColor(token))} coin={token} onPress={() => void add()} />}>
      <ScrollView {...room.page}>
        <Text onLayout={room.part('says')} style={[styles.says, { color: t.colors.sub }]}>
          {authAmountSays(authLabel)}
        </Text>
        <AuthAmountPad token={token} input={input} authLabel={authLabel} room={room} />
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  says: { fontSize: 15, fontWeight: '700', lineHeight: 22 },
});
