/**
 * Audit A4, J181 and J182: 「はじめからやり直す」, and the wallet put back after it.
 * - J181: the auto-lock time of the wallet before could not be believed, which reads as 「すぐ」, and the first setup is
 *   let go after that time (D107): five seconds away, or Google's own sheet, took the words typed and the way back.
 * - J182: the rows signed with the lost key stayed, and Home and the settings said in red that somebody had changed
 *   them outside the app, over a wallet just put back. Now they go. A changed iPhone keeps the old one's, said in blue
 *   (C259, movedPhoneC259.test.tsx).
 * - J204: pressed a second time, after a first try cut short by a full phone or by the app stopped, it took them all the
 *   same, and said nothing. J205: that cut left the Keychain without the versions, and an older row passed.
 *
 * Real: WalletProvider, Vault, the signed stores, the first-run layout and its screens to look for a wallet. Replaced:
 * the app database and expo-secure-store (maps that outlive a start), a cheap Argon2, the navigation (one screen by its
 * name), the two screens after the words, both clocks and AppState.
 */
import type { ReactElement } from 'react';
import type { AppStateStatus } from 'react-native';

import type { CloudStore } from '@/core/backup/cloudStore';
import { CONSENT_VERSION } from '@/core/legal/consent';
import type { useWallet as UseWallet } from '@/wallet/WalletProvider';

const mockRows = new Map<string, string>();
/** `left`: how many more writes happen, to the database or the Keychain, before the app is stopped. */
const mockDisk: { full: boolean; fails?: (k: string) => boolean; left: number } = { full: false, left: Infinity };
const mockWrite = () => {
  if (mockDisk.left <= 0) throw new Error('Stopped.');
  mockDisk.left -= 1;
};
jest.mock('@/wallet/appDriver', () => ({
  appDriver: () => ({
    get: (k: string) => mockRows.get(k) ?? null,
    set: (k: string, v: string) => {
      if (mockDisk.full || mockDisk.fails?.(k)) throw new Error('Error code 13: database or disk is full');
      mockWrite();
      mockRows.set(k, v);
    },
    delete(k: string) {
      mockWrite();
      mockRows.delete(k);
    },
  }),
  driverPersists: () => true,
}));
const mockItems = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: async (k: string) => mockItems.get(k) ?? null,
  async setItemAsync(k: string, v: string) {
    mockWrite();
    mockItems.set(k, v);
  },
  async deleteItemAsync(k: string) {
    mockWrite();
    mockItems.delete(k);
  },
}));
jest.mock('@/core/crypto/kdf', () => ({ ...jest.requireActual('@/core/crypto/kdf'), PIN_KDF: { alg: 'argon2id', m: 64, t: 1, p: 1 } }));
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
jest.mock('@/wallet/authorizeContext', () => ({ ...jest.requireActual('@/wallet/authorizeContext'), useAuthorize: () => async () => true }));
jest.mock('expo/fetch', () => ({ fetch: jest.fn() }));
/** The one screen in view, by its name in (onboarding). */
const mockNav = { at: 'welcome', draw: () => {} };
jest.mock('expo-router', () => {
  const React = jest.requireActual('react');
  const go = (to: string) => {
    mockNav.at = to.replace('/', '');
    mockNav.draw();
  };
  const router = { push: go, replace: go, dismissTo: go, back: () => {}, canGoBack: () => true };
  const Stack = Object.assign(({ children }: { children?: unknown }) => children ?? null, {
    Protected: ({ guard, children }: { guard: boolean; children?: unknown }) => (guard ? children : null),
    Screen({ name }: { name: string }) {
      const [, set] = React.useState(0);
      React.useEffect(() => {
        const before = mockNav.draw;
        mockNav.draw = () => {
          before();
          set((n: number) => n + 1);
        };
      }, []);
      if (mockNav.at !== name || !['welcome', 'import', 'cloud-restore'].includes(name)) return null;
      const screens: Record<string, () => { default: unknown }> = {
        welcome: () => jest.requireActual('@/app/(onboarding)/welcome'),
        import: () => jest.requireActual('@/app/(onboarding)/import'),
        'cloud-restore': () => jest.requireActual('@/app/(onboarding)/cloud-restore'),
      };
      return React.createElement(screens[name]().default);
    },
  });
  return { Stack, useRouter: () => router, router, useLocalSearchParams: () => ({}), useFocusEffect: () => {}, useIsFocused: () => true, usePreventRemove: () => {} };
});
jest.spyOn(console, 'warn').mockImplementation(() => {});
jest.setTimeout(60_000);

