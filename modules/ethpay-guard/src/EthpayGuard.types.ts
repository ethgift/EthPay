/** A reading of the clock nobody can set: milliseconds since the phone started (sleep included), and which start. */
export type MonotonicReading = {
  /** Names the phone's start (Android: its boot count; iOS: the boot session). '' when it could not be read. */
  boot: string;
  ms: number;
};

/** An accessibility service that is on (Android), as the phone describes it. Sorted out in src/wallet/a11yGuard.ts. */
export type RawA11yService = {
  /** Its component, "package/class". */
  id: string;
  /** The name it shows (its own choice: never trusted, only shown). */
  label: string;
  packageName: string;
  /** Part of the phone's system image (or an update of one). */
  system: boolean;
  /** The store or app that installed it; null when it cannot be read. */
  installer: string | null;
  /**
   * The app that asked for the install (read on API 30+; audit A2-L9). Android 14+ records com.android.shell for an
   * adb or root install, even one that names a store as the installer; Android 11-13 record none for it (null). Null
   * when it cannot be read; missing in builds made before it was sent.
   */
  initiator?: string | null;
  /** It declares itself an accessibility tool (API 34+; self-declared, so not what decides: D104). */
  declaresTool: boolean;
  /**
   * The SHA-256 of each certificate the app is signed with, lowercase hex: with a rotated key, the past ones too
   * (signingCertificateHistory); with several signers, each of them. Empty when it cannot be read; missing in builds
   * made before it was sent (D104, audit A2-L9). src/wallet/a11yGuard.ts compares them with KNOWN_TOOLS.
   */
  certs?: readonly string[];
};

/** What `getA11yState` reads. `checked: false` when it could not be read. */
export type RawA11yState = {
  checked: boolean;
  sdk?: number;
  /** Touch exploration (TalkBack and the like) is on. */
  screenReader?: boolean;
  services?: RawA11yService[];
};

export type EthpayGuardEvents = {
  /** The phone's date or time was set (by the owner, or by the network's time). */
  onClockSet: () => void;
  /** An accessibility service, or touch exploration, was turned on or off (or the app came back to the front). */
  onA11yChange: (state: RawA11yState) => void;
  /** A touch was thrown away: another app's window lay over the app's while overlays were kept off (audit L34). */
  onObscuredTouch: () => void;
};
