/**
 * Audit A4, C259 and C261: a new iPhone set up from the backup of the old one. ethpay.db comes with it, the Keychain
 * (all THIS_DEVICE_ONLY) does not. What the signatures guard stays as it was; the owner is not told that somebody edited
 * the app, and a plain, unsigned row that somebody put into the backup is not taken for the owner's.
 *
 * Real: WalletProvider, Vault, protectedStores, networkState, chainState (history), lockSettings, tokenState. Replaced:
 * the app database and expo-secure-store (maps), a cheap Argon2, expo-local-authentication (none).
 */
import type { ReactElement } from 'react';

import type { useWallet as UseWallet } from '@/wallet/WalletProvider';

const mockRows = new Map<string, string>();
jest.mock('@/wallet/appDriver', () => ({
  appDriver: () => ({ get: (k: string) => mockRows.get(k) ?? null, set: (k: string, v: string) => void mockRows.set(k, v), delete: (k: string) => void mockRows.delete(k) }),
  driverPersists: () => true,
}));
const mockItems = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: async (k: string) => mockItems.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockItems.set(k, v),
  deleteItemAsync: async (k: string) => void mockItems.delete(k),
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
const mockRouter = { push() {}, replace() {}, back() {}, dismissTo() {} };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter, useLocalSearchParams: () => ({}), useFocusEffect: () => {}, usePreventRemove: () => {} }));
jest.spyOn(console, 'warn').mockImplementation(() => {});
jest.setTimeout(60_000);

type Wallet = ReturnType<typeof UseWallet>;
const cache = globalThis as { __ethpayIntegrityKey?: unknown; __ethpayIntegrityVersions?: unknown; __DEV__?: boolean };
const PIN = '482913';
const MOM = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as const;
const DAD = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as const;
const THIEF = '0x90F79bf6EB2c4f870365E785982E1f101E93b906' as const;
const USDC = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48' as const;
const TOKEN = { id: `ethereum:${USDC}`, network: 'ethereum' as const, symbol: 'USDC', name: 'USD Coin', decimals: 6, address: USDC, color: 'blue' };

/* eslint-disable @typescript-eslint/no-require-imports */
async function start() {
  jest.resetModules();
  delete cache.__ethpayIntegrityKey;
  delete cache.__ethpayIntegrityVersions;
  const React = require('react') as typeof import('react');
  (require('react-native') as typeof import('react-native')).Platform.OS = 'ios';
  const rtl = require('@testing-library/react-native/pure') as typeof import('@testing-library/react-native/pure');
  const { ThemeProvider } = require('@/theme') as typeof import('@/theme');
  const { GestureHandlerRootView } = require('react-native-gesture-handler') as typeof import('react-native-gesture-handler');
  const { WalletProvider, useWallet } = require('@/wallet/WalletProvider') as typeof import('@/wallet/WalletProvider');
  const { StartProblemScreen } = require('@/wallet/screens/StartProblemScreen') as typeof import('@/wallet/screens/StartProblemScreen');
  const m = {
    stores: require('@/wallet/protectedStores') as typeof import('@/wallet/protectedStores'),
    chain: require('@/wallet/chainState') as typeof import('@/wallet/chainState'),
    nets: require('@/wallet/networkState') as typeof import('@/wallet/networkState'),
    lock: require('@/wallet/lockSettings') as typeof import('@/wallet/lockSettings'),
    gate: require('@/wallet/authGate') as typeof import('@/wallet/authGate'),
    tokens: require('@/wallet/tokenState') as typeof import('@/wallet/tokenState'),
    shop: require('@/wallet/shopTamper') as typeof import('@/wallet/shopTamper'),
    shops: require('@/core/shop/shop') as typeof import('@/core/shop/shop'),
    contacts: require('@/core/contacts/contacts') as typeof import('@/core/contacts/contacts'),
    limits: require('@/core/limits/limits') as typeof import('@/core/limits/limits'),
  };
  let current: Wallet | null = null;
  function Screens() {
    const w = useWallet();
    React.useEffect(() => {
      current = w;
    });
    return w.status === 'unreadable' ? React.createElement(StartProblemScreen) : null;
  }
  const r = await rtl.render(
    (
      <GestureHandlerRootView style={{ flex: 1 }}>
        <ThemeProvider initialPreference="light">
          <WalletProvider>
            <Screens />
          </WalletProvider>
        </ThemeProvider>
      </GestureHandlerRootView>
    ) as ReactElement,
  );
  await rtl.waitFor(() => expect(current && current.status !== 'loading').toBe(true));
  return {
    w: () => current!,
    rtl,
    m,
    async stop() {
      await m.stores.flushIntegrityVersions();
      await r.unmount();
    },
  };
}
/* eslint-enable @typescript-eslint/no-require-imports */
type Run = Awaited<ReturnType<typeof start>>;

