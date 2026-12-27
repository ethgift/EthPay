import { useSyncExternalStore } from 'react';
import { AccessibilityInfo, Linking, Platform } from 'react-native';

import EthpayGuard, { type RawA11yService, type RawA11yState } from '../../modules/ethpay-guard';
import { cleanText } from '@/core/provider/siteNotify';
import { t } from '@/i18n';

/**
 * Which accessibility services are on, and whether the app must take the strict guard (audit R2-H1, R2-M1, R2-M4;
 * docs/security/fixes/accessibility-secrets.md §1 and §2).
 *
 * An accessibility service can read the screen, press buttons and send swipes. A real assistive tool (TalkBack,
 * Switch Access, Voice Access, a reader the phone came with) is trusted; any other service that is on (an
 * automation app, a launcher, a "cleaner", a monitoring app, a password manager's accessibility fill) is not
 * known, and while one is on the app takes the strict guard: every send and signing asks for Face ID / the PIN,
 * the secret words are neither shown nor taken, and the owner is told the service's name.
 *
 * Android, from modules/ethpay-guard, read again right before every decision (`strict()`): a service is
 * - 'system': part of the phone's system image;
 * - 'tool': one of the known assistive tools (KNOWN_TOOLS), signed with that tool's own certificate, and from a store
 *   the app trusts (Play, Galaxy Store; D43); on Android 14+ not one that adb or root installed with `install -i`
 *   naming such a store, which Android records as asked for by the shell (audit A2-L9). The certificate is what
 *   tells the real tool from an app that takes its name, whoever installed it and on every Android version (D104);
 *   what an app declares about itself (isAccessibilityTool) is not asked;
 * - 'other': anything else, including an app that declares itself a tool but is not on the list (from Play too).
 * When the services cannot be read (an error, or a build without the module while a service is on), the app
 * takes the strict guard (fail closed).
 *
 * iOS has no accessibility services from other apps: never strict; VoiceOver is the screen reader.
 */
export type ServiceKind = 'system' | 'tool' | 'other';

export type A11yService = {
  id: string;
  /** The name to show the owner (cleaned: one line, no unseen characters, not too long). */
  label: string;
  packageName: string;
  kind: ServiceKind;
  installer: string | null;
};

export type A11yState = {
  /** false: the services could not be read (the strict guard is taken). */
  checked: boolean;
  services: A11yService[];
  /** The services that are not known ('other'). */
  untrusted: A11yService[];
  /** A screen reader (TalkBack's touch exploration, VoiceOver). */
  screenReader: boolean;
  /** Assistive technology is on (a screen reader, or a trusted service such as Switch Access). */
  assistOn: boolean;
};

/** The stores whose apps may count as tools (D43: Play and Galaxy Store only). */
export const TRUSTED_STORES: readonly string[] = ['com.android.vending', 'com.sec.android.app.samsungapps'];

/** A known assistive tool: its name, and the SHA-256 of the certificates its maker signs it with (lowercase hex). */
export type KnownTool = { name: string; sha256: readonly string[] };

/**
 * The real assistive tools, by package and signing certificate (D104, audit A2-L9). Made wide on purpose: a real tool
 * left out gets the red band and the strict guard for as long as it is on, and the owner cannot mark it trusted
 * (D45). Adding one needs an app update. An app on the phone's system image is 'system' and needs no entry (TalkBack
 * as most phones come with it). A package on the list signed with any other certificate is 'other'.
 *
 * The certificates were read on 2026-12-27 from the tools as Play installed them on a test phone (never made up).
 * Not on the list, because their certificate could not be read from a store's copy: Reading mode
 * (com.google.android.accessibility.reader: Play does not offer it to the test phone; to be read on a newer one),
 * Action Blocks (not found on Play any more) and Samsung's two (not on Play; the copy a Samsung phone came with is
 * 'system').
 * To add a tool:
 *   adb shell cmd package query-services -a android.accessibilityservice.AccessibilityService   (the packages)
 *   adb shell pm path <package>                                                                (its APK files)
 *   adb pull <the base.apk path>
 *   apksigner verify --print-certs base.apk                       (the "certificate SHA-256 digest" line of each signer)
 * Put each digest here in lowercase hex with no colons (64 characters); with a rotated key, each one of its history.
 * The value must be the SHA-256 of the certificate, as modules/ethpay-guard reports it in `certs`.
 * Until a tool has its certificate here, it counts as 'other' when it is not part of the system image (fail closed),
 * and a preview or production EAS build stops (scripts/releaseGate.js).
 */