type Wallet = ReturnType<typeof UseWallet>;
const cache = globalThis as { __ethpayIntegrityKey?: unknown; __ethpayIntegrityVersions?: unknown; __DEV__?: boolean };
const PIN = '482913';
// Public development addresses and phrase (Hardhat/Foundry), no real funds.
const MOM = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as const;
const DAD = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as const;
const WORDS = 'test test test test test test test test test test test junk'.split(' ');
const KEY = { kind: 'privateKey' as const, hex: '4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318', address: '0x2c7536E3605D9C16a7a3D7b1898e529396a65c23' };
const TOKEN = { id: `ethereum:${DAD}`, network: 'ethereum' as const, symbol: 'ABC', name: 'Abc', decimals: 6, address: DAD, color: 'blue' };

let os: 'ios' | 'android' = 'android';
let wall = Date.UTC(2026, 11, 24, 1, 0, 0);
let mono = 5_000_000;
let boot = 0;
const heard = new Set<(s: AppStateStatus) => void>();

/* eslint-disable @typescript-eslint/no-require-imports */
/** A start of the app: new modules over the same phone. */
async function start() {
  jest.resetModules();
  delete cache.__ethpayIntegrityKey;
  delete cache.__ethpayIntegrityVersions;
  heard.clear();
  boot += 1;
  mockNav.at = 'welcome';
  mockNav.draw = () => {};
  const React = require('react') as typeof import('react');
  const rn = require('react-native') as typeof import('react-native');
  rn.Platform.OS = os;
  jest.spyOn(rn.AppState, 'addEventListener').mockImplementation(((kind: string, f: (s: AppStateStatus) => void) => {
    if (kind === 'change') heard.add(f);
    return { remove: () => void heard.delete(f) };
  }) as never);
  const { setClockSource } = require('@/core/guard/clock') as typeof import('@/core/guard/clock');
  setClockSource({ wall: () => wall, mono: () => ({ boot: `b${boot}`, ms: mono }) });
  const rtl = require('@testing-library/react-native/pure') as typeof import('@testing-library/react-native/pure');
  const { ThemeProvider } = require('@/theme') as typeof import('@/theme');
  const { ToastProvider } = require('@/components/motion/Toast') as typeof import('@/components/motion/Toast');
  const { GestureHandlerRootView } = require('react-native-gesture-handler') as typeof import('react-native-gesture-handler');
  const { WalletProvider, useWallet } = require('@/wallet/WalletProvider') as typeof import('@/wallet/WalletProvider');
  const { StartProblemScreen } = require('@/wallet/screens/StartProblemScreen') as typeof import('@/wallet/screens/StartProblemScreen');
  const Layout = (require('@/app/(onboarding)/_layout') as typeof import('@/app/(onboarding)/_layout')).default;
  const m = {
    stores: require('@/wallet/protectedStores') as typeof import('@/wallet/protectedStores'),
    chain: require('@/wallet/chainState') as typeof import('@/wallet/chainState'),
    nets: require('@/wallet/networkState') as typeof import('@/wallet/networkState'),
    rpc: require('@/wallet/rpcKeys') as typeof import('@/wallet/rpcKeys'),
    lock: require('@/wallet/lockSettings') as typeof import('@/wallet/lockSettings'),
    gate: require('@/wallet/authGate') as typeof import('@/wallet/authGate'),
    tokens: require('@/wallet/tokenState') as typeof import('@/wallet/tokenState'),
    shop: require('@/wallet/shopTamper') as typeof import('@/wallet/shopTamper'),
    cloud: require('@/wallet/cloudBackup') as typeof import('@/wallet/cloudBackup'),
    contacts: require('@/core/contacts/contacts') as typeof import('@/core/contacts/contacts'),
    limits: require('@/core/limits/limits') as typeof import('@/core/limits/limits'),
    backup: require('@/core/backup/cloudBackup') as typeof import('@/core/backup/cloudBackup'),
  };
  let current: Wallet | null = null;
  function Screens() {
    const w = useWallet();
    React.useEffect(() => {
      current = w;
    });
    if (w.status === 'loading' || w.status === 'locked') return null;
    return w.status === 'unreadable' ? React.createElement(StartProblemScreen) : React.createElement(Layout);
  }
  const r = await rtl.render(
    (
      <GestureHandlerRootView style={{ flex: 1 }}>
        <ThemeProvider initialPreference="light">
          <ToastProvider>
            <WalletProvider>
              <Screens />
            </WalletProvider>
          </ToastProvider>
        </ThemeProvider>
      </GestureHandlerRootView>
    ) as ReactElement,
  );
  await rtl.waitFor(() => expect(current && current.status !== 'loading').toBe(true));
  const { act, screen, fireEvent } = rtl;
  /** The box that shows the text, not the place in the sheet with the same label. */
  const field = (label: string) => screen.queryAllByLabelText(label).find((el) => el.type === 'TextInput') ?? null;
  const tick = (ms = 20) => new Promise<void>((done) => setTimeout(done, ms));
  return {
    w: () => current!,
    m,
    act,
    screen,
    field,
    async press(name: string) {
      await act(async () => {
        fireEvent.press(screen.getByRole('button', { name }));
        await tick();
      });
    },
    /** A word on EthPay's own keys (D9), and on to the next one. */
    async type(word: string) {
      for (const name of [...word, 'つぎへ']) await act(async () => void fireEvent.press(screen.getByRole('button', { name })));
    },
    /** Out of the app and back in, with the time that goes by meanwhile. */
    async away(ms: number) {
      await act(async () => [...heard].forEach((f) => f('background')));
      wall += ms;
      mono += ms;
      await act(async () => [...heard].forEach((f) => f('active')));
    },
    async stop() {
      await m.stores.flushIntegrityVersions();
      await r.unmount();
    },
  };
}
/* eslint-enable @typescript-eslint/no-require-imports */
type Run = Awaited<ReturnType<typeof start>>;

