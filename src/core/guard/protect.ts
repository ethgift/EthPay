import {
  allowScreenCaptureAsync,
  disableAppSwitcherProtectionAsync,
  enableAppSwitcherProtectionAsync,
  preventScreenCaptureAsync,
} from 'expo-screen-capture';
import { useEffect, useId } from 'react';
import { Platform } from 'react-native';

import EthpayGuard from '../../../modules/ethpay-guard';

/**
 * Screens that show or take a secret (the PIN, the secret words, a private key) keep it out of screenshots,
 * screen recording and the app switcher's picture, for as long as one of them is open (audit R2-M4, L4,
 * docs/security/fixes/accessibility-secrets.md §6 and §7).
 *
 * Android: FLAG_SECURE on the app's window (black in recordings and in 最近使ったアプリ). A sheet (an RN
 * Modal is a window of its own) copies the flag only when it is made, so `protect` is awaited before a
 * sheet that takes a PIN is opened. iOS: screenshots and recordings are blanked, and the app switcher's
 * picture is blurred.
 *
 * Below Android 13 the flag does not reliably keep the phone's keyboard out of captures: it is a window of the
 * keyboard app, so keys typed on it can show in a recording, a shared screen or a cast. 7 to 11 never hide it; 12 and
 * 12L hide it only when typing moves into a window that already has the flag, not when the flag comes on where typing
 * already is; 13 and later hide it in both cases (audit A2-L49). On iOS, expo-screen-capture blanks only the app's key
 * window, and the keyboard is a window of its own: whether the keys typed show in a recording, a shared screen or a
 * mirrored one (AirPlay) has not been checked. The secret words and a private key are not typed on it on any phone, but
 * on EthPay's own keys (the owner's decision D9 of 2026-12-24, audit A4-L35), so this leaves the password of a cloud
 * backup: below Android 13 its field says not to type it while the screen is shared (audit A4-L26).
 *
 * Where the owner decides (a site's request, the PIN sheet, the secret words, the send confirmation), other
 * apps' windows drawn over this one are kept off too (audit L34, §10; Android only, with modules/ethpay-guard):
 * from Android 12 they are hidden (not other apps' picture-in-picture windows or makers' floating windows, and a
 * touch beside one goes through: audit A2-L59; from Android 13 the key rows ask those to keep clear, D142,
 * components/ui/Sensitive's keepClear), and on any version a touch that went through one is thrown away.
 * Below Android 12 nothing hides them, so touches are thrown away and the owner is told why (ObscuredTouchNotice);
 * a build too old to tell gets this only from Android 12, where nothing has to be thrown away.
 *
 * Every place that turns this on goes through here, so that one place turning it off cannot undo another's
 * (each holds its own key). On Android with modules/ethpay-guard (§1, §7) the flags are put on every window the
 * app has, a sheet's too, including one made before; without it (a build made before), expo-screen-capture.
 */
const switcher = new Set<string>();
/** Keys that went to expo-screen-capture (no native guard): only those are let go there. */
const fallback = new Set<string>();

/** modules/ethpay-guard's window protection, on Android with a build that has it. */
const nativeSet = () =>
  Platform.OS === 'android' && typeof EthpayGuard?.setProtection === 'function' ? EthpayGuard.setProtection.bind(EthpayGuard) : null;

/**
 * Whether other apps' windows can be kept off without leaving the owner pressing a screen that does nothing: from
 * Android 12 they are hidden; below, only a build that says when it threw a touch away (ObscuredTouchNotice).
 */
const overlaysUsable = () => Number(Platform.Version) >= 31 || typeof EthpayGuard?.reportsObscuredTouches === 'function';

export type Protection = { secure?: boolean; overlays?: boolean };

/** Turns on what `key` asks for: out of captures (`secure`, the default) and other apps' windows kept off (`overlays`). */
export async function protect(key: string, p: Protection = {}): Promise<void> {
  if (Platform.OS === 'web') return;
  const secure = p.secure ?? true;
  const set = nativeSet();
  if (set) {
    const overlays = !!p.overlays && overlaysUsable();
    if (secure || overlays) await set(key, secure, overlays).catch(() => {});
    return;
  }
  if (!secure) return;
  fallback.add(key);
  await preventScreenCaptureAsync(key).catch(() => {});
  if (Platform.OS === 'ios') await coverSwitcher(key);
}

/** iOS: the app switcher's picture blurred while any key holds it. */
async function coverSwitcher(key: string): Promise<void> {
  const first = switcher.size === 0;
  switcher.add(key);
  if (first) await enableAppSwitcherProtectionAsync(0.9).catch(() => {});
}

async function uncoverSwitcher(key: string): Promise<void> {
  if (switcher.delete(key) && switcher.size === 0) await disableAppSwitcherProtectionAsync().catch(() => {});
}

export async function release(key: string): Promise<void> {
  if (Platform.OS === 'web') return;
  const set = nativeSet();
  if (set) {
    await set(key, false, false).catch(() => {});
    return;
  }
  if (!fallback.delete(key)) return;
  await allowScreenCaptureAsync(key).catch(() => {});
  if (Platform.OS === 'ios') await uncoverSwitcher(key);
}

const UNLOCKED = 'unlocked';

/**
 * The app switcher's picture while the wallet is unlocked (D139, audit A2-L46): it would show the last screen (the
 * balance, the receive QR, the site open) to anyone who can open the phone, without EthPay's PIN. iOS: blurred
 * (expo-screen-capture) for as long as the wallet is unlocked; screenshots and recordings still work (D56). Android
 * 13 and later: modules/ethpay-guard tells the system never to take the picture (setRecentsScreenshotEnabled), at all
 * times, so nothing is asked here. Android 12 and below keep the last screen: hiding it there would stop screenshots
 * too (SECURITY.md).
 */
export function useAppSwitcherCover(unlocked: boolean): void {
  useEffect(() => {
    if (Platform.OS !== 'ios' || !unlocked) return;
    void coverSwitcher(UNLOCKED);
    return () => void uncoverSwitcher(UNLOCKED);
  }, [unlocked]);
}

/** What each kind of screen asks for. */
const SURFACES = {
  /**
   * The lock screen, setting and changing the PIN: out of captures, other apps' windows kept off (L34; the lock
   * screen too, the owner's decision of 2026-12-11).
   */
  pin: { secure: true, overlays: true },
  /** The secret words shown, and checked: out of captures, other apps' windows kept off (L34). */
  words: { secure: true, overlays: true },
  /** Secret words or a private key put in. */
  import: { secure: true, overlays: true },
  /** A site's request sheet: other apps' windows kept off; a screenshot of it may be shown to someone (§10). */
  request: { secure: false, overlays: true },
  /** The send confirmation, with its swipe. */
  confirm: { secure: false, overlays: true },
} as const satisfies Record<string, Protection>;

/** Protects the screen while the calling component is mounted (and `active`). `name` says which kind of screen. */
export function useProtectedSurface(name: keyof typeof SURFACES, active = true): void {
  const key = `${name}:${useId()}`;
  useEffect(() => {
    if (!active) return;
    void protect(key, SURFACES[name]);
    return () => void release(key);
  }, [key, name, active]);
}
