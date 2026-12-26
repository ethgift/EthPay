/**
 * Audit A4-M9 (Android): one question the Keystore failed to answer was taken for a reinstalled app, and the wallet's
 * key and phrase were erased; the owner then saw 「番号がちがいます」 for the right PIN, or the welcome screen.
 *
 * Real: the provider, the vault, the signed stores, the lock, welcome and start-problem screens. Replaced: the app
 * database (a map that outlives a start), a cheap Argon2, and expo-secure-store by the decisions of its patched Kotlin
 * (the patch itself is read by secureStorePatchA4M9.test.ts) over a Keystore that can fail as Android's does:
 * - `false` once (Android 12+: containsAlias false and getKey throwing, for each try of one question);
 * - Android 11: the system's Keystore service restarts, and every connection from before answers false for good;
 * - the key is really gone;
 * - Android 11: for a while it says there is no such key, and there is (J20);
 * - the file of the secrets could not be read once: Android says it is empty, and writes it anew at the first save (C274).
 */
import type { ReactElement } from 'react';

import type { useWallet as UseWallet } from '../WalletProvider';

const mockRows = new Map<string, string>();
jest.mock('../appDriver', () => ({
  appDriver: () => ({ get: (k: string) => mockRows.get(k) ?? null, set: (k: string, v: string) => void mockRows.set(k, v), delete: (k: string) => void mockRows.delete(k) }),
  driverPersists: () => true,
}));

type Item = { keyId: number; value: string };
/** The phone: what outlives a start of the app. `key`: the id of the Keystore's key, 0 when there is none. */
const mockPhone = {
  prefs: new Map<string, Item>(),
  key: 0,
  made: 0,
  service: 1,
  connected: 1,
  api: 34 as 30 | 34,
  asked: 0,
  failAt: -1,
  /** Android 11: the questions from the first to the second of these are answered with "no such key". */
  missing: [0, -1] as [number, number],
  /** The file could not be read as the app started. */
  blank: false,
  /** Erasing the secrets waits for this. */
  hold: null as Promise<void> | null,
};
jest.mock('expo-secure-store', () => {
  const p = mockPhone;
  const coded = (code: string) => Object.assign(new Error(code), { code });
  /** SecureStoreModule.findKey */
  const findKey = (): boolean => {
    p.asked += 1;
    if (p.asked === p.failAt) throw coded('ERR_SECURESTORE_KEY_UNAVAILABLE');
    if (p.asked >= p.missing[0] && p.asked <= p.missing[1]) return false;
    // load() connects to the service there is now.
    if (p.api === 30 && p.connected !== p.service) p.connected = p.service;
    return p.key !== 0;
  };
  return {
    WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
    async getItemAsync(k: string) {
      const item = p.blank ? undefined : p.prefs.get(k);
      if (!item) return null;
      if (!findKey() || p.key !== item.keyId) throw coded('ERR_SECURESTORE_KEY_MISSING');
      return item.value;
    },
    async setItemAsync(k: string, value: string) {
      if (p.blank) p.prefs.clear();
      p.blank = false;
      if (!findKey()) {
        if (p.prefs.size) throw coded('ERR_SECURESTORE_KEY_MISSING');
        p.key = ++p.made;
      }
      p.prefs.set(k, { keyId: p.key, value });
    },
    async deleteItemAsync(k: string) {
      p.prefs.delete(k);
    },
  };
});
jest.mock('expo', () => ({
  ...jest.requireActual('expo'),
  requireOptionalNativeModule: (name: string) => (name === 'ExpoSecureStore' ? { forgetUnauthenticatedValuesAsync: async () => (await mockPhone.hold, mockPhone.prefs.clear()) } : null),
}));
jest.mock('@/core/crypto/kdf', () => {
  const real = jest.requireActual('@/core/crypto/kdf');
  return { ...real, PIN_KDF: { alg: 'argon2id', m: 64, t: 1, p: 1 } };
});
jest.mock('expo-local-authentication', () => ({
  hasHardwareAsync: async () => false,
  isEnrolledAsync: async () => false,
  getEnrolledLevelAsync: async () => 0,
  supportedAuthenticationTypesAsync: async () => [],
  authenticateAsync: async () => ({ success: false }),
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2, IRIS: 3 },
}));
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
const mockRouter = { push() {}, replace() {}, back() {} };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter }));
jest.spyOn(console, 'warn').mockImplementation(() => {});
jest.setTimeout(60_000);

