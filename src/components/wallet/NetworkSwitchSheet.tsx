import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { Button } from '@/components/ui';
import { t as tl } from '@/i18n';
import type { SwitchQuestion } from '@/wallet/applyPayment';
import { useTheme } from '@/theme';

/**
 * The question asked before a payment request (a QR, a pasted link) moves the wallet to another network (audit L29,
 * the owner's words): nothing changes unless 切り替えて支払う is pressed. `ask` answers false when the sheet is closed
 * any other way, its screen going away included (audit A2-L38).
 */
export function useSwitchQuestion(): { ask: (q: SwitchQuestion) => Promise<boolean>; sheet: ReactNode } {
  const t = useTheme();
  const [open, setOpen] = useState<(SwitchQuestion & { answer: (yes: boolean) => void }) | null>(null);
  // A question still open as its screen goes away is answered no, so the request that asked ends (audit A2-L38).
  const pending = useRef<((yes: boolean) => void) | null>(null);
  useEffect(() => () => pending.current?.(false), []);
  const ask = useCallback(
    (q: SwitchQuestion) =>
      new Promise<boolean>((answer) => {
        pending.current = answer;
        setOpen({ ...q, answer });
      }),
    [],
  );
  const answer = (yes: boolean) => {
    open?.answer(yes);
    setOpen(null);
  };
  const sheet = (
    <BottomSheet visible={!!open} onClose={() => answer(false)} accessibilityLabel={tl('ネットワークの切り替え')}>
      {open ? (
        <View style={{ gap: 18 }}>
          <Text style={[styles.text, { color: t.colors.ink }]} accessibilityRole="header">
            {tl('この支払いは異なるネットワークで求められています。\n支払いが求めるネットワーク：{want}\nこちらが設定してるネットワーク：{current}\nネットワークを切り替えて支払いますか？', { want: open.want.name, current: open.current.name })}
          </Text>
          <Button label={tl('切り替えて支払う')} onPress={() => answer(true)} />
          <Button label={tl('やめる')} variant="secondary" onPress={() => answer(false)} />
        </View>
      ) : null}
    </BottomSheet>
  );
  return { ask, sheet };
}

const styles = StyleSheet.create({
  text: { fontSize: 18, fontWeight: '800', lineHeight: 28 },
});
