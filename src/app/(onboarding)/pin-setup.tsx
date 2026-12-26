import { useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';

import { DoneRing } from '@/components/motion/DoneRing';
import { BackButton, Button, Screen } from '@/components/ui';
import { NewPasscode } from '@/components/wallet/NewPasscode';
import type { PinResult } from '@/components/wallet/PinPad';
import { screenLock } from '@/core/guard/screenLock';
import { isStorageFull, STORAGE_FULL_SAVE_TEXT } from '@/core/vault/storageFull';
import { t as tl } from '@/i18n';
import { space, useTheme } from '@/theme';
import { phoneKeepsKey } from '@/wallet/phoneLock';
import { useWallet } from '@/wallet/WalletProvider';

/** How long the done ring stands before the app goes on: as long as after a PIN (PinPad). */
const RING_MS = 650;

/**
 * 1-5 保存: right after the first wallet is made or imported, it is encrypted and saved; until here it existed only in
 * memory. On a phone with a screen lock nothing is asked (the owner, 2026-12-25; docs/DEVICE_LOCK.md 5.1): the phone's
 * lock keeps the key, and this screen only shows that it is being saved. Without one, a passcode of the app's own is
 * chosen here, and there is no way past it (5.2).
 */
export default function PinSetupScreen() {
  const t = useTheme();
  const router = useRouter();
  const wallet = useWallet();
  // Decided once, as the screen opens.
  const [keeps, setKeeps] = useState(phoneKeepsKey);
  const commitRef = useRef<(() => boolean) | null>(null);
  // Checked once: after saving, nothing is pending but the done animation still has to play.
  const [hadPending] = useState(() => wallet.hasPending());
  // The first run started over meanwhile (away longer than the auto-lock time, D107): nothing is pending any more.
  const [round] = useState(wallet.setupRound);

  if (!hadPending || wallet.setupRound !== round) {
    // Reached without a wallet in progress (e.g. after a restart): start over.
    return (
      <View style={{ flex: 1, paddingVertical: 24, paddingHorizontal: space.screen, backgroundColor: t.colors.bg }}>
        <BackButton onPress={() => router.replace('/welcome')} />
      </View>
    );
  }
  if (keeps) return <SaveBehindPhoneLock onPasscode={() => setKeeps(false)} />;

  // A lock after the last digit (the app left) keeps the new wallet locked: the commit then leads to the lock
  // screen (audit A2-L36).
  const onSet = async (pin: string, since?: number): Promise<PinResult> => {
    try {
      commitRef.current = (await wallet.finishSetup(pin, since)).commit;
      return { kind: 'ok' };
    } catch (e) {
      // No free space: the wallet was not saved (D110, audit A2-L37).
      if (isStorageFull(e)) return { kind: 'wrong', message: tl(STORAGE_FULL_SAVE_TEXT) };
      throw e;
    }
  };
  return (
    <NewPasscode
      detail={screenLock() === 'none' ? tl('このスマホには画面ロックがないので、EthPay だけのパスコードで守ります。') : undefined}
      // The second time, the sixth digit sets the PIN: a leave from then on leads to the lock screen (A2-L36),
      // not back to the first screen (D107).
      onStart={(second) => (second ? wallet.confirmingSetup(true) : wallet.lockCount())}
      // Not set: a long time away from here starts the first run over again (D107), and one that came in the moment
      // between the sixth digit and this answer does it now (`since`: the lock count at the digit).
      onMismatch={(since) => void wallet.confirmingSetup(false, since)}
      onSet={onSet}
      onDone={() => commitRef.current?.()}
    />
  );
}

/** Saves the wallet with the key behind the phone's lock, as the screen comes up. Says so only when it did not work. */
function SaveBehindPhoneLock({ onPasscode }: { onPasscode: () => void }) {
  const t = useTheme();
  const wallet = useWallet();
  const [state, setState] = useState<'saving' | 'done' | 'failed' | 'full'>('saving');
  const save = async () => {
    setState('saving');
    try {
      const { commit } = await wallet.finishSetup(null, wallet.lockCount());
      setState('done');
      setTimeout(commit, RING_MS);
    } catch (e) {
      setState(isStorageFull(e) ? 'full' : 'failed');
    }
  };
  const began = useRef(false);
  useEffect(() => {
    if (began.current) return;
    began.current = true;
    void save();
    // Once, as the screen comes up.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (state === 'saving' || state === 'done') {
    return (
      <View style={[styles.ring, { backgroundColor: t.colors.bg, backgroundImage: t.gradients.screen }]}>
        <DoneRing
          state={state === 'done' ? 'done' : 'loading'}
          size={112}
          accessibilityLabel={state === 'done' ? tl('ウォレットができました') : tl('ウォレットを保存しています')}
        />
      </View>
    );
  }
  return (
    <Screen
      title={state === 'full' ? tl('スマホの空きが足りません') : tl('保存できませんでした')}
      footer={
        <View style={{ gap: 12 }}>
          <Button label={tl('もう一度')} onPress={() => void save()} />
          {/* A phone whose lock does not take the key would never get past here. */}
          {state === 'failed' ? <Button label={tl('EthPay のパスコードで守る')} variant="secondary" onPress={onPasscode} /> : null}
        </View>
      }
    >
      <Text testID="save-failed" style={[t.type.body, { color: t.colors.sub }]}>
        {state === 'full' ? tl('スマホの空きを作ってから、もう一度ためしてください。') : tl('ウォレットの鍵を、スマホのロックで守れませんでした。')}
      </Text>
    </Screen>
  );
}

const styles = StyleSheet.create({ ring: { flex: 1, alignItems: 'center', justifyContent: 'center' } });
