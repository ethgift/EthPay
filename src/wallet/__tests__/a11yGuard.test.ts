import { Platform } from 'react-native';

import type { RawA11yService, RawA11yState } from '../../../modules/ethpay-guard';
import { a11yGuard, classify, fromRaw, KNOWN_TOOLS, serviceNames, setA11yReader } from '../a11yGuard';
import { mustAuthorize } from '../humanCheck';

// The audit's R2-H1 / R2-M1 / R2-M4: an accessibility service the app does not know is on. The swipe alone was
// enough for a red request and the words could be read; now the app takes the strict guard.

const service = (over: Partial<RawA11yService>): RawA11yService => ({
  id: 'com.example.auto/.Service',
  label: 'Auto Tap',
  packageName: 'com.example.auto',
  system: false,
  installer: 'com.android.vending',
  declaresTool: false,
  ...over,
});

const state = (services: RawA11yService[], sdk = 35): RawA11yState => ({ checked: true, sdk, screenReader: false, services });

const TALKBACK_CERT = 'a'.repeat(64);
const TALKBACK = service({
  id: 'com.google.android.marvin.talkback/.TalkBackService',
  label: 'TalkBack',
  packageName: 'com.google.android.marvin.talkback',
  certs: [TALKBACK_CERT],
});
/** The list with stand-ins for the makers' certificates (the real ones are taken from the tools). */
const TOOLS = { 'com.google.android.marvin.talkback': { name: 'Android Accessibility Suite', sha256: [TALKBACK_CERT] } };

beforeEach(() => {
  jest.replaceProperty(KNOWN_TOOLS['com.google.android.marvin.talkback'], 'sha256', [TALKBACK_CERT]);
});

describe('classify (D104: a fixed list and the makers\' certificates)', () => {
  it('trusts the system image', () => {
    expect(classify(service({ system: true, installer: null }), TOOLS)).toBe('system');
  });

  it('takes a listed tool signed with its maker\'s certificate, from a store, for a tool', () => {
    expect(classify(TALKBACK, TOOLS)).toBe('tool');
    expect(classify({ ...TALKBACK, installer: 'com.sec.android.app.samsungapps' }, TOOLS)).toBe('tool');
  });

  it('does not take a listed name signed by anyone else, nor one with no certificate read', () => {
    expect(classify({ ...TALKBACK, certs: ['b'.repeat(64)] }, TOOLS)).toBe('other');
    expect(classify({ ...TALKBACK, certs: [] }, TOOLS)).toBe('other');
    expect(classify({ ...TALKBACK, certs: undefined }, TOOLS)).toBe('other');
    // A tool on the list whose certificate is not filled in yet: fail closed.
    expect(classify(TALKBACK, { 'com.google.android.marvin.talkback': { name: 'x', sha256: [] } })).toBe('other');
  });

  it('does not believe an app that declares itself a tool, from a store too (the risk D43 had accepted)', () => {
    expect(classify(service({ declaresTool: true }), TOOLS)).toBe('other');
    expect(classify(service({ declaresTool: true, certs: [TALKBACK_CERT] }), TOOLS)).toBe('other');
  });

  it('keeps the store rule (D43): the real tool from elsewhere is not taken', () => {
    expect(classify({ ...TALKBACK, installer: null }, TOOLS)).toBe('other');
    expect(classify({ ...TALKBACK, installer: 'com.android.shell' }, TOOLS)).toBe('other');
    expect(classify({ ...TALKBACK, installer: 'com.example.store' }, TOOLS)).toBe('other');
  });

  it('takes an ordinary store app (automation, launcher, cleaner) for unknown', () => {
    expect(classify(service({}), TOOLS)).toBe('other');
  });

  it('the shipped list: wide, by package, hex certificates only', () => {
    for (const pkg of ['com.google.android.marvin.talkback', 'com.google.android.apps.accessibility.voiceaccess', 'com.google.android.apps.accessibility.reveal']) {
      expect(KNOWN_TOOLS).toHaveProperty([pkg]);
    }
    const all = Object.values(KNOWN_TOOLS).flatMap((tool) => tool.sha256);
    for (const c of all) expect(c).toMatch(/^[0-9a-f]{64}$/);
    // One maker's key never stands for two tools: a digest pasted into the wrong entry would.
    expect(new Set(all).size).toBe(all.length);
  });
});

