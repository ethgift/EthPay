import { useFocusEffect, useRouter } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, StyleSheet, Text, View } from 'react-native';

import { PressableScale } from '@/components/motion/PressableScale';
import { useToast } from '@/components/motion/Toast';
import { Icon, Screen } from '@/components/ui';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { askedIfNeeded, beginPasscodeVisit, endPasscodeVisit } from '@/wallet/authGate';
import { authPrompts } from '@/wallet/authPrompts';
import { useAskPin, useAuthorize } from '@/wallet/AuthProvider';
import { usePhoneKeepsKey } from '@/wallet/phoneLock';
import { useWallet } from '@/wallet/WalletProvider';

/**
 * パスコードを変える (the owner, 2026-12-26; docs/DEVICE_LOCK.md 3): what opens EthPay, the phone's own passcode or one of
 * the app's own. Settings asks who it is before it comes here ('passcode.open'); arrived at in any other way, it asks by
 * itself, and shows nothing before the answer.
 *
 * The confirmation counts for what is changed in this visit, for a minute (the owner, 2026-12-26; authGate's
 * beginPasscodeVisit says what that gave up of D106 and what limits it): here, in settings/pin and in settings/passcode.
 * Once the app is left, the screen closes, and Settings asks again.
 */
export default function PasscodeWayScreen() {
  const t = useTheme();
  const router = useRouter();
  const wallet = useWallet();
  const authorize = useAuthorize();
  const askPin = useAskPin();
  const toast = useToast();
  const keeps = usePhoneKeepsKey();
  const own = wallet.mode !== 'device';
  const [visit, setVisit] = useState(beginPasscodeVisit);
  const open = visit !== null;
  useEffect(() => () => void (visit && endPasscodeVisit(visit)), [visit]);

  /** The app was left: this visit is over. Another screen over this one is not closed; this one is, when it is back. */
  const over = useRef(false);
  const focused = useRef(false);
  const leave = useCallback(() => (router.canGoBack() ? router.back() : router.replace('/settings')), [router]);
  useFocusEffect(
    useCallback(() => {
      focused.current = true;
      if (over.current) leave();
      return () => void (focused.current = false);
    }, [leave]),
  );
  useEffect(() => {
    // 'background' only: 'inactive' is also a Face ID prompt or the notification shade (iOS).
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'background' || over.current) return;
      over.current = true;
      setVisit(null);
      if (focused.current) leave();
    });
    return () => sub.remove();
  }, [leave]);

  const asked = useRef(false);
  useEffect(() => {
    if (open || asked.current) return;
    asked.current = true;
    let live = true;
    void authorize(authPrompts.passcodeOpen, 'passcode.open').then((ok) => {
      if (!live || over.current) return;
      const began = ok ? beginPasscodeVisit() : null;
      if (began) setVisit(began);
      else leave();
    });
    return () => void (live = false);
    // Once, as the screen comes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const changing = useRef(false);
  const toPhone = async () => {
    if (changing.current) return;
    changing.current = true;
    try {
      // The question, when there is one, is read before Face ID can answer it (audit A4-M7).
      const r = await askedIfNeeded(
        'passcode.off',
        () => wallet.passcodeOff(),
        () => authorize(authPrompts.passcodeOff, 'passcode.off', { sheetFirst: true }),
      );
      // Says why it cannot be done: nothing is asked while the red band is up.
      if (r === 'strict') await askPin(authPrompts.passcodeOff, async () => ({ kind: 'wrong', message: tl('できませんでした') }));
      else if (r === 'nolock') toast.show(tl('先に、スマホの画面ロックを決めてください。'));
      else if (r === 'failed') toast.show(tl('できませんでした'));
    } catch {
      toast.show(tl('できませんでした'));
    } finally {
      changing.current = false;
    }
  };

  if (!open) return <View testID="passcode-way-closed" style={{ flex: 1, backgroundColor: t.colors.bg }} />;
  return (
    <Screen title={tl('パスコードを変える')} back scroll>
      <View style={{ gap: 14 }}>
        <Way
          label={tl('スマホのパスコードと同じ')}
          chosen={!own}
          note={own && !keeps ? tl('先に、スマホの画面ロックを決めてください。') : tl('スマホを開ける人は、EthPay も開けます。')}
          disabled={own && !keeps}
          onPress={() => own && void toPhone()}
        />
        {/* Only that there is one: its digits are kept nowhere, so they cannot be shown. */}
        <Way
          label={tl('アプリ専用のパスコード')}
          chosen={own}
          note={own ? tl('設定済み') : undefined}
          leads
          onPress={() => router.push(own ? '/settings/pin' : '/settings/passcode')}
        />
      </View>
    </Screen>
  );
}

function Way({ label, chosen, note, disabled = false, leads = false, onPress }: { label: string; chosen: boolean; note?: string; disabled?: boolean; leads?: boolean; onPress: () => void }) {
  const t = useTheme();
  return (
    <PressableScale
      accessibilityRole="radio"
      accessibilityLabel={note ? `${label}、${note}` : label}
      accessibilityState={{ checked: chosen, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={[styles.row, { backgroundColor: chosen ? t.colors.accentSoft : t.colors.surface, boxShadow: t.shadows.soft }]}
    >
      <View style={[styles.dot, { borderColor: chosen ? t.colors.accent : t.colors.sub, opacity: disabled ? 0.5 : 1 }]}>
        {chosen ? <View style={[styles.fill, { backgroundColor: t.colors.accent }]} /> : null}
      </View>
      <View style={styles.text}>
        <Text style={[styles.label, { color: disabled ? t.colors.sub : t.colors.ink }]}>{label}</Text>
        {note ? <Text style={[styles.note, { color: t.colors.sub }]}>{note}</Text> : null}
      </View>
      {leads ? <Icon name="chevronRight" size={20} color={t.colors.sub} /> : null}
    </PressableScale>
  );
}

const styles = StyleSheet.create({
  row: { minHeight: 76, borderRadius: 26, paddingHorizontal: 18, paddingVertical: 14, flexDirection: 'row', alignItems: 'center', gap: 14 },
  dot: { width: 24, height: 24, borderRadius: 12, borderWidth: 2, alignItems: 'center', justifyContent: 'center' },
  fill: { width: 12, height: 12, borderRadius: 6 },
  text: { flex: 1, gap: 3 },
  label: { fontSize: 18, fontWeight: '800' },
  note: { fontSize: 13, fontWeight: '700', lineHeight: 18 },
});
