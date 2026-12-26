import { usePreventRemove, useRouter } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { useToast } from '@/components/motion/Toast';
import { PinPad, type PinResult } from '@/components/wallet/PinPad';
import { useProtectedSurface } from '@/core/guard/protect';
import { NOT_CHECKED_TEXT } from '@/core/vault/keyTrouble';
import { pinWeakness, WEAK_PIN_TEXT } from '@/core/vault/pinRules';
import { isStorageFull, STORAGE_FULL_SAVE_TEXT } from '@/core/vault/storageFull';
import { t as tl } from '@/i18n';
import { useTheme } from '@/theme';
import { a11yGuard, isStrict } from '@/wallet/a11yGuard';
import { askedIfNeeded, grant, inPasscodeVisit } from '@/wallet/authGate';
import { authPrompts } from '@/wallet/authPrompts';
import { useOptionalAuthorize } from '@/wallet/authorizeContext';
import { useHoldSiteNotices } from '@/wallet/siteNotice';
import { useWallet } from '@/wallet/WalletProvider';

type Step = 'new' | 'again' | 'current';

/**
 * パスコードの変更. Two ways in (the owner, 2026-12-26):
 *
 * From パスコードを変える (settings/passcode-way), whose confirmation counts here for a minute: the new PIN twice, and it is
 * changed. The current one is not asked for, so an owner who has forgotten it and came in with Face ID / the fingerprint
 * sets a new one. After the minute, or when the red band was up at any moment, it is asked once more right before the
 * change, in a sheet that says what it does first (audit A4-M7), and the new PIN is kept meanwhile. What this gave up of
 * D106 and what limits it: authGate's beginPasscodeVisit. Once the app is left, the screen goes on in the other way.
 *
 * From the weak-PIN sheet's 「変える」, or any other way, with nothing confirmed before: all that follows.
 *
 * The new PIN twice, then the current one, checked at the moment of the change (D106, audit A2-L12).
 * A phone left on this screen at any step changes nothing for whoever picks it up without the current PIN. A wrong
 * current PIN counts as on the lock screen (D53). The same screen opens from the weak-PIN sheet's 「変える」 (D54).
 *
 * Someone else could also put in a PIN of their own and hand the phone back at the last step, for the owner to type the
 * current one into (audit A4-M7). So the last step says that the PIN is changed with it, and the new PIN is let go, back
 * to the first step, when the app is left. No clock: D106 took the time limit away.
 *
 * While the red band is up (the strict guard: an accessibility service the app does not know is on, Android), such a
 * service may have read the PIN and could press a new one in itself. So then the current PIN is not enough: Face ID /
 * the fingerprint is asked after it, as for D94's big confirmation, and without one it cannot be done (「いまはできません」)
 * (D163, audit A3-L5).
 *
 * The red band is kept for the whole time the screen is open: seen at the opening, at any step, on any change of the
 * services while it is open, or before or after the current PIN is checked. A service that typed the PINs could
 * otherwise turn itself off (disableSelf) while the current PIN is checked, and the change would pass on the PIN alone.
 * When Face ID / the fingerprint is not given, the new PIN held for the change is dropped and the screen starts again
 * from 「新しいパスコード」, so a PIN the service chose is not kept for another try.
 *
 * 「やめる」 or Back while the current PIN is checked: nothing is changed. Once the change itself has begun (short), they do
 * nothing: it cannot be stopped half way, and the screen says how it went (audit A4 C263).
 */