describe('fromRaw', () => {
  it('fails closed on what could not be read', () => {
    expect(fromRaw({ checked: false }).checked).toBe(false);
    expect(fromRaw(null).checked).toBe(false);
    expect(fromRaw({ checked: true }).checked).toBe(false);
    expect(fromRaw({ checked: true, services: [{ id: 3 } as unknown as RawA11yService] }).checked).toBe(false);
  });

  it('cleans the name a service gives itself', () => {
    const s = fromRaw(state([service({ label: 'Safe‮​Tool\nnow' + 'x'.repeat(60) })]));
    expect(s.untrusted[0].label).not.toMatch(/[‮​\n]/);
    expect(Array.from(s.untrusted[0].label).length).toBeLessThanOrEqual(30);
    expect(serviceNames(s.untrusted)).toMatch(/^「Safe/);
  });

  it('counts a tool or a screen reader as assistance, an unknown service not', () => {
    expect(fromRaw(state([TALKBACK], 33)).assistOn).toBe(true);
    expect(fromRaw(state([service({})])).assistOn).toBe(false);
    expect(fromRaw({ ...state([]), screenReader: true }).assistOn).toBe(true);
  });
});

describe('strict guard', () => {
  afterEach(() => setA11yReader(null));

  it('Android: on while a service the app does not know is on, off for tools only', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    let now = state([TALKBACK], 33);
    setA11yReader(() => now);
    expect(a11yGuard.strict()).toBe(false);
    now = state([TALKBACK, service({})], 33);
    // Read again at the decision: a service turned on a moment ago counts.
    expect(a11yGuard.strict()).toBe(true);
    expect(a11yGuard.get().untrusted.map((s) => s.label)).toEqual(['Auto Tap']);
  });

  it('Android: fails closed when the native read throws', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    setA11yReader(() => {
      throw new Error('no');
    });
    expect(a11yGuard.strict()).toBe(true);
  });

  it('iOS: never', () => {
    jest.replaceProperty(Platform, 'OS', 'ios');
    setA11yReader(() => state([service({})]));
    expect(a11yGuard.strict()).toBe(false);
  });

  it('every swipe asks while it is on; a confirmation inside the swipe is not asked twice', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    setA11yReader(() => state([service({})]));
    expect(mustAuthorize(false, { via: 'swipe' })).toBe(true);
    expect(mustAuthorize(false, undefined)).toBe(true);
    expect(mustAuthorize(false, { via: 'assist', authed: true })).toBe(false);
    setA11yReader(() => state([]));
    expect(mustAuthorize(false, { via: 'swipe' })).toBe(false);
    expect(mustAuthorize(true, { via: 'swipe' })).toBe(true);
  });
});

// Audit A2-L9: `adb install -i com.android.vending` (or a root `pm install -i`) writes a store as the installer on
// record. Android 14+ (API 34+) records the shell as the app that asked for such an install. Since D104 the routes this
// left open give no maker's certificate, so they are closed too (installerOfRecordA2L9.test.tsx goes through them).
describe('A2-L9: a store named as the installer by adb or root', () => {
  afterEach(() => setA11yReader(null));
  const ADB = { installer: 'com.android.vending', initiator: 'com.android.shell' };

  it('is not taken for a tool, even with the tool\'s certificate', () => {
    expect(classify({ ...TALKBACK, ...ADB }, TOOLS)).toBe('other');
    expect(classify({ ...TALKBACK, installer: 'com.sec.android.app.samsungapps', initiator: 'com.android.shell' }, TOOLS)).toBe('other');
  });

  it('takes the strict guard, and the service is named', () => {
    jest.replaceProperty(Platform, 'OS', 'android');
    setA11yReader(() => state([service({ declaresTool: true, label: 'Battery Helper', ...ADB })], 34));
    expect(a11yGuard.strict()).toBe(true);
    expect(a11yGuard.get().untrusted.map((s) => s.label)).toEqual(['Battery Helper']);
    expect(a11yGuard.get().assistOn).toBe(false);
  });

  it('a store\u2019s own install, or one whose asker is another app or not known, is judged by the certificate', () => {
    expect(classify({ ...TALKBACK, initiator: 'com.android.vending' }, TOOLS)).toBe('tool');
    expect(classify({ ...TALKBACK, initiator: null }, TOOLS)).toBe('tool');
    expect(classify({ ...TALKBACK, initiator: 'com.sec.android.easyMover' }, TOOLS)).toBe('tool');
    expect(classify({ ...TALKBACK, initiator: 'com.google.android.packageinstaller' }, TOOLS)).toBe('tool');
    expect(classify(service({ declaresTool: true, initiator: null }), TOOLS)).toBe('other');
  });

  it('changes nothing for the system image', () => {
    expect(classify(service({ system: true, ...ADB }), TOOLS)).toBe('system');
  });
});
