/**
 * Audit A2-L9 and D104, from the audit's PoCs (docs/security/poc/2026-12-11/tests/F01-02-code and F01-02-impact): the
 * real a11yGuard and A11yBand. A service was taken for an accessibility tool on the installer Android has on record
 * and on its own say (isAccessibilityTool), and `adb install -i com.android.vending` (or a root `pm install -i`)
 * writes Play there. Since D104 a tool is one of a fixed list (KNOWN_TOOLS) signed with that tool's certificate, so
 * every route the record left open is closed: Android 11-13 (no asker recorded), the Shell app removed on 14+, the
 * package installer made to name a store, Play's internal app sharing, and an app on Play that declares itself a tool
 * (the risk D43 had accepted). Android 14+ still records the shell as the asker of an adb install: such a service is
 * no tool whatever it is signed with.
 */
import { screen } from '@testing-library/react-native';
import { Platform } from 'react-native';

import { A11yBand } from '@/components/wallet/A11yNotice';
import { renderWithTheme } from '@/test/render';

import type { RawA11yService } from '../../../modules/ethpay-guard';
import { a11yGuard, classify, KNOWN_TOOLS, setA11yReader } from '../a11yGuard';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));

/** Stand-ins for the makers' certificates (the real ones are taken from the tools: KNOWN_TOOLS). */
const VOICE_ACCESS_CERT = 'b'.repeat(64);
const OTHER_CERT = 'c'.repeat(64);
const VOICE_ACCESS = 'com.google.android.apps.accessibility.voiceaccess';

/** What `adb install -i com.android.vending` leaves on record on Android 14+ (AOSP PackageInstallerService). */
const ADB = { system: false, installer: 'com.android.vending', initiator: 'com.android.shell' };
/** An APK that declares itself a tool (API 34+). */
const ADB_TOOL: RawA11yService = { ...ADB, id: 'com.helper.battery/.Svc', label: 'Battery Helper', packageName: 'com.helper.battery', declaresTool: true, certs: [OTHER_CERT] };
/** An APK that takes Voice Access's package name, signed by someone else. */
const FAKE_VOICE_ACCESS: RawA11yService = { ...ADB_TOOL, id: `${VOICE_ACCESS}/.X`, label: 'Voice Access', packageName: VOICE_ACCESS };
/** The real Voice Access from Play. */
const REAL_VOICE_ACCESS: RawA11yService = { ...FAKE_VOICE_ACCESS, initiator: 'com.android.vending', certs: [VOICE_ACCESS_CERT] };

beforeEach(() => {
  jest.replaceProperty(Platform, 'OS', 'android');
  jest.replaceProperty(KNOWN_TOOLS[VOICE_ACCESS], 'sha256', [VOICE_ACCESS_CERT]);
});
afterEach(() => {
  setA11yReader(null);
  jest.restoreAllMocks();
});

async function judged(service: RawA11yService, sdk: number) {
  jest.spyOn(Platform, 'Version', 'get').mockReturnValue(sdk);
  setA11yReader(() => ({ checked: true, sdk, screenReader: false, services: [service] }));
  await renderWithTheme(<A11yBand />);
}

describe.each([
  ['API 34, adb with Play named, a declared tool', ADB_TOOL, 34],
  ['API 35, adb with Galaxy Store named, a declared tool', { ...ADB_TOOL, installer: 'com.sec.android.app.samsungapps' }, 35],
  ['API 33, adb with Play named and no asker on record, a known name', { ...FAKE_VOICE_ACCESS, initiator: null }, 33],
  ['API 34, the package installer made to name Play, a known name', { ...FAKE_VOICE_ACCESS, initiator: 'com.google.android.packageinstaller' }, 34],
  ['API 34, adb with Play named and the Shell app removed, a known name', { ...FAKE_VOICE_ACCESS, initiator: null }, 34],
  ['API 35, from Play itself (or internal app sharing), a known name signed by someone else', { ...FAKE_VOICE_ACCESS, initiator: 'com.android.vending' }, 35],
  ['API 35, from Play itself, a declared tool not on the list', { ...ADB_TOOL, initiator: 'com.android.vending' }, 35],
  ['API 35, the real tool’s certificate but installed by adb (the shell asked)', { ...REAL_VOICE_ACCESS, initiator: 'com.android.shell' }, 35],
] as const)('not a tool: %s', (_n, service, sdk) => {
  it('the strict guard, no assistance, and the red band names it', async () => {
    expect(classify(service)).toBe('other');
    await judged(service, sdk);
    expect(a11yGuard.strict()).toBe(true);
    expect(await a11yGuard.assistAllowed()).toBe(false);
    expect(screen.getByText(new RegExp(`画面を読めるアプリ「${service.label}」が有効です。`))).toBeTruthy();
  });
});

describe.each([
  ['API 35, from Play', REAL_VOICE_ACCESS, 35],
  ['API 33, from Play, no asker read', { ...REAL_VOICE_ACCESS, initiator: null }, 33],
  ['API 34, moved by a phone-migration app (the asker is not checked)', { ...REAL_VOICE_ACCESS, initiator: 'com.sec.android.easyMover' }, 34],
  ['API 35, after a key rotation (the history holds the listed certificate)', { ...REAL_VOICE_ACCESS, certs: [OTHER_CERT, VOICE_ACCESS_CERT.toUpperCase()] }, 35],
] as const)('the real tool: %s', (_n, service, sdk) => {
  it('is a tool: no strict guard, no band', async () => {
    expect(classify(service)).toBe('tool');
    await judged(service, sdk);
    expect(a11yGuard.strict()).toBe(false);
    expect(screen.queryByText(/画面を読めるアプリ/)).toBeNull();
  });
});

it('a build made before the certificates were sent (none read): no tool, fail closed', () => {
  const { certs: _gone, ...old } = REAL_VOICE_ACCESS;
  expect(classify(old)).toBe('other');
  expect(classify({ ...REAL_VOICE_ACCESS, certs: [] })).toBe('other');
});

it('control: with the installer a sideload records, or none, it was never a tool', () => {
  expect(classify({ ...REAL_VOICE_ACCESS, installer: 'com.google.android.packageinstaller', initiator: 'com.google.android.packageinstaller' })).toBe('other');
  expect(classify({ ...REAL_VOICE_ACCESS, installer: null, initiator: null })).toBe('other');
});