/** A wallet, and with `used` something in every list, with an auto-lock time of the owner's. */
async function before(used: boolean) {
  const s = await start();
  await s.act(async () => {
    s.w().startNewWallet();
    (await s.w().finishSetup(PIN)).commit();
  });
  expect(s.w().status).toBe('unlocked');
  const { m } = s;
  if (used) {
    await s.act(async () => {
      m.stores.getContactsStore().update((l) => m.contacts.addContact(l, { id: 'c1', address: MOM, name: '母', trusted: true, now: 1 }));
      m.stores.getLimitsStore().update((l) => m.limits.setLimit(l, 'ethereum:JPYC', 10_000n * 10n ** 18n));
      m.stores.getSiteAuthStore().update(() => 'never');
      const from = s.w().accounts.accounts[0].address;
      m.chain.getHistoryStore().update((l) => [{ hash: `0x${'11'.repeat(32)}`, network: 'ethereum', tokenId: 'ethereum:JPYC', from, to: DAD, amount: `5${'0'.repeat(18)}`, at: wall - 86_400_000, status: 'confirmed' as const }, ...l]);
      m.gate.grant('network.add');
      await m.nets.addCustomNetwork({ chainId: 777001, name: 'Example Net', rpc: 'https://rpc.example.org/key-not-real', symbol: 'EXM' } as never);
      m.tokens.getTokenStore().update((p) => ({ ...p, custom: [...p.custom, TOKEN as never] }));
      m.gate.grant('autolock.longer');
      m.lock.setAutoLockSeconds(300);
    });
  }
  await s.stop();
}

/** The keys are gone, as a Keystore loses them, or a new iPhone has only the old one's data; the owner starts over. */
async function startOver(): Promise<Run> {
  const s = await start();
  expect(s.w().startProblem).toBe(os === 'ios' ? 'moved' : 'gone');
  await s.press('はじめからやり直す');
  await s.press('消してやり直す');
  expect(s.w().status).toBe('new');
  return s;
}

