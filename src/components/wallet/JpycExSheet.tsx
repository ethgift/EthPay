import { useRouter } from 'expo-router';
import { useEffect, useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { BottomSheet } from '@/components/motion/BottomSheet';
import { Button } from '@/components/ui';
import { JPYC_EX_URL } from '@/core/tokens/jpycEx';
import type { Token } from '@/core/tokens/registry';
import { t as tl } from '@/i18n';
import { tokenColor, tokenFlow, useTheme } from '@/theme';
import { toBrowser } from '@/wallet/browserScreen';
import { webParams } from '@/wallet/browserTabs';

/**
 * 2-7 JPYC の発行・償還 (the owner's order of 2026-12-17, made short on 2026-12-18, docs/JPYC_EX.md): from the JPYC
 * card on Home. Issuing (yen → JPYC) and redeeming (JPYC → yen) are JPYC's own business, done on its site JPYC EX;
 * this sheet is the way there and nothing more.
 *
 * Only three things (the owner, 2026-12-18): where it is done, what 発行 and 償還 are in a line each (smaller, grey),
 * and the button. It opens one page, written in the app (JPYC_EX_URL), in the in-app browser, whose own checks of the
 * address go on as ever. The address and the redemption send are no longer here: the owner registers and picks the
 * address on JPYC EX itself, and sends from Home as ever.
 */
export function JpycExSheet({ visible, onClose, token }: { visible: boolean; onClose: () => void; token: Token }) {
  const t = useTheme();
  const router = useRouter();
  const flow = tokenFlow(tokenColor(token));

  // The sheet is a window of its own (a Modal): it goes before the next screen comes. It is still under the finger
  // while it slides away, so one press leaves and a second does nothing (no second tab).
  const left = useRef(false);
  useEffect(() => {
    if (visible) left.current = false;
  }, [visible]);
  const openSite = () => {
    if (left.current) return;
    left.current = true;
    onClose();
    toBrowser(router, webParams(JPYC_EX_URL));
  };

  return (
    <BottomSheet visible={visible} onClose={onClose} accessibilityLabel={tl('JPYC の発行・償還')}>
      <View style={styles.body}>
        <Text style={[t.type.body, styles.lead, { color: t.colors.ink }]}>{tl('JPYCの発行・償還はJPYC社のサイト「JPYC EX」で実行してください。')}</Text>
        <View style={styles.notes}>
          <Text style={[styles.note, { color: t.colors.sub }]}>{tl('発行：円をJPYC社に銀行振込で送金し、同額のJPYCを送金してもらう。')}</Text>
          <Text style={[styles.note, { color: t.colors.sub }]}>{tl('償還：JPYCをJPYC社に送金し、同額の円を銀行振込で返してもらう。')}</Text>
        </View>
        <Button label={tl('JPYC EX を開く')} trailingIcon="arrowRight" flow={flow} coin={token} onPress={openSite} />
      </View>
    </BottomSheet>
  );
}

const styles = StyleSheet.create({
  body: { gap: 16 },
  lead: { fontSize: 17, fontWeight: '700', lineHeight: 26 },
  notes: { gap: 6 },
  note: { fontSize: 14, fontWeight: '600', lineHeight: 21 },
});