export const KNOWN_TOOLS: Readonly<Record<string, KnownTool>> = {
  // Android Accessibility Suite: TalkBack, Switch Access, Select to Speak, the accessibility menu.
  'com.google.android.marvin.talkback': {
    name: 'Android Accessibility Suite',
    sha256: ['7b5ad55180a48a1f30f35377c0f9e5f911bf942fb4cf83eba255a0ebf580beef'],
  },
  'com.google.android.apps.accessibility.voiceaccess': {
    name: 'Voice Access',
    sha256: ['7a425040828738d0fc0b93c16f3e4e4ac2aa49026100b2d01aebbc0b557d356e'],
  },
  'com.google.audio.hearing.visualization.accessibility.scribe': {
    name: 'Live Transcribe & Sound Notifications',
    sha256: [
      '7b7b72cf5fa8cc5dbaa23cb4dc5081db44106f70245bbb2b65ce25ac2675f4a8',
      'dfa57c73fa2a6f5906c07c3cf82b14f0f0abe0949dd971df5871dcb58aa032b9',
    ],
  },
  'com.google.android.accessibility.soundamplifier': {
    name: 'Sound Amplifier',
    sha256: [
      '0439c9a2ebf7bb3a3a20ffd844e2cf958bcee612194a4490fc008eec1bf594d9',
      'f5b0b83828ddeb9170512648940ce12fb4a092fa554301ffb5541d95a1375bd6',
    ],
  },
  'com.google.android.apps.accessibility.reveal': {
    name: 'Lookout',
    sha256: ['484215dbfda997aaf9b1e80e788d40896c6d103e9172a80eaac8a2ab7276b3cf'],
  },
};

const MAX_LABEL = 30;

/**
 * The app Android 14+ (API 34+) records as having asked for an adb or root install, whatever installer it names.
 * Android 11-13 (API 30-33) record none for such an install (AOSP PackageInstallerService.createSessionInternal: null
 * in android-11.0.0_r1, android-12.0.0_r1, android-13.0.0_r1 and android13-qpr3-release; the shell from
 * android-14.0.0_r1). Below Android 11 (API 30) there is no such record to read.
 */
const SHELL = 'com.android.shell';

/** Signed with a certificate the list has for this package. */
function signedAsKnown(s: RawA11yService, tools: Readonly<Record<string, KnownTool>>): boolean {
  const known = Object.prototype.hasOwnProperty.call(tools, s.packageName) ? tools[s.packageName] : undefined;
  if (!known || !Array.isArray(s.certs)) return false;
  return s.certs.some((c) => typeof c === 'string' && known.sha256.includes(c.toLowerCase()));
}

export function classify(s: RawA11yService, tools: Readonly<Record<string, KnownTool>> = KNOWN_TOOLS): ServiceKind {
  if (s.system === true) return 'system';
  // `adb install -i com.android.vending` (or root `pm install -i`) can write a store as the installer; on Android 14+
  // the shell then stands as the app that asked, which says it did not come from there (audit A2-L9). Only that name
  // counts. Whatever the installer's record says, the certificate below is what an app cannot copy: the routes the
  // record leaves open (Android 13 and below, the Shell app removed, the package installer made to name a store, Play's
  // internal app sharing) give no tool's certificate (D104). Which app asked for the install is not checked further:
  // it adds nothing to the certificate, and could take a real tool moved by a phone-migration app for unknown.
  const fromStore = typeof s.installer === 'string' && TRUSTED_STORES.includes(s.installer) && s.initiator !== SHELL;
  // Being a tool is the list's say, proven by the maker's certificate: not the app's own (isAccessibilityTool), which
  // any app may declare, from Play too (D104; D43 accepted that risk before).
  return fromStore && signedAsKnown(s, tools) ? 'tool' : 'other';
}

const FAIL_CLOSED: A11yState = { checked: false, services: [], untrusted: [], screenReader: false, assistOn: false };
const NONE: A11yState = { checked: true, services: [], untrusted: [], screenReader: false, assistOn: false };

/** What the native module read, sorted out. Anything malformed is taken as unreadable. */
export function fromRaw(raw: RawA11yState | null | undefined): A11yState {
  if (!raw || raw.checked !== true || !Array.isArray(raw.services)) return FAIL_CLOSED;
  const services: A11yService[] = [];
  for (const s of raw.services) {
    if (!s || typeof s.id !== 'string' || typeof s.packageName !== 'string') return FAIL_CLOSED;
    const label = cleanText(s.label, MAX_LABEL) || cleanText(s.packageName, MAX_LABEL);
    services.push({ id: s.id, label, packageName: s.packageName, kind: classify(s), installer: typeof s.installer === 'string' ? s.installer : null });
  }
  const untrusted = services.filter((s) => s.kind === 'other');
  const screenReader = raw.screenReader === true;
  return { checked: true, services, untrusted, screenReader, assistOn: screenReader || services.some((s) => s.kind !== 'other') };
}

/** Whether a state calls for the strict guard (Android only). */
export function isStrict(s: A11yState): boolean {
  return Platform.OS === 'android' && (!s.checked || s.untrusted.length > 0);
}