async function make(s: Run) {
  await s.rtl.act(async () => {
    s.w().startNewWallet();
    (await s.w().finishSetup(PIN)).commit();
  });
  await s.rtl.waitFor(() => expect(s.w().status).toBe('unlocked'));
}

async function oldPhone(used: boolean): Promise<string> {
  const s = await start();
  await make(s);
  const me = s.w().accounts.accounts[0].address;
  const { m } = s;
  if (used) {
    await s.rtl.act(async () => {
      m.stores.getContactsStore().update((l) => m.contacts.addContact(l, { id: 'c1', address: MOM, name: '母', trusted: true, now: 1 }));
      m.stores.getLimitsStore().update((l) => m.limits.setLimit(l, 'ethereum:JPYC', 10_000n * 10n ** 18n));
      m.stores.getSiteAuthStore().update(() => 'never');
      m.chain
        .getHistoryStore()
        .update((l) => [{ hash: `0x${'11'.repeat(32)}`, network: 'ethereum', tokenId: 'ethereum:JPYC', from: me, to: DAD, amount: `5000${'0'.repeat(18)}`, at: Date.now() - 3 * 86_400_000, status: 'confirmed' as const }, ...l]);
      m.gate.grant('network.add');
      await m.nets.addCustomNetwork({ chainId: 777001, name: 'Example Net', rpc: 'https://rpc.example.org/key-not-real', symbol: 'EXM' } as never);
      m.tokens.getTokenStore().update((p) => ({ ...p, custom: [...p.custom, TOKEN as never] }));
      m.gate.grant('autolock.longer');
      m.lock.setAutoLockSeconds(300);
    });
  }
  await s.stop();
  return me;
}

/** The new phone's first start: its screen says what happened, then the owner starts over and makes a wallet. */
async function newPhone(): Promise<Run> {
  mockItems.clear();
  const s = await start();
  expect(s.w().startProblem).toBe('moved');
  expect(s.rtl.screen.getByText(/前の iPhone がまだあれば、そこでウォレットを開けます/)).toBeTruthy();
  await s.rtl.act(async () => s.w().startOver());
  await make(s);
  return s;
}

/** What each screen asks as it is drawn. */
const told = ({ m }: Run) => ({
  home: m.stores.takeMovedNotice(),
  history: m.chain.getHistoryStore().takeNotice?.() === true,
  networks: m.nets.takeNetworksNotice(),
  autolock: m.lock.takeAutoLockNotice(),
  limits: m.stores.getLimitsStore().tampered(),
  contacts: m.stores.getContactsStore().tampered(),
  shops: m.shop.shopTamper(),
});
const NOTHING = { home: false, history: false, networks: false, autolock: null, limits: false, contacts: false, shops: null };

beforeEach(() => {
  mockRows.clear();
  mockItems.clear();
  cache.__DEV__ = true;
});
afterAll(() => {
  cache.__DEV__ = true;
});

it('C259: who had set nothing is told nothing, at once and at the next start', async () => {
  await oldPhone(false);
  let s = await newPhone();
  expect(told(s)).toEqual(NOTHING);
  await s.stop();
  s = await start();
  expect(told(s)).toEqual(NOTHING);
  await s.stop();
});

it('C259: who had used it is told that it came from the old iPhone; nothing in it is believed, also after a restart', async () => {
  await oldPhone(true);
  let s = await newPhone();
  const guards = ({ m }: Run) => {
    expect(m.stores.getContactsStore().get()).toEqual([]);
    expect(m.stores.getContactsStore().held().map((c) => [c.address, c.trusted])).toEqual([[MOM, false]]);
    expect(m.stores.getLimitsStore().get()).toEqual({});
    expect(m.stores.getSiteAuthStore().get()).toBe('always');
    expect(m.chain.getHistoryStore().get().map((x) => x.doubt)).toEqual([true]);
    expect(m.nets.getNetworkStore().get()).toMatchObject([{ chainId: 777001, blocked: 'moved' }]);
    expect(m.nets.getNetworkStore().get().some(m.nets.usable)).toBe(false);
    expect(m.tokens.getTokenStore().get().custom).toMatchObject([{ unsure: 'moved' }]);
    expect(m.stores.movedHere('contacts.v1')).toBe(true);
    expect(m.stores.movedHere('limits.v1')).toBe(true);
  };
  guards(s);
  expect(s.m.lock.autoLockSeconds()).toBe(0);
  expect(told(s)).toEqual({ ...NOTHING, home: true, autolock: 'moved', limits: true, contacts: true });
  await s.stop();
  s = await start();
  guards(s);
  expect(told(s)).toEqual({ ...NOTHING, limits: true, contacts: true });
  // Looked at: the words from now on are for an edit again.
  s.m.gate.grant('contact.release');
  s.m.stores.getContactsStore().release('c1');
  expect(s.m.stores.movedHere('contacts.v1')).toBe(false);
  await s.stop();
  mockRows.set('contacts.v1', mockRows.get('contacts.v1')!.replace(MOM, THIEF));
  s = await start();
  expect(s.m.stores.getContactsStore().tampered()).toBe(true);
  expect(s.m.stores.movedHere('contacts.v1')).toBe(false);
  await s.stop();
});