export default function ChangePinScreen() {
  // The PIN is kept out of screenshots, recordings and the app switcher (audit R2-M4).
  useProtectedSurface('pin');
  // No site's notice over a PIN screen, as over the PIN sheet (audit L27, A2-L29): they wait until it has gone.
  useHoldSiteNotices(true);
  const t = useTheme();
  const insets = useSafeAreaInsets();
  const router = useRouter();
  const toast = useToast();
  const wallet = useWallet();
  // Always there in the app (the root layout's AuthProvider); without it the red band's change is refused (D163).
  const authorize = useOptionalAuthorize();
  const [step, setStep] = useState<Step>('new');
  const [visited, setVisited] = useState(inPasscodeVisit);
  const first = useRef<string | null>(null);
  // The pad starts empty again with each round. `working`: a PIN is being checked, or the change was made; what asks
  // for the new PIN to be let go meanwhile is heard after it (`dropLater`).
  const [round, setRound] = useState(0);
  const working = useRef(false);
  const dropLater = useRef(false);
  /** The screen was left (C263). */
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => void (gone.current = true);
  }, []);
  const [changing, setChanging] = useState(false);
  usePreventRemove(changing, () => {});
  const drop = () => {
    if (working.current) {
      dropLater.current = true;
      return;
    }
    dropLater.current = false;
    if (first.current === null) return;
    first.current = null;
    setStep('new');
    setRound((n) => n + 1);
  };
  const dropRef = useRef(drop);
  useEffect(() => {
    dropRef.current = drop;
  });
  useEffect(() => {
    // 'background' only: 'inactive' is also a Face ID prompt or the notification shade (iOS).
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'background') return;
      setVisited(false);
      dropRef.current();
    });
    return () => sub.remove();
  }, []);
  // Whether the strict guard was on at any moment while this screen was open (D163): once seen, it stays.
  const strictSeen = useRef(false);
  const strictNow = (): boolean => {
    if (a11yGuard.strict()) strictSeen.current = true;
    return strictSeen.current;
  };
  useEffect(() => {
    // Every change of the services is heard here, not only the one the screen is drawn again with.
    const off = a11yGuard.subscribe(() => {
      if (isStrict(a11yGuard.get())) strictSeen.current = true;
    });
    strictNow();
    return off;
  }, []);

  const onSubmit = async (pin: string): Promise<PinResult> => {
    working.current = true;
    dropLater.current = false;
    let done = false;
    try {
      const r = await submit(pin);
      done = r.kind === 'ok';
      return r;
    } finally {
      // Changed: the pad plays its ring, and the screen closes.
      if (!done) {
        working.current = false;
        if (dropLater.current) drop();
      }
    }
  };

  /**
   * The passcode forgotten (docs/DEVICE_LOCK.md 3.4): Face ID / the fingerprint in place of the current one. Only those
   * enrolled when it was turned on open EthPay's key, so the strict guard's question (D163) is answered with it, too.
   */
  const forgot = async () => {
    const next = first.current;
    if (!next || working.current) return;
    working.current = true;
    dropLater.current = false;
    let done = false;
    try {
      if (!(await wallet.confirmWithBiometrics(authPrompts.pinChange)) || gone.current) return;
      setChanging(true);
      grant('passcode.change');
      await wallet.changePin(next);
      done = true;
      toast.show(tl('パスコードを変えました'));
    } catch (e) {
      toast.show(isStorageFull(e) ? tl(STORAGE_FULL_SAVE_TEXT) : tl(NOT_CHECKED_TEXT));
    } finally {
      working.current = false;
      setChanging(false);
      if (done || dropLater.current) drop();
    }
    if (done && !gone.current) setLeaving(true);
  };
  // After the change has let the screen go again (usePreventRemove).
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (leaving && !changing) router.back();
  }, [leaving, changing, router]);

  const submit = async (pin: string): Promise<PinResult> => {
    strictNow();
    if (step === 'new') {
      // An easy one is refused at once, before it is asked for again (audit L1).
      if (pinWeakness(pin)) return { kind: 'wrong', message: tl(WEAK_PIN_TEXT) };
      first.current = pin;
      setStep('again');
      return { kind: 'clear' };
    }
    if (step === 'again') {
      if (pin !== first.current) {
        first.current = null;
        setStep('new');
        return { kind: 'wrong', message: tl('ちがう番号でした。もう一度決めてください') };
      }
      if (visited) return change(pin);
      setStep('current');
      return { kind: 'clear' };
    }
    // The current PIN last, and the change made as soon as it is right (D106).
    const next = first.current;
    if (!next) {
      setStep('new');
      return { kind: 'clear' };
    }
    const strictBefore = strictNow();
    const r = await wallet.checkPin(pin);
    if (!r.ok) return r.waitMs > 0 ? { kind: 'wait', ms: r.waitMs } : { kind: 'wrong' };
    // Read again at the moment of the change, and kept from before (D163): a high confirmation, which the strict guard
    // never lets down to the PIN. Not given: nothing is changed, the new PIN is dropped, and the screen starts again.
    const strict = strictNow() || strictBefore;
    if (strict && !(authorize && (await authorize(authPrompts.pinChange, undefined, { high: true })))) {
      first.current = null;
      setStep('new');
      return { kind: 'clear' };
    }
    // Left meanwhile: the answer was no (C263).
    if (gone.current) return { kind: 'clear' };
    grant('passcode.change');
    return change(next);
  };

  /** Not given when it asks: nothing is changed, the new PIN is dropped, and the screen starts again (D163). */
  const change = async (next: string): Promise<PinResult> => {
    const save = async () => {
      setChanging(true);
      try {
        await wallet.changePin(next);
      } finally {
        setChanging(false);
      }
    };
    const ask = async () => !!authorize && (await authorize(authPrompts.pinChange, 'passcode.change', { sheetFirst: true })) && !gone.current;
    try {
      if ((await askedIfNeeded('passcode.change', save, ask)) === 'no') {
        first.current = null;
        setStep('new');
        return { kind: 'clear' };
      }
    } catch (e) {
      // No free space: the new PIN was not kept (the vault puts the current one back, in memory too), and the current
      // one still opens the wallet, in this run and after a restart (D110, audit A2-L37).
      if (isStorageFull(e)) return { kind: 'wrong', message: tl(STORAGE_FULL_SAVE_TEXT) };
      throw e;
    }
    first.current = null;
    return { kind: 'ok' };
  };

  return (
    <View style={{ flex: 1, backgroundColor: t.colors.bg }}>
      <PinPad
        key={round}
        title={step === 'new' ? tl('新しいパスコード') : step === 'again' ? tl('もう一度入れてください') : tl('いまのパスコード')}
        detail={step === 'new' ? tl('スマホのロックとは別の番号にしてください') : undefined}
        warning={step === 'current' ? authPrompts.pinChange : undefined}
        step={[step === 'new' ? 1 : step === 'again' ? 2 : 3, visited ? 2 : 3]}
        onSubmit={onSubmit}
        onForgot={step === 'current' && wallet.biometricsOn?.() ? () => void forgot() : undefined}
        onDone={() => {
          toast.show(tl('パスコードを変えました'));
          // Left while the ring was up: what is open now is another screen (C263).
          if (!gone.current) router.back();
        }}
      />
      <Pressable
        accessibilityRole="button"
        disabled={changing}
        onPress={() => router.back()}
        style={{ position: 'absolute', right: 16, top: insets.top + 12, height: 44, paddingHorizontal: 12, justifyContent: 'center' }}
      >
        <Text style={{ color: t.colors.accent, fontSize: 17, fontWeight: '800' }}>{tl('やめる')}</Text>
      </Pressable>
    </View>
  );
}