/** What each screen asks as it is drawn: whether anything was changed outside the app. */
const told = ({ m }: Run) => ({
  home: m.stores.takeMovedNotice(),
  history: m.chain.getHistoryStore().takeNotice?.() === true,
  networks: m.nets.takeNetworksNotice(),
  autolock: m.lock.takeAutoLockNotice(),
  limits: m.stores.getLimitsStore().tampered(),
  siteAuth: m.stores.getSiteAuthStore().tampered(),
  contacts: m.stores.getContactsStore().tampered(),
  shops: m.shop.shopTamper(),
  accounts: m.stores.getSignedAccountsStore().tampered(),
});
const NOTHING = { home: false, history: false, networks: false, autolock: null, limits: false, siteAuth: false, contacts: false, shops: null, accounts: false };
const kept = ({ m }: Run) => ({
  contacts: m.stores.getContactsStore().get().length + m.stores.getContactsStore().held().length,
  limits: m.stores.getLimitsStore().get(),
  siteAuth: m.stores.getSiteAuthStore().get(),
  sends: m.chain.getHistoryStore().get().length,
  networks: m.nets.getNetworkStore().get().length,
  tokens: m.tokens.getTokenStore().get().custom.length,
  autoLock: m.lock.autoLockSeconds(),
});
const NEW_PHONE = { contacts: 0, limits: {}, siteAuth: 'large', sends: 0, networks: 0, tokens: 0, autoLock: 60 };

const dev = cache.__DEV__;
beforeEach(() => {
  mockRows.clear();
  // The terms were agreed to when the app was first opened: starting over does not ask again (consentScreen.test.tsx).
  mockRows.set('consent.v1', JSON.stringify({ agreed: CONSENT_VERSION, at: 1 }));
  mockItems.clear();
  Object.assign(mockDisk, { full: false, fails: undefined, left: Infinity });
});
afterAll(() => {
  cache.__DEV__ = dev;
});

/** Phones where the auto-lock was left as it is, and where it was the owner's own; as in a release. */
const PHONES = [
  ['android', false],
  ['android', true],
  ['ios', false],
  ['ios', true],
] as const;

describe.each(PHONES)('%s, used before: %s', (phone, used) => {
  beforeEach(async () => {
    os = phone;
    cache.__DEV__ = false;
    await before(used);
    mockItems.clear();
  });

  it('J181: the words typed stay over a few seconds away, and are let go after more than a minute', async () => {
    const s = await startOver();
    await s.press('前のウォレットを使う');
    for (let i = 0; i < 5; i++) await s.type(WORDS[i]);
    await s.away(5_000);
    expect(s.screen.queryByRole('button', { name: '前のウォレットを使う' })).toBeNull();
    expect(s.field('6番目の言葉')).not.toBeNull();
    await s.away(61_000);
    expect(s.screen.getByRole('button', { name: '前のウォレットを使う' })).toBeTruthy();
    // Picked, and on the way to the PIN.
    await s.act(async () => s.w().startImport(KEY));
    await s.away(59_000);
    expect(s.w().hasPending()).toBe(true);
    await s.away(61_000);
    expect(s.w().hasPending()).toBe(false);
    await s.stop();
  });

  it('J181: the cloud’s own sheet, and a look for the password, do not start it over', async () => {
    const s = await startOver();
    const text = JSON.stringify(s.m.backup.encryptBackup(WORDS.join(' '), 'Kawa no-tonari 77', { alg: 'argon2id', m: 64, t: 1, p: 1 }));
    const store: CloudStore = {
      kind: phone === 'ios' ? 'icloud' : 'google',
      // The account is asked for by the system, over the app.
      async list() {
        [...heard].forEach((f) => f('background'));
        wall += 8_000;
        mono += 8_000;
        [...heard].forEach((f) => f('active'));
        return [{ id: 'f1', name: 'ethpay-backup-1.json', at: wall }];
      },
      save: async () => Promise.reject(new Error('no')),
      read: async () => text,
      remove: async () => {},
    };
    s.m.cloud.setCloudStoreForTest(store);
    await s.press('前のウォレットを使う');
    await s.press('クラウドのバックアップから戻す');
    await s.press(phone === 'ios' ? 'iCloud から探す' : 'Google ドライブ から探す');
    expect(s.w().setupRound).toBe(0);
    await s.act(async () => void (await new Promise((done) => setTimeout(done, 50))));
    await s.press(s.screen.getAllByRole('button').map((b) => String(b.props.accessibilityLabel)).find((l) => /年|2026/.test(l))!);
    await s.away(5_000);
    expect(s.field('パスワード')).not.toBeNull();
    await s.away(61_000);
    expect(s.field('パスワード')).toBeNull();
    s.m.cloud.setCloudStoreForTest(undefined);
    await s.stop();
  });

  it('J182: everything begins as on a new phone, and nothing says that it was changed outside the app, now or later', async () => {
    // Except what the owner had set on the old iPhone.
    const old = phone === 'ios' && used;
    const said = old ? { ...NOTHING, home: true, autolock: 'moved', limits: true, siteAuth: true, contacts: true } : NOTHING;
    const has = old ? { ...NEW_PHONE, contacts: 1, siteAuth: 'always', sends: 1, networks: 1, tokens: 1, autoLock: 0 } : NEW_PHONE;
    let s = await startOver();
    await s.act(async () => {
      s.w().startImport(KEY);
      (await s.w().finishSetup(PIN)).commit();
    });
    expect(s.w().accounts.accounts.map((a) => a.address)).toEqual([KEY.address]);
    expect(told(s)).toEqual(said);
    expect(kept(s)).toEqual(has);
    await s.stop();
    s = await start();
    expect(s.w().status).toBe('locked');
    // Home, and the row of the auto-lock, say it once.
    expect(told(s)).toEqual({ ...said, home: false, autolock: null });
    expect(kept(s)).toEqual(has);
    await s.stop();
  });
});