/** The names of the services the owner is told of: 「A」、「B」. */
export function serviceNames(list: readonly A11yService[]): string {
  return list.map((s) => t('「{title}」', { title: s.label })).join(t('、'));
}

type Reader = () => RawA11yState;

/** The native reader, on Android with a build that has it. */
function nativeReaderOf(): Reader | null {
  const m = EthpayGuard;
  if (Platform.OS !== 'android' || !m || typeof m.getA11yState !== 'function') return null;
  return () => (m.getA11yState as () => RawA11yState)();
}

const nativeReader = nativeReaderOf();
let reader: Reader | null = nativeReader;
let state: A11yState = Platform.OS === 'android' ? FAIL_CLOSED : NONE;
let started = false;
const listeners = new Set<() => void>();

function same(a: A11yState, b: A11yState): boolean {
  return (
    a.checked === b.checked &&
    a.screenReader === b.screenReader &&
    a.assistOn === b.assistOn &&
    a.services.length === b.services.length &&
    a.services.every((s, i) => s.id === b.services[i].id && s.kind === b.services[i].kind && s.label === b.services[i].label)
  );
}

function set(next: A11yState) {
  if (same(next, state)) return;
  state = next;
  listeners.forEach((l) => l());
}

/** Read now, from the native module (synchronous). Null when there is none to read from. */
function readNative(): A11yState | null {
  if (!reader) return null;
  try {
    return fromRaw(reader());
  } catch {
    return FAIL_CLOSED;
  }
}

/** Without the native module: what React Native can say (a service is on, or not; never which). */
async function readFallback(): Promise<A11yState> {
  const [screenReader, service] = await Promise.all([
    AccessibilityInfo.isScreenReaderEnabled().catch(() => false),
    Platform.OS === 'android' ? AccessibilityInfo.isAccessibilityServiceEnabled().catch(() => true) : Promise.resolve(false),
  ]);
  if (Platform.OS !== 'android') return { ...NONE, screenReader, assistOn: screenReader };
  // A service is on and nothing says which: it cannot be told from a tool, so it is taken as unknown.
  return service ? { ...FAIL_CLOSED, screenReader, assistOn: true } : { ...NONE, screenReader, assistOn: screenReader };
}

async function refresh(): Promise<A11yState> {
  const now = readNative() ?? (await readFallback());
  set(now);
  return state;
}

function start() {
  if (started) return;
  started = true;
  const m = EthpayGuard;
  if (reader && m && reader === nativeReader) {
    m.addListener('onA11yChange', (raw) => set(fromRaw(raw)));
    set(readNative() ?? FAIL_CLOSED);
    return;
  }
  AccessibilityInfo.addEventListener('screenReaderChanged', () => void refresh());
  if (Platform.OS === 'android') AccessibilityInfo.addEventListener('accessibilityServiceChanged', () => void refresh());
  void refresh();
}


export const a11yGuard = {
  get(): A11yState {
    start();
    return state;
  },
  subscribe(l: () => void): () => void {
    start();
    listeners.add(l);
    return () => listeners.delete(l);
  },
  /** Read again from the system right before a decision (the kept state may not have been read yet). */
  async current(): Promise<A11yState> {
    start();
    return refresh();
  },
  /**
   * Must the app take the strict guard now? Android only: a service that is not known is on, or the services
   * could not be read. Read again from the native module when there is one; otherwise what was last read.
   */
  strict(): boolean {
    start();
    const now = readNative();
    if (now) set(now);
    return isStrict(state);
  },
  /** May the swipe take the screen reader's "activate"? Read again from the system. */
  async assistAllowed(): Promise<boolean> {
    return (await a11yGuard.current()).assistOn;
  },
};

export function useA11yGuard(): A11yState {
  return useSyncExternalStore(a11yGuard.subscribe, a11yGuard.get, a11yGuard.get);
}

/** Whether the app runs the strict guard now (re-rendered when a service is turned on or off). */
export function useStrictGuard(): boolean {
  return isStrict(useA11yGuard());
}

/** Opens the phone's accessibility settings (Android), where the owner can turn a service off. */
export async function openAccessibilitySettings(): Promise<void> {
  if (Platform.OS !== 'android') return;
  try {
    if (EthpayGuard?.openAccessibilitySettings && (await EthpayGuard.openAccessibilitySettings())) return;
  } catch {
    // Below.
  }
  await Linking.sendIntent('android.settings.ACCESSIBILITY_SETTINGS').catch(() => Linking.openSettings());
}

/** For tests: another native reader (null: none, as in a build without the module), read at once. */
export function setA11yReader(r: Reader | null): void {
  reader = r;
  state = Platform.OS === 'android' && !r ? FAIL_CLOSED : NONE;
  started = true;
  const now = readNative();
  if (now) state = now;
  listeners.forEach((l) => l());
}
