import { useEffect, useRef, useState } from 'react';
import { AppState, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { A11yBand } from '@/components/wallet/A11yNotice';
import { DeviceLock } from '@/components/wallet/DeviceLock';
import { NewPasscode } from '@/components/wallet/NewPasscode';
import { PinPad, type PinResult } from '@/components/wallet/PinPad';
import { useProtectedSurface } from '@/core/guard/protect';
import { currentNetwork } from '@/core/chain/networks';
import { pinWeakness } from '@/core/vault/pinRules';
import { isStorageFull, STORAGE_FULL_SAVE_TEXT } from '@/core/vault/storageFull';
import { msg, t as tl } from '@/i18n';
import { useSetting } from '@/store/settings';
import { useTheme } from '@/theme';
import { warmMajorTokens } from '@/wallet/majorState';
import { openingCover } from '@/wallet/openingCover';
import { useHoldSiteNotices } from '@/wallet/siteNotice';
import { phoneKeepsKey } from '@/wallet/phoneLock';
import { unlockMark, unlockTimingEnd, unlockTimingStart } from '@/wallet/unlockTiming';
import { useWallet } from '@/wallet/WalletProvider';
import { weakPinNotice } from '@/wallet/weakPinNotice';

/** How long after the lock screen comes up the major tokens' list starts being read (ms): its first frame goes first. */
const WARM_AFTER_MS = 300;

/** Under the title when the wallet locked because the phone's clock was set (D83). */
export const CLOCK_LOCK_NOTE = msg('スマホの時計が変わったので、ロックしました。');

/**
 * 1-3 ロック解除: shown every time the app opens. Face ID / fingerprint is
 * offered straight away; the PIN is always there as the fallback. Three
 * wrong PINs are free; then a one-minute wait, four times longer each time,
 * up to a day (src/core/vault/attempts.ts).
 *
 * That is with a passcode of the app's own. While the phone's lock opens EthPay (mode 'device'), there are no keys: the
 * phone's own prompt, and a button for it (DeviceLock). A new passcode is chosen here, before anything opens, when the
 * phone lost its screen lock ('nolock'), when its key does not open ('stuck'), or when the passcode was forgotten
 * (docs/DEVICE_LOCK.md 1.4, 1.5, 3.4).
 */
export default function LockScreen() {
  // The PIN is kept out of screenshots, recordings and the app switcher (audit R2-M4).
  useProtectedSurface('pin');
  // No site's notice over a PIN screen, as over the PIN sheet (audit L27, A2-L29): they wait until it has gone.
  useHoldSiteNotices(true);
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const wallet = useWallet();
  const [initialWait, setInitialWait] = useState<number | null>(null);
  // Raised when an unlock is refused because the wallet locked meanwhile: the pad starts over (audit A2-L36).
  const [padKey, setPadKey] = useState(0);
  const triedBio = useRef(false);
  const device = wallet.mode === 'device';
  const bio = !device && wallet.biometricsOn();
  const [choosing, setChoosing] = useState<'nolock' | 'stuck' | 'forgotten' | null>(null);
  /** The lock count when the wallet was opened for 'stuck' or 'forgotten': a lock since closed it again. */
  const heldAt = useRef(0);
  const [trouble, setTrouble] = useState<'none' | 'again' | 'stuck' | 'full'>('none');

  useEffect(() => {
    wallet.waitMs().then(setInitialWait, () => setInitialWait(0));
  }, [wallet]);

  // While the PIN is typed: the home screen's list of major tokens is read, a few rows at a time, so the home screen
  // does not read it after the PIN (docs/TECH.md: ロック解除からホームまで). Only the list the app carries is read.
  const [networkSetting] = useSetting('network');
  const networkId = currentNetwork(networkSetting).id;
  useEffect(() => {
    const timer = setTimeout(() => warmMajorTokens(networkId), WARM_AFTER_MS);
    return () => clearTimeout(timer);
  }, [networkId]);

  /**
   * Opens the wallet the vault accepted, with the cover up until the home screen has drawn (wallet/openingCover).
   * `ring`: opened with the PIN, the cover plays the done ring.
   */
  const open = (commit: () => boolean, ring = false): boolean => {
    openingCover.raise({ ring });
    const opened = commit();
    if (!opened) openingCover.drop();
    return opened;
  };

  const tryBiometrics = async () => {
    unlockTimingStart('biometric-asked');
    const r = await wallet.unlockWithBiometrics();
    unlockMark('biometric-answered');
    if (r.ok) open(r.commit);
  };

  const tryDevice = async () => {
    unlockTimingStart('biometric-asked');
    const r = await wallet.unlockWithDevice();
    unlockMark('biometric-answered');
    if (r.ok) return void open(r.commit);
    if (r.reason === 'passcode') setChoosing('nolock');
    else if (r.reason === 'stuck' || r.reason === 'full' || r.reason === 'again') setTrouble(r.reason);
    // The phone gave no answer: the other way is offered from the second time on.
    else if (r.reason === 'unread') setTrouble((was) => (was === 'again' || was === 'stuck' ? 'stuck' : 'again'));
  };

  /** Opened for a new passcode alone: nothing is shown before it is set. */
  const choose = async (why: 'stuck' | 'forgotten', opened: Promise<boolean>) => {
    if (!(await opened)) return;
    heldAt.current = wallet.lockCount();
    setChoosing(why);
  };

  const onPasscode = async (pin: string, since?: number): Promise<PinResult> => {
    // Locked meanwhile (the app was left): what was opened for this is closed, and it starts over.
    if (choosing !== 'nolock' && wallet.lockCount() !== heldAt.current) {
      setChoosing(null);
      return { kind: 'clear' };
    }
    try {
      const { commit } = await wallet.resetPasscode(pin, since);
      if (open(commit, true)) return { kind: 'opened' };
      // Set, and locked as it was: the new passcode opens it now.
      setChoosing(null);
      setPadKey((k) => k + 1);
      return { kind: 'clear' };
    } catch (e) {
      // Locked while it was being set: nothing was changed, or the new passcode opens it.
      if (choosing !== 'nolock' && wallet.lockCount() !== heldAt.current) {
        setChoosing(null);
        return { kind: 'clear' };
      }
      if (isStorageFull(e)) return { kind: 'wrong', message: tl(STORAGE_FULL_SAVE_TEXT) };
      throw e;
    }
  };

  useEffect(() => {
    // Back from the phone's settings with a screen lock again: that opens it, and no passcode is needed.
    if (choosing !== 'nolock') return;
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active' || !phoneKeepsKey()) return;
      setChoosing(null);
      void tryDevice();
    });
    return () => sub.remove();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [choosing]);

  useEffect(() => {
    if ((bio || device) && !triedBio.current) {
      triedBio.current = true;
      // What it sets is set after the phone's answer, not in the effect.
      // eslint-disable-next-line react-hooks/set-state-in-effect
      void (device ? tryDevice() : tryBiometrics());
    }
    // Only once, when the screen first opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    // The pad started over after a refused unlock (audit A2-L36): Face ID / fingerprint first, as on a lock screen
    // opened now.
    if (padKey > 0 && bio && wallet.status === 'locked') void tryBiometrics();
    // Only when the pad starts over.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [padKey]);

  const onSubmit = async (pin: string, since?: number): Promise<PinResult> => {
    unlockMark('pin-check-start');
    const r = await wallet.unlockWithPin(pin, since);
    unlockMark(r.ok ? 'pin-checked' : 'pin-refused');
    if (r.ok) {
      // Opened as soon as the vault has accepted the PIN (audit A2-L36's first fix), not after the done ring: the
      // ring plays on the cover while the home screen is drawn under it (2026-12-18). The app leaving in the ring
      // finds the wallet open, as on any screen of it, and locks it as it always does.
      if (open(r.commit, true)) {
        // A PIN chosen before easy ones were refused: the home screen asks once whether to change it (D54).
        if (pinWeakness(pin)) weakPinNotice.raise();
        return { kind: 'opened' };
      }
      // The wallet locked while the PIN was checked (the app left; audit A2-L36): it stays locked, and the pad starts
      // over. The right PIN cleared the wrong-PIN count, so there is no wait.
      unlockTimingEnd('locked-meanwhile');
      setInitialWait(0);
      setPadKey((k) => k + 1);
      return { kind: 'clear' };
    }
    return r.reason === 'wait' ? { kind: 'wait', ms: r.waitMs } : r.waitMs > 0 ? { kind: 'wait', ms: r.waitMs } : { kind: 'wrong' };
  };

  if (initialWait === null) return <View style={{ flex: 1, backgroundColor: t.colors.bg }} />;

  // While a service the app does not know is on (audit R2-M4: it could read the PIN typed here).
  const band = (
    <View style={{ position: 'absolute', left: 16, right: 16, top: insets.top + 8 }} pointerEvents="box-none">
      <A11yBand />
    </View>
  );

  if (choosing) {
    return (
      <View style={{ flex: 1 }}>
        <NewPasscode
          detail={
            choosing === 'nolock'
              ? tl('スマホの画面ロックがなくなったので、EthPay だけのパスコードで守ります。')
              : choosing === 'stuck'
                ? tl('このスマホでは、いつもの鍵が開きませんでした。EthPay だけのパスコードで守ります。')
                : undefined
          }
          onStart={() => wallet.lockCount()}
          onSet={onPasscode}
          dropOnLeave
        />
        {band}
      </View>
    );
  }

  return (
    <View style={{ flex: 1, backgroundColor: t.colors.bg, backgroundImage: t.gradients.screen }}>
      {device ? (
        <DeviceLock
          note={wallet.lockReason === 'clock' ? tl(CLOCK_LOCK_NOTE) : undefined}
          trouble={trouble}
          onUnlock={tryDevice}
          onStuck={() => choose('stuck', wallet.openStuck())}
        />
      ) : (
        <PinPad
          key={padKey}
          title={tl('EthPay のパスコード')}
          detail={wallet.lockReason === 'clock' ? tl(CLOCK_LOCK_NOTE) : undefined}
          initialWaitMs={initialWait}
          onStart={() => {
            unlockTimingStart('pin-typed');
            return wallet.lockCount();
          }}
          onSubmit={onSubmit}
          biometric={bio ? { label: tl('顔認証・指紋認証で解除'), onPress: () => void tryBiometrics() } : undefined}
          onForgot={bio ? () => void choose('forgotten', wallet.openForgotten()) : undefined}
        />
      )}
      {band}
    </View>
  );
}