describe('J182: only the vault is gone, and the key that signs is still here', () => {
  beforeEach(async () => {
    os = 'android';
    cache.__DEV__ = false;
    await before(true);
    mockItems.delete('vault.meta');
  });

  it('what it vouches for stays; what it does not begins anew, and an older copy put back is still a change', async () => {
    const limits = mockRows.get('limits.v1')!;
    mockRows.set('limits.v1', limits.replace('10000', '99999'));
    mockRows.delete('networks.v1');
    let s = await startOver();
    expect(told(s)).toEqual(NOTHING);
    expect(kept(s)).toEqual({ contacts: 1, limits: {}, siteAuth: 'never', sends: 1, networks: 0, tokens: 1, autoLock: 60 });
    // Its endpoint, with the key in it, is not left where no screen shows it.
    await s.act(async () => void (await new Promise((done) => setTimeout(done, 20))));
    expect(s.m.rpc.customRpcIds()).toEqual([]);
    expect(mockItems.has('rpc.custom.777001')).toBe(false);
    await s.stop();
    mockRows.set('limits.v1', limits);
    s = await start();
    expect(s.m.stores.getLimitsStore().tampered()).toBe(true);
    expect(s.m.stores.getLimitsStore().get()).toEqual({});
    await s.stop();
  });

  it('nothing goes before 「消してやり直す」, nor when the vault answers again', async () => {
    mockRows.set('limits.v1', mockRows.get('limits.v1')!.replace('10000', '99999'));
    const rows = new Map(mockRows);
    let s = await start();
    expect(s.w().startProblem).toBe('gone');
    await s.press('もう一度ためす');
    await s.press('はじめからやり直す');
    await s.press('もどる');
    expect(mockRows).toEqual(rows);
    await s.stop();
  });

  it('stopped on the way: once the welcome screen is there, no site and no endpoint of the wallet before is left (audit A4-J204)', async () => {
    mockRows.delete('networks.v1');
    mockRows.set('sites.v1', JSON.stringify([{ origin: 'https://app.example.org', address: MOM, at: 1 }]));
    const [rows, items] = [new Map(mockRows), new Map(mockItems)];
    let opened = 0;
    for (let left = 0; ; left++) {
      mockRows.clear();
      rows.forEach((v, k) => mockRows.set(k, v));
      mockItems.clear();
      items.forEach((v, k) => mockItems.set(k, v));
      let s = await start();
      await s.press('はじめからやり直す');
      mockDisk.left = left;
      await s.press('消してやり直す');
      const through = mockDisk.left > 0;
      await s.stop();
      mockDisk.left = Infinity;
      s = await start();
      if (s.w().status === 'new') {
        opened += 1;
        expect([left, mockRows.get('sites.v1'), mockItems.has('rpc.custom.777001')]).toEqual([left, '[]', false]);
      } else expect(s.w().startProblem).toBe('gone');
      await s.stop();
      if (through) break;
    }
    expect(opened).toBeGreaterThan(0);
  }, 300_000);

  it('a phone with no room: it says so, and asks again until it is done', async () => {
    mockRows.set('limits.v1', mockRows.get('limits.v1')!.replace('10000', '99999'));
    const s = await start();
    await s.press('はじめからやり直す');
    mockDisk.full = true;
    await s.press('消してやり直す');
    expect(s.w().startProblem).toBe('full');
    await s.press('もう一度ためす');
    expect(s.w().startProblem).toBe('gone');
    mockDisk.full = false;
    await s.press('はじめからやり直す');
    await s.press('消してやり直す');
    expect(s.w().status).toBe('new');
    expect(told(s)).toEqual(NOTHING);
    await s.stop();
  });
});