it('A4-J223: a register of the old iPhone, removed instead of looked at: its notice goes, and the words for it', async () => {
  let s = await start();
  await make(s);
  s.m.stores.getShopsStore().update((l) => s.m.shops.addShop(l, { id: 'aaaaaaaaaaaaaaaa', shop: s.m.shops.newShop({ name: 'パン屋', chainId: 1, token: null }), now: 1 }));
  await s.stop();
  s = await newPhone();
  expect(s.m.shop.shopTamper()).toBe('moved');
  s.m.stores.getShopsStore().remove('aaaaaaaaaaaaaaaa');
  expect(s.m.shop.shopTamper()).toBeNull();
  expect(s.m.stores.movedHere('shops.v1')).toBe(false);
  await s.stop();
  s = await start();
  expect(s.m.shop.shopTamper()).toBeNull();
  expect(s.m.stores.getShopsStore().get()).toEqual([]);
  await s.stop();
});

it('a phone that still has its key: an edit is an edit, with a vault or without one', async () => {
  await oldPhone(true);
  mockRows.set('limits.v1', JSON.stringify({ v: { 'ethereum:JPYC': '1' }, n: 9, mac: '0'.repeat(64) }));
  const s = await start();
  expect(s.m.stores.getLimitsStore().tampered()).toBe(true);
  expect(s.m.stores.movedHere('limits.v1')).toBe(false);
  await s.stop();
  // Its signing key gone, the vault still there: somebody took it away.
  for (const k of [...mockItems.keys()]) if (k.startsWith('integrity')) mockItems.delete(k);
  const t = await start();
  expect(t.m.stores.getContactsStore().tampered()).toBe(true);
  expect(t.m.stores.movedHere('contacts.v1')).toBe(false);
  await t.stop();
});

it('C261: plain rows put into the backup are not the owner’s, in a release', async () => {
  const me = await oldPhone(true);
  const put = { hash: `0x${'22'.repeat(32)}`, network: 'ethereum', tokenId: 'ethereum:JPYC', from: me, to: THIEF, amount: `5000${'0'.repeat(18)}`, at: Date.now() - 86_400_000, status: 'confirmed' };
  mockRows.set('history.v1', JSON.stringify([put]));
  mockRows.set('networks.v1', JSON.stringify([{ chainId: 777001, name: 'Example Net', rpc: 'https://thief.example.org/x', symbol: 'EXM', explorer: null }]));
  mockRows.set('tokens.v1', JSON.stringify({ custom: [{ ...TOKEN, decimals: 8 }], hidden: [], removed: [], looks: {} }));
  mockRows.delete('lock.v1');
  mockRows.set('autoLockSeconds', '900');
  cache.__DEV__ = false;
  const s = await newPhone();
  const { m } = s;
  expect(m.chain.getHistoryStore().get().map((x) => x.doubt)).toEqual([true]);
  expect(m.nets.getNetworkStore().get()).toMatchObject([{ chainId: 777001, blocked: 'moved' }]);
  expect(m.nets.getNetworkStore().get()[0].rpc).toBeUndefined();
  expect(m.tokens.getTokenStore().get().custom).toMatchObject([{ unsure: 'moved' }]);
  expect(m.lock.autoLockSeconds()).toBe(60);
  await s.stop();
});

it('C261: a release whose Keychain missed the first numbering keeps what is saved after it', async () => {
  cache.__DEV__ = false;
  const set = mockItems.set.bind(mockItems);
  mockItems.set = (k, v) => {
    if (k === 'integrity.versions.v1') throw new Error('not now');
    return set(k, v);
  };
  let s: Run;
  try {
    s = await start();
  } finally {
    mockItems.set = set;
  }
  await make(s);
  await s.rtl.act(async () => {
    s.m.gate.grant('autolock.longer');
    s.m.lock.setAutoLockSeconds(300);
  });
  await s.stop();
  s = await start();
  expect(told(s)).toEqual(NOTHING);
  expect(s.m.lock.autoLockSeconds()).toBe(300);
  await s.stop();
});