type Wallet = ReturnType<typeof UseWallet>;
type Rtl = typeof import('@testing-library/react-native/pure');
type App = { wallet: () => Wallet; rtl: Rtl; settle: () => Promise<void>; typePin: () => Promise<void>; shows: (text: string) => boolean; changed: () => boolean; stop: () => Promise<void> };
const cache = globalThis as { __ethpayIntegrityKey?: unknown; __ethpayIntegrityVersions?: unknown };
const PIN = '482913';

/** A start of the app: new modules over the same phone and rows. */
async function start(os?: 'ios' | 'android'): Promise<App> {
  jest.resetModules();
  delete cache.__ethpayIntegrityKey;
  delete cache.__ethpayIntegrityVersions;
  mockPhone.connected = mockPhone.service;
  /* eslint-disable @typescript-eslint/no-require-imports */
  const React = require('react') as typeof import('react');
  if (os) (require('react-native') as typeof import('react-native')).Platform.OS = os;
  const rtl = require('@testing-library/react-native/pure') as Rtl;
  const { GestureHandlerRootView } = require('react-native-gesture-handler') as typeof import('react-native-gesture-handler');
  const { ThemeProvider } = require('@/theme') as typeof import('@/theme');
  const { WalletProvider, useWallet } = require('../WalletProvider') as typeof import('../WalletProvider');
  const stores = require('../protectedStores') as typeof import('../protectedStores');
  (require('@/store/settings') as typeof import('@/store/settings')).getSettingsStore().set('biometrics', false);
  const Lock = (require('@/app/lock') as typeof import('@/app/lock')).default;
  const Welcome = (require('@/app/(onboarding)/welcome') as typeof import('@/app/(onboarding)/welcome')).default;
  const { StartProblemScreen } = require('../screens/StartProblemScreen') as typeof import('../screens/StartProblemScreen');
  /* eslint-enable @typescript-eslint/no-require-imports */
  let current: Wallet | null = null;
  function Screens() {
    const w = useWallet();
    React.useEffect(() => {
      current = w;
    });
    if (w.status === 'unreadable') return React.createElement(StartProblemScreen);
    if (w.status === 'locked') return React.createElement(Lock);
    return w.status === 'new' ? React.createElement(Welcome) : null;
  }
  const ui = (
    <GestureHandlerRootView style={{ flex: 1 }}>
      <ThemeProvider initialPreference="light">
        <WalletProvider>
          <Screens />
        </WalletProvider>
      </ThemeProvider>
    </GestureHandlerRootView>
  ) as ReactElement;
  const r = await rtl.render(ui);
  await rtl.waitFor(() => expect(current && current.status !== 'loading').toBe(true));
  const settle = async () => {
    for (let i = 0; i < 8; i++) await rtl.act(async () => void (await new Promise((done) => setTimeout(done, 5))));
  };
  await settle();
  return {
    wallet: () => current!,
    rtl,
    settle,
    shows: (text) => rtl.screen.queryAllByText(text).length > 0,
    changed: () => stores.getSignedAccountsStore().tampered() || stores.getContactsStore().tampered() || stores.getLimitsStore().tampered() || stores.getLockStore().tampered(),
    async typePin() {
      for (const d of PIN) await rtl.act(async () => void rtl.fireEvent.press(rtl.screen.getByRole('button', { name: d })));
      await rtl.act(async () => void (await new Promise((done) => setTimeout(done, 80))));
      await settle();
    },
    async stop() {
      await stores.flushIntegrityVersions();
      await r.unmount();
    },
  };
}

let saved: { prefs: [string, Item][]; key: number; made: number; rows: [string, string][] } | null = null;
/** A phone with a wallet made earlier, the app closed. */
async function walletOn(api: 30 | 34) {
  const p = mockPhone;
  Object.assign(p, { api, service: 1, connected: 1, asked: 0, failAt: -1, missing: [0, -1], blank: false, hold: null });
  if (!saved) {
    p.prefs.clear();
    mockRows.clear();
    const a = await start();
    expect(a.wallet().status).toBe('new');
    await a.rtl.act(async () => {
      a.wallet().startNewWallet();
      (await a.wallet().finishSetup(PIN)).commit();
    });
    await a.settle();
    expect(a.wallet().status).toBe('unlocked');
    await a.stop();
    saved = { prefs: [...p.prefs], key: p.key, made: p.made, rows: [...mockRows] };
  }
  p.prefs.clear();
  saved.prefs.forEach(([k, v]) => p.prefs.set(k, v));
  mockRows.clear();
  saved.rows.forEach(([k, v]) => mockRows.set(k, v));
  Object.assign(p, { key: saved.key, made: saved.made, asked: 0, failAt: -1 });
}