describe('J204: a changed iPhone, and a first try at starting over that did not get through', () => {
  const OLD = {
    told: { ...NOTHING, home: true, autolock: 'moved', limits: true, siteAuth: true, contacts: true },
    kept: { ...NEW_PHONE, contacts: 1, siteAuth: 'always', sends: 1, networks: 1, tokens: 1, autoLock: 0 },
  };
  const again = async (s: Run) => {
    await s.press('はじめからやり直す');
    await s.press('消してやり直す');
  };
  /** What the old iPhone had is still there, not believed and said to be the old one's, now and at the next start. */
  async function finish(first: Run, want = OLD) {
    let s = first;
    expect(s.w().status).toBe('new');
    await s.act(async () => {
      s.w().startImport(KEY);
      (await s.w().finishSetup(PIN)).commit();
    });
    expect(told(s)).toEqual(want.told);
    expect(kept(s)).toEqual(want.kept);
    expect(s.m.stores.getContactsStore().get()).toEqual([]);
    await s.stop();
    s = await start();
    expect(s.w().status).toBe('locked');
    expect(told(s)).toEqual({ ...want.told, home: false, autolock: null });
    expect(kept(s)).toEqual(want.kept);
    await s.stop();
  }
  beforeEach(async () => {
    os = 'ios';
    cache.__DEV__ = false;
  });

  it.each([
    ['tried again on the same screen', false, () => true],
    ['the app opened again', true, () => true],
    ['the app opened again, only the list of addresses not written', true, (k: string) => k === 'accounts.v1'],
  ])('no room at the first try, %s', async (_name, reopen, fails) => {
    await before(true);
    mockItems.clear();
    let s = await start();
    for (let i = 0; i < 2; i++) {
      mockDisk.fails = fails;
      await again(s);
      expect(s.w().startProblem).toBe('full');
      mockDisk.fails = undefined;
      if (reopen) {
        await s.stop();
        s = await start();
      } else await s.press('もう一度ためす');
      expect(s.w().startProblem).toBe('moved');
    }
    await again(s);
    await finish(s);
  });

  it('only people in the address book: the rest, as it was at first, is saved again unsaid by the second try too', async () => {
    let s = await start();
    await s.act(async () => {
      s.w().startNewWallet();
      (await s.w().finishSetup(PIN)).commit();
      s.m.stores.getContactsStore().update((l) => s.m.contacts.addContact(l, { id: 'c1', address: MOM, name: '母', trusted: true, now: 1 }));
      // As strict as it gets: not made less so.
      s.m.stores.getSiteAuthStore().update(() => 'always');
    });
    await s.stop();
    mockItems.clear();
    s = await start();
    let n = 0;
    mockDisk.fails = () => (n += 1) > 1;
    await again(s);
    expect(s.w().startProblem).toBe('full');
    mockDisk.fails = undefined;
    await s.press('もう一度ためす');
    await again(s);
    await finish(s, { told: { ...NOTHING, home: true, contacts: true }, kept: { ...NEW_PHONE, contacts: 1, siteAuth: 'always' } } as never);
  });

  it('the app stopped between any two writes', async () => {
    await before(true);
    mockItems.clear();
    const [rows, items] = [new Map(mockRows), new Map(mockItems)];
    for (let left = 0; ; left++) {
      mockRows.clear();
      rows.forEach((v, k) => mockRows.set(k, v));
      mockItems.clear();
      items.forEach((v, k) => mockItems.set(k, v));
      let s = await start();
      mockDisk.left = left;
      await again(s);
      const through = mockDisk.left > 0;
      await s.stop();
      mockDisk.left = Infinity;
      s = await start();
      // Once the list of addresses is empty, it goes on by itself.
      if (s.w().status !== 'new') await again(s);
      try {
        await finish(s);
      } catch (e) {
        throw new Error(`Stopped after ${left} writes: ${(e as Error).message}`);
      }
      if (through) break;
    }
  }, 300_000);

  it('a row put there after the first try is not believed, and not called the old iPhone’s', async () => {
    let s = await start();
    await s.act(async () => {
      s.w().startNewWallet();
      (await s.w().finishSetup(PIN)).commit();
      s.m.stores.getContactsStore().update((l) => s.m.contacts.addContact(l, { id: 'c1', address: MOM, name: '母', trusted: true, now: 1 }));
      s.m.stores.getSiteAuthStore().update(() => 'always');
    });
    await s.stop();
    mockItems.clear();
    s = await start();
    mockDisk.fails = () => true;
    await again(s);
    await s.stop();
    mockDisk.fails = undefined;
    mockRows.set('lock.v1', JSON.stringify({ v: { autoLockSeconds: 900 }, n: 1, mac: '0'.repeat(64) }));
    s = await start();
    await again(s);
    expect(s.m.stores.movedHere('lock.v1')).toBe(false);
    expect(s.m.lock.autoLockSeconds()).toBe(60);
    await s.stop();
  });

  it('what is saved and signed here is not the old iPhone’s: a wallet lost on this iPhone', async () => {
    await before(true);
    mockItems.delete('vault.meta');
    mockRows.set('limits.v1', mockRows.get('limits.v1')!.replace('10000', '99999'));
    const s = await start();
    await again(s);
    expect(told(s)).toEqual(NOTHING);
    expect(kept(s)).toEqual({ contacts: 1, limits: {}, siteAuth: 'never', sends: 1, networks: 1, tokens: 1, autoLock: 60 });
    expect([...mockItems.values()].join()).not.toContain('moved:');
    await s.stop();
  });
});

