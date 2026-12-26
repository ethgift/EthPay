import { useEffect, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text } from 'react-native';

import { Icon } from '@/components/ui';
import { screenLock } from '@/core/guard/screenLock';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { askForPasscode } from '@/wallet/askPasscode';
import { useWallet } from '@/wallet/WalletProvider';

/** Whether the phone says that it has no screen lock, asked again each time the app is back. */
function useNoLock(): boolean {
  const [none, setNone] = useState(() => screenLock() === 'none');
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => s === 'active' && setNone(screenLock() === 'none'));
    return () => sub.remove();
  }, []);
  return none;
}

/**
 * The red band at the very top of the home screen (the owner, 2026-12-24): the phone's lock opens EthPay, and the phone has
 * lost it while the wallet is open. A passcode of the app's own is set from here. Once EthPay has locked, the lock screen
 * asks for one before anything else (docs/DEVICE_LOCK.md 1.4).
 */
export function NoLockBand() {
  const t = useTheme();
  const none = useNoLock();
  const { mode } = useWallet();
  if (!none || mode !== 'device') return null;
  return (
    <Pressable
      testID="no-lock-band"
      accessibilityRole="button"
      accessibilityLiveRegion="polite"
      onPress={askForPasscode}
      style={[styles.band, { backgroundColor: t.colors.dangerSoft }]}
    >
      <Icon name="warning" size={22} color={t.colors.danger} strokeWidth={2.6} />
      <Text style={[t.type.bodyBold, styles.text, { color: t.colors.danger }]}>{tl('スマホの画面ロックがありません。パスコードを設定してください。')}</Text>
      <Icon name="chevronRight" size={20} color={t.colors.danger} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  band: { minHeight: 56, borderRadius: 18, paddingHorizontal: 16, paddingVertical: 12, flexDirection: 'row', alignItems: 'center', gap: 10 },
  text: { flex: 1 },
});