/** Whether every value of the wallet as it was saved is still there, and still opens with the phone's key. */
function kept(): boolean {
  const names = saved!.prefs.map(([k]) => k);
  expect(names).toEqual(expect.arrayContaining(['vault.meta', 'integrity.v2']));
  expect(names.some((k) => k.startsWith('vault.secret.'))).toBe(true);
  return names.every((k) => mockPhone.prefs.get(k)?.keyId === mockPhone.key);
}

/** Opens the wallet as the owner does and reads its phrase. */
async function opens(): Promise<boolean> {
  const a = await start();
  expect(a.wallet().status).toBe('locked');
  await a.typePin();
  expect(a.wallet().status).toBe('unlocked');
  const w = a.wallet().accounts.wallets[0];
  const words = await a.wallet().readWords(w.id);
  await a.stop();
  return words.length === 12;
}

describe('A4-M9: the Keystore fails to answer once', () => {
  it('nothing is lost at any question of a start and an unlock, and no screen says "welcome" or "wrong PIN"', async () => {
    await walletOn(34);
    const all = await start();
    await all.typePin();
    expect(all.wallet().status).toBe('unlocked');
    await all.stop();
    const questions = mockPhone.asked;
    expect(questions).toBeGreaterThan(5);
    const seen = new Set<string>();
    for (let i = 1; i <= questions; i++) {
      await walletOn(34);
      mockPhone.failAt = i;
      const a = await start();
      const first = a.wallet().status;
      expect(first).not.toBe('new');
      if (first === 'unreadable') {
        expect(a.shows('鍵を読めませんでした')).toBe(true);
        expect(a.shows('はじめからやり直す')).toBe(false);
        await a.rtl.act(async () => void a.rtl.fireEvent.press(a.rtl.screen.getByRole('button', { name: 'もう一度ためす' })));
        await a.settle();
        expect(a.wallet().status).toBe('locked');
        seen.add('start');
      } else {
        await a.typePin();
        expect(a.shows('番号がちがいます')).toBe(false);
        if (a.wallet().status !== 'unlocked') {
          expect(a.shows('確かめられませんでした。アプリを閉じて、もう一度開いてください。')).toBe(true);
          seen.add('pin');
        }
      }
      await a.stop();
      expect(kept()).toBe(true);
    }
    expect(await opens()).toBe(true);
    expect([...seen].sort()).toEqual(['pin', 'start']);
  });

  it('the start is tried again by itself when the app comes back in front', async () => {
    await walletOn(34);
    mockPhone.failAt = 1;
    const a = await start();
    expect(a.wallet().status).toBe('unreadable');
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { AppState } = require('react-native') as typeof import('react-native');
    const heard = (AppState.addEventListener as jest.Mock).mock?.calls.filter((c) => c[0] === 'change').map((c) => c[1] as (s: string) => void) ?? [];
    expect(heard.length).toBeGreaterThan(0);
    await a.rtl.act(async () => heard.forEach((f) => f('active')));
    await a.settle();
    expect(a.wallet().status).toBe('locked');
    await a.stop();
  });
});

describe('A4-M9: Android 11, the Keystore service restarts while the app is open', () => {
  it('the right PIN opens the wallet in the same run and after', async () => {
    await walletOn(30);
    const a = await start();
    mockPhone.service += 1;
    await a.typePin();
    expect(a.wallet().status).toBe('unlocked');
    await a.stop();
    expect(await opens()).toBe(true);
  });
});