it.each([
  ['cut short', true],
  ['in one go', false],
])('J205: starting over, %s: an older row put back is not believed', async (_name, cut) => {
  os = 'android';
  cache.__DEV__ = false;
  await before(true);
  const own = mockRows.get('siteAuth.v1')!;
  mockItems.delete('vault.meta');
  mockRows.set('limits.v1', mockRows.get('limits.v1')!.replace('10000', '99999'));
  mockRows.set('siteAuth.v1', own.replace('never', 'large'));
  let s = await start();
  await s.press('はじめからやり直す');
  if (cut) {
    let n = 0;
    mockDisk.fails = () => (n += 1) > 2;
    await s.press('消してやり直す');
    expect(s.w().startProblem).toBe('full');
    expect(Object.keys(JSON.parse(mockItems.get('integrity.versions.v1')!))).toEqual(expect.arrayContaining(['siteAuth.v1', 'limits.v1', 'accounts.v1']));
    mockDisk.fails = undefined;
    await s.press('もう一度ためす');
    await s.press('はじめからやり直す');
  }
  await s.press('消してやり直す');
  expect(s.w().status).toBe('new');
  await s.stop();
  mockRows.set('siteAuth.v1', own);
  s = await start();
  expect(s.m.stores.getSiteAuthStore().tampered()).toBe(true);
  expect(s.m.stores.getSiteAuthStore().get()).toBe('always');
  await s.stop();
});

it('J182: a wallet that is still there loses nothing at a start: a row that was edited is still said to be', async () => {
  os = 'android';
  cache.__DEV__ = false;
  await before(true);
  mockRows.set('lock.v1', mockRows.get('lock.v1')!.replace('300', '900'));
  const s = await start();
  expect(s.w().status).toBe('locked');
  await s.act(async () => s.w().startOver());
  expect(s.w().status).toBe('locked');
  expect(s.m.lock.autoLockSeconds()).toBe(0);
  expect(s.m.lock.takeAutoLockNotice()).toBe('changed');
  await s.stop();
});
