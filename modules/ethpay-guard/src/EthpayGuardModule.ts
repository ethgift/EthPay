import { NativeModule, requireOptionalNativeModule } from 'expo';

import type { EthpayGuardEvents, MonotonicReading, RawA11yState } from './EthpayGuard.types';

/**
 * The app's own native guard (docs/security/fixes, D93): the clock that the PIN wait, the auto-lock and the 24-hour
 * window share, and on Android the accessibility services that are on, the window protection and SensitiveView.
 * Absent (null) in Jest, on the web and in a build made before it was added; the accessibility functions are absent
 * on iOS and in builds made before them. The callers then use a weaker stand-in.
 */
declare class EthpayGuardModule extends NativeModule<EthpayGuardEvents> {
  monotonicNow(): MonotonicReading;
  /**
   * The moment the app last left the screen (onHostPause, on the main thread), numbered from 1 in this run; an empty
   * object before the first. Android, in builds made after 2026-12-12 (audit A2-L58).
   */
  lastLeave?(): { n: number; boot: string; ms: number; wall: number } | Record<string, never>;
  getA11yState?(): RawA11yState;
  openAccessibilitySettings?(): Promise<boolean>;
  /** Whether the phone has a screen lock (docs/DEVICE_LOCK.md 1.4). Builds made after 2026-12-24. */
  getScreenLock?(): 'set' | 'none' | 'unknown';
  /** The phone's own settings for a screen lock. Android, in builds made after 2026-12-24. */
  openScreenLockSettings?(): Promise<boolean>;
  setProtection?(key: string, secure: boolean, overlays: boolean): Promise<void>;
  /** Present when the build sends onObscuredTouch (Android, builds made after 2026-12-11; audit L34). */
  reportsObscuredTouches?(): boolean;
  /** A debuggable native build (Android FLAG_DEBUGGABLE, iOS DEBUG): a development client (audit A2-L70). Builds made after 2026-12-12. */
  isDebuggableBuild?(): boolean;
  /**
   * One picture over https, nothing inflated, no redirect followed, no cookie, reading stopped past `maxBytes`
   * (audit R2-L6). Null when there is nothing to keep. Android, in builds made after 2026-12-11. Builds made after
   * 2026-12-17 reject with code `ERR_UNREACHABLE` when no answer came from the site at all (offline, no such name,
   * no answer in time); earlier ones give null for that too.
   */
  downloadImage?(url: string, maxBytes: number, timeoutMs: number): Promise<Uint8Array | null>;
  /**
   * The WebView the browser's pages are drawn with: its provider's package and version name, and the user agent it
   * sends by default. Each '' when it cannot be read. Android, in builds made after 2026-12-17 (the notice that the
   * WebView is too old, src/core/browser/webViewAge.ts).
   */
  webViewInfo?(): Promise<{ packageName: string; versionName: string; userAgent: string }>;
}

export default requireOptionalNativeModule<EthpayGuardModule>('EthpayGuard');