describe('A4-M9: the key is really gone', () => {
  it('says so, erases nothing by itself, and lets the owner start over and set the wallet up again', async () => {
    await walletOn(34);
    mockPhone.key = 0;
    const size = mockPhone.prefs.size;
    const a = await start();
    expect(a.wallet().status).toBe('unreadable');
    expect(a.shows('ウォレットの鍵を開けません')).toBe(true);
    expect(mockPhone.prefs.size).toBe(size);
    await a.rtl.act(async () => void a.rtl.fireEvent.press(a.rtl.screen.getByRole('button', { name: 'はじめからやり直す' })));
    await a.settle();
    expect(mockPhone.prefs.size).toBe(size);
    await a.rtl.act(async () => void a.rtl.fireEvent.press(a.rtl.screen.getByRole('button', { name: '消してやり直す' })));
    await a.settle();
    expect(a.wallet().status).toBe('new');
    expect(a.wallet().accounts.accounts).toEqual([]);
    await a.rtl.act(async () => {
      a.wallet().startNewWallet();
      (await a.wallet().finishSetup(PIN)).commit();
    });
    await a.settle();
    expect(a.wallet().status).toBe('unlocked');
    await a.stop();
    expect(await opens()).toBe(true);
  });

  // A screen reader's second double tap, as the sheet goes away: the second run erased the mark of the install that the
  // first had just set, and the wallet made then could not be opened at the next start.
  it.each([
    ['as the list of the addresses goes', 'delete', 'accounts.v1'],
    ['as the start after it sets the mark', 'set', 'install.v1'],
  ])('A4-J250: 「消してやり直す」 pressed again %s: the wallet made after it opens at the next start', async (_when, how, row1) => {
    await walletOn(34);
    mockPhone.key = 0;
    const a = await start('android');
    expect(a.shows('ウォレットの鍵を開けません')).toBe(true);
    let again: Promise<void> | null = null;
    const press = (what: string, k: unknown) => {
      if (k === row1 && what === how) again ??= a.wallet().startOver();
    };
    const row = { set: mockRows.set.bind(mockRows), delete: mockRows.delete.bind(mockRows) };
    const spies = [
      jest.spyOn(mockRows, 'set').mockImplementation((k, v) => {
        row.set(k, v);
        press('set', k);
        return mockRows;
      }),
      jest.spyOn(mockRows, 'delete').mockImplementation((k) => {
        press('delete', k);
        return row.delete(k);
      }),
    ];
    await a.rtl.act(async () => {
      await a.wallet().startOver();
      await again;
    });
    spies.forEach((s) => s.mockRestore());
    expect(again).not.toBeNull();
    await a.settle();
    expect(a.wallet().status).toBe('new');
    expect(mockRows.get('install.v1')).toBeTruthy();
    await a.rtl.act(async () => {
      a.wallet().startNewWallet();
      (await a.wallet().finishSetup(PIN)).commit();
    });
    await a.settle();
    await a.stop();
    expect(await opens()).toBe(true);
  });

  it('A4-J250: pressed twice, both buttons under the sheet stay off until everything is erased', async () => {
    await walletOn(34);
    mockPhone.key = 0;
    const a = await start('android');
    let erased = () => {};
    mockPhone.hold = new Promise<void>((done) => (erased = done));
    const button = (name: string) => a.rtl.screen.getByRole('button', { name });
    await a.rtl.act(async () => void a.rtl.fireEvent.press(button('はじめからやり直す')));
    await a.settle();
    const over = button('消してやり直す');
    await a.rtl.act(async () => {
      a.rtl.fireEvent.press(over);
      a.rtl.fireEvent.press(over);
    });
    await a.settle();
    expect(a.wallet().status).toBe('unreadable');
    for (const name of ['もう一度ためす', 'はじめからやり直す']) expect(button(name).props.accessibilityState?.disabled ?? button(name).props['aria-disabled']).toBe(true);
    await a.rtl.act(async () => erased());
    await a.settle();
    expect(a.wallet().status).toBe('new');
    await a.stop();
  });

  it('a vault that has gone while its addresses are listed is told, and the list is kept until the owner starts over', async () => {
    await walletOn(34);
    mockPhone.prefs.delete('vault.meta');
    const listed = mockRows.get('accounts.v1');
    const a = await start();
    expect(a.wallet().status).toBe('unreadable');
    expect(a.shows('ウォレットの鍵を開けません')).toBe(true);
    expect(mockRows.get('accounts.v1')).toBe(listed);
    await a.rtl.act(async () => a.wallet().startOver());
    await a.settle();
    expect(a.wallet().status).toBe('new');
    await a.stop();
  });

  // The check of the fix: the first thing saved at a start then threw, and the screen said 「鍵を読めませんでした」 for ever.
  it('with its vault missing too, but other items left, it is gone all the same, and can be started over', async () => {
    await walletOn(34);
    mockPhone.key = 0;
    mockPhone.prefs.delete('vault.meta');
    expect(mockPhone.prefs.size).toBeGreaterThan(0);
    const a = await start('android');
    expect(a.shows('ウォレットの鍵を開けません')).toBe(true);
    await a.rtl.act(async () => a.wallet().startOver());
    await a.settle();
    expect(a.wallet().status).toBe('new');
    await a.rtl.act(async () => {
      a.wallet().startNewWallet();
      (await a.wallet().finishSetup(PIN)).commit();
    });
    await a.settle();
    await a.stop();
    expect(await opens()).toBe(true);
  });

  // The keys stay in the iPhone they were made in; the list of addresses comes along with the iPhone's backup.
  it.each([
    ['ios', true],
    ['android', false],
  ] as const)('%s: the list without its vault speaks of a changed iPhone first: %s', async (os, says) => {
    await walletOn(34);
    mockPhone.prefs.clear();
    const a = await start(os);
    expect(a.shows('ウォレットの鍵を開けません')).toBe(true);
    expect(a.shows('iPhone を替えた時、ウォレットは iPhone のバックアップでは移りません。「はじめからやり直す」を押して、ひみつの言葉か、クラウドのバックアップで戻してください。')).toBe(says);
    expect(a.shows('替えていない時は、まず iPhone を再起動してから、もう一度ためしてください。')).toBe(says);
    expect(a.shows('このスマホに保存した鍵が、なくなったか、こわれています。まず、スマホを再起動してから、もう一度ためしてください。')).toBe(!says);
    await a.rtl.act(async () => a.wallet().startOver());
    await a.settle();
    expect(a.wallet().status).toBe('new');
    await a.stop();
  });
});

