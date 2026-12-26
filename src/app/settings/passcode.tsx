import { usePreventRemove, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useToast } from '@/components/motion/Toast';
import { Button, Screen } from '@/components/ui';
import { CautionNote } from '@/components/wallet/CautionNote';
import { NewPasscode } from '@/components/wallet/NewPasscode';
import type { PinResult } from '@/components/wallet/PinPad';
import { isStorageFull, STORAGE_FULL_SAVE_TEXT } from '@/core/vault/storageFull';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { askedIfNeeded } from '@/wallet/authGate';
import { authPrompts } from '@/wallet/authPrompts';
import { useAuthorize } from '@/wallet/AuthProvider';
import { useWallet } from '@/wallet/WalletProvider';

/**
 * アプリ専用のパスコード, turned on (docs/DEVICE_LOCK.md 3.3): what forgetting it means, said once before it is chosen; the
 * new passcode twice. Opened from settings/passcode-way, and from the red band (NoLockBand) when the phone lost
 * its screen lock: nothing can be asked then, and the open wallet is what the passcode is made from.
 */
export default function PasscodeScreen() {
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const toast = useToast();
  const wallet = useWallet();
  const authorize = useAuthorize();
  const [choosing, setChoosing] = useState(false);
  // The change itself cannot be stopped half way (as in settings/pin, audit A4 C263).
  const [saving, setSaving] = useState(false);
  usePreventRemove(saving, () => {});
  /** The screen was left: what is open then is another one. */
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => void (gone.current = true);
  }, []);

  const onSet = async (pin: string): Promise<PinResult> => {
    const save = async () => {
      setSaving(true);
      try {
        await wallet.passcodeOn(pin);
      } finally {
        setSaving(false);
      }
    };
    try {
      // The confirmation at the door counts for a minute (authGate, beginPasscodeVisit). Otherwise asked here, last, and
      // once: the passcode put in is kept meanwhile. Read before Face ID can answer it (audit A4-M7).
      const ask = async () => (await authorize(authPrompts.passcodeOn, 'passcode.on', { sheetFirst: true })) && !gone.current;
      return (await askedIfNeeded('passcode.on', save, ask)) === 'no' ? { kind: 'clear' } : { kind: 'ok' };
    } catch (e) {
      if (isStorageFull(e)) return { kind: 'wrong', message: tl(STORAGE_FULL_SAVE_TEXT) };
      throw e;
    }
  };

  if (choosing) {
    return (
      <View style={{ flex: 1 }}>
        <NewPasscode
          onSet={onSet}
          onDone={() => {
            toast.show(tl('パスコードを設定しました'));
            if (!gone.current) router.back();
          }}
          dropOnLeave
        />
        <Pressable
          accessibilityRole="button"
          disabled={saving}
          onPress={() => router.back()}
          style={{ position: 'absolute', right: 16, top: insets.top + 12, height: 44, paddingHorizontal: 12, justifyContent: 'center' }}
        >
          <Text style={{ color: t.colors.accent, fontSize: 17, fontWeight: '800' }}>{tl('やめる')}</Text>
        </Pressable>
      </View>
    );
  }
  return (
    <Screen
      back
      title={tl('アプリ専用のパスコード')}
      footer={<Button label={tl('パスコードを決める')} onPress={() => setChoosing(true)} />}
    >
      <View style={{ gap: 18 }}>
        <Text style={[t.type.body, { color: t.colors.ink }]}>{tl('EthPay を、スマホのパスコードの代わりに、6 桁の数字で守ります。')}</Text>
        <CautionNote text={tl('忘れると、指紋・顔で開ける間だけ、決め直せます。どちらもできない時は、バックアップからしか戻せません。')} />
      </View>
    </Screen>
  );
}