describe('C274: Android could not read the file of the secrets as the app started', () => {
  it('nothing is saved over it: the next start has the wallet', async () => {
    await walletOn(34);
    mockPhone.blank = true;
    const a = await start('android');
    expect(a.wallet().status).toBe('unreadable');
    await a.stop();
    expect(kept()).toBe(true);
    // Only the app's next start reads the file again.
    mockPhone.blank = false;
    expect(await opens()).toBe(true);
  });
});

describe('J20: Android 11, the Keystore says for a while that there is no such key', () => {
  /** How many times a start asks the Keystore. */
  async function questionsOfAStart(): Promise<number> {
    await walletOn(30);
    const a = await start('android');
    expect(a.wallet().status).toBe('locked');
    await a.stop();
    return mockPhone.asked;
  }
  const retry = async (a: App) => {
    await a.rtl.act(async () => void a.rtl.fireEvent.press(a.rtl.screen.getByRole('button', { name: 'もう一度ためす' })));
    await a.settle();
  };

  it('once, at any question after the vault was found: no signed setting is taken for a changed one', async () => {
    const questions = await questionsOfAStart();
    expect(questions).toBeGreaterThan(2);
    for (let i = 2; i <= questions; i++) {
      await walletOn(30);
      mockPhone.missing = [i, i];
      const a = await start('android');
      if (a.wallet().status === 'unreadable') await retry(a);
      expect(a.wallet().status).toBe('locked');
      expect(a.changed()).toBe(false);
      await a.stop();
      expect(kept()).toBe(true);
    }
  });

  it('from any question after the vault was found on: it is not "gone", and trying again opens it', async () => {
    const questions = await questionsOfAStart();
    let stopped = 0;
    for (let i = 2; i <= questions; i++) {
      await walletOn(30);
      mockPhone.missing = [i, Infinity];
      const a = await start('android');
      if (a.wallet().status === 'unreadable') {
        stopped += 1;
        expect(a.shows('鍵を読めませんでした')).toBe(true);
        expect(a.shows('はじめからやり直す')).toBe(false);
        mockPhone.missing = [0, -1];
        await retry(a);
      }
      expect(a.wallet().status).toBe('locked');
      expect(a.changed()).toBe(false);
      await a.stop();
      expect(kept()).toBe(true);
    }
    expect(stopped).toBeGreaterThan(0);
  });
});
