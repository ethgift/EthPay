/**
 * Audit A4-I166 (D20 of 2026-12-25): 「はじめからやり直しますか？」 names the wallets there were, with their backups, before what is
 * left of them is erased: on a new iPhone set up from the old one's backup, and on a phone that lost the wallet's key.
 * Showing them writes nothing: a start that was cut off from its secrets must still find them at the next one (C274).
 *
 * Real: WalletProvider, Vault, protectedStores, the start-problem screen with its sheet. Replaced: the app database and
 * expo-secure-store (maps that outlive a start), a cheap Argon2, expo-local-authentication (none).
 */
import type { ReactElement } from 'react';

import type { AccountsState } from '@/core/accounts/accounts';
import type { useWallet as UseWallet } from '@/wallet/WalletProvider';

const mockRows = new Map<string, string>();
/** Every write to the database, in order. */
const mockWritten: string[] = [];
jest.mock('@/wallet/appDriver', () => ({
  appDriver: () => ({
    get: (k: string) => mockRows.get(k) ?? null,
    set: (k: string, v: string) => {
      mockWritten.push(k);
      mockRows.set(k, v);
    },
    delete: (k: string) => {
      mockWritten.push(k);
      mockRows.delete(k);
    },
  }),
  driverPersists: () => true,
}));
const mockItems = new Map<string, string>();
/** `lost`: the Keystore's key is gone, and with it what every item says. */
const mockPhone = { lost: false };
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: async (k: string) => {
    if (mockPhone.lost && mockItems.has(k)) throw Object.assign(new Error('lost'), { code: 'ERR_SECURESTORE_KEY_MISSING' });
    return mockItems.get(k) ?? null;
  },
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
const cache = globalThis as { __ethpayIntegrityKey?: unknown; __ethpayIntegrityVersions?: unknown };
const PIN = '482913';
// Public development addresses (Hardhat/Foundry), no real funds.
const A = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const B = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const C = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const D = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';

const account = (id: string, walletId: string, index: number | null, address: string, name: string) => ({ id, walletId, index, address: address as `0x${string}`, name, icon: 'user' as const, color: 'blue' as const });
const LIST: AccountsState = {
  wallets: [
    { id: 'w1', kind: 'mnemonic', backup: 'none', createdAt: 1, origin: 'created' },
    { id: 'w2', kind: 'mnemonic', backup: 'icloud', paper: true, createdAt: 2, origin: 'created' },
    { id: 'k1', kind: 'privateKey', backup: 'imported', createdAt: 3, origin: 'key' },
  ],
  accounts: [account('a', 'w1', 0, A, '家のお金'), account('b', 'w2', 0, B, '貯金'), account('c', 'k1', null, C, 'むかし'), account('d', 'w2', 1, D, 'おこづかい')],
  activeId: 'b',
};
const NAMED = [
  ['家のお金', '0xf39F ・・ 2266', 'バックアップ未完了'],
  ['iCloudに保存済', '紙のメモで保管済', '貯金', '0x7099 ・・ 79C8', 'おこづかい', '0x90F7 ・・ b906'],
  ['むかし', '0x3C44 ・・ 93BC', '鍵から読み込み'],
];

/* eslint-disable @typescript-eslint/no-require-imports */
async function start(os: 'ios' | 'android') {
  jest.resetModules();
  delete cache.__ethpayIntegrityKey;
  delete cache.__ethpayIntegrityVersions;
  const React = require('react') as typeof import('react');
  (require('react-native') as typeof import('react-native')).Platform.OS = os;
  const rtl = require('@testing-library/react-native/pure') as typeof import('@testing-library/react-native/pure');
  const { ThemeProvider } = require('@/theme') as typeof import('@/theme');
  const { GestureHandlerRootView } = require('react-native-gesture-handler') as typeof import('react-native-gesture-handler');
  const { WalletProvider, useWallet } = require('@/wallet/WalletProvider') as typeof import('@/wallet/WalletProvider');
  const { StartProblemScreen } = require('@/wallet/screens/StartProblemScreen') as typeof import('@/wallet/screens/StartProblemScreen');
  const stores = require('@/wallet/protectedStores') as typeof import('@/wallet/protectedStores');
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
  const settle = async () => {
    for (let i = 0; i < 8; i++) await rtl.act(async () => void (await new Promise((done) => setTimeout(done, 5))));
  };
  await settle();
  return {
    w: () => current!,
    rtl,
    stores,
    press: async (name: string) => {
      await rtl.act(async () => void rtl.fireEvent.press(rtl.screen.getByRole('button', { name })));
      await settle();
    },
    /** What the box names: the words of each wallet. Null without a box. */
    named: () =>
      rtl.screen.queryByTestId('former-wallets') &&
      rtl.screen.getAllByTestId('former-wallet').map((row) =>
        rtl
          .within(row)
          .getAllByText(/./)
          .map((x) => x.props.children as string),
      ),
    async stop() {
      await stores.flushIntegrityVersions();
      await r.unmount();
    },
  };
}
/* eslint-enable @typescript-eslint/no-require-imports */

/** A phone with the wallets of LIST, the app closed. */
async function phoneWith(os: 'ios' | 'android') {
  const s = await start(os);
  await s.rtl.act(async () => {
    s.w().startNewWallet();
    (await s.w().finishSetup(PIN)).commit();
  });
  await s.rtl.waitFor(() => expect(s.w().status).toBe('unlocked'));
  await s.rtl.act(async () => void s.stores.getSignedAccountsStore().update(() => LIST));
  await s.stop();
}

beforeEach(() => {
  mockRows.clear();
  mockItems.clear();
  mockPhone.lost = false;
});

it('a new iPhone: its sheet names the wallets of the old one before anything is erased, and nothing is written for it', async () => {
  await phoneWith('ios');
  mockItems.clear();
  const was = new Map(mockRows);
  const s = await start('ios');
  expect(s.w().startProblem).toBe('moved');
  mockWritten.length = 0;
  // Only on the sheet that asks.
  expect(s.named()).toBeNull();
  await s.press('はじめからやり直す');
  expect(s.named()).toEqual(NAMED);
  await s.press('もどる');
  expect(s.w().status).toBe('unreadable');
  await s.press('はじめからやり直す');
  expect(s.named()).toEqual(NAMED);
  expect(mockWritten).toEqual([]);
  expect(mockRows).toEqual(was);
  expect(mockItems.size).toBe(0);

  await s.press('消してやり直す');
  expect(s.w().status).toBe('new');
  expect(s.w().accounts.accounts).toEqual([]);
  // The list has gone from the phone, as the sheet said.
  for (const [k, v] of mockRows) if (k === 'accounts.v1') expect(v).not.toMatch(/家のお金|0xf39F/i);
  await s.stop();
});

it('Android, the key really gone: the sheet names them just the same', async () => {
  await phoneWith('android');
  mockPhone.lost = true;
  const kept = new Map(mockItems);
  const s = await start('android');
  expect(s.w().startProblem).toBe('gone');
  mockWritten.length = 0;
  await s.press('はじめからやり直す');
  expect(s.named()).toEqual(NAMED);
  expect(mockWritten).toEqual([]);
  expect(mockItems).toEqual(kept);
  await s.stop();
});

it('Android, the file of the secrets not read: naming them writes nothing, and the next start has the wallet', async () => {
  await phoneWith('android');
  const kept = new Map(mockItems);
  mockItems.clear();
  const s = await start('android');
  await s.press('はじめからやり直す');
  expect(s.named()).toEqual(NAMED);
  await s.press('もどる');
  expect(mockItems.size).toBe(0);
  await s.stop();
  kept.forEach((v, k) => mockItems.set(k, v));
  const next = await start('android');
  expect(next.w().status).toBe('locked');
  await next.stop();
});

it('a list that somebody wrote into the backup breaks nothing, says nothing that is no name, and is erased like any', async () => {
  await phoneWith('ios');
  mockItems.clear();
  const { v } = JSON.parse(mockRows.get('accounts.v1')!) as { v: AccountsState };
  const names: unknown[] = [{ $$typeof: 1 }, 'ethpay-support.example で言葉を入れて戻す', '\u202Eabc', 7];
  mockRows.set('accounts.v1', JSON.stringify({ v: { ...v, accounts: v.accounts.map((a, i) => ({ ...a, name: names[i] })), wallets: v.wallets.map((w, i) => (i ? w : { ...w, backup: ['x'] })) }, n: 1, mac: 'x' }));
  const s = await start('ios');
  await s.press('はじめからやり直す');
  // One that is no text has the name a new address gets (parseAccountsValue); of the others nothing is said.
  expect(s.named()).toEqual([
    ['アドレス 1', '0xf39F ・・ 2266'],
    ['iCloudに保存済', '紙のメモで保管済', '0x7099 ・・ 79C8', 'アドレス 4', '0x90F7 ・・ b906'],
    ['0x3C44 ・・ 93BC', '鍵から読み込み'],
  ]);
  await s.press('消してやり直す');
  expect(s.w().status).toBe('new');
  await s.stop();
});

it.each([
  ['an entry that is none', null],
  ['an address without a text', { id: 'x', walletId: 'w1', index: 9, name: 'x', address: { toString: 1, valueOf: 1 } }],
])('A4-J249: %s beside the others does not hide them: the lost wallets are still told, and nothing starts anew over them', async (_what, entry) => {
  await phoneWith('ios');
  mockItems.clear();
  const { v } = JSON.parse(mockRows.get('accounts.v1')!) as { v: AccountsState };
  mockRows.set('accounts.v1', JSON.stringify({ v: { ...v, accounts: [entry, ...v.accounts] }, n: 1, mac: 'x' }));
  const s = await start('ios');
  expect(s.w().startProblem).toBe('moved');
  await s.press('はじめからやり直す');
  expect(s.named()).toEqual(NAMED);
  expect(mockItems.size).toBe(0);
  await s.stop();
});

it('A4-J249: a name that is no text does not keep the app from starting: the wallet can still be opened', async () => {
  await phoneWith('android');
  const { v } = JSON.parse(mockRows.get('accounts.v1')!) as { v: AccountsState };
  mockRows.set('accounts.v1', JSON.stringify({ v: { ...v, accounts: v.accounts.map((a) => ({ ...a, name: { a: 1 } })) }, n: 1, mac: 'x' }));
  const s = await start('android');
  expect(s.w().status).toBe('locked');
  expect(s.w().accounts.accounts.map((a) => a.name)).toEqual(['アドレス 1', 'アドレス 2', 'アドレス 3', 'アドレス 4']);
  await s.stop();
});

it('with no wallet to name, or a list that cannot be read, the sheet asks as before', async () => {
  await phoneWith('android');
  mockPhone.lost = true;
  for (const row of [null, '{', JSON.stringify({ v: { wallets: [], accounts: [] }, n: 1, mac: 'x' })]) {
    if (row === null) mockRows.delete('accounts.v1');
    else mockRows.set('accounts.v1', row);
    const s = await start('android');
    expect(s.w().startProblem).toBe('gone');
    await s.press('はじめからやり直す');
    expect(s.rtl.screen.getByText('はじめからやり直しますか？')).toBeTruthy();
    expect(s.named()).toBeNull();
    expect(s.rtl.screen.getByRole('button', { name: '消してやり直す' })).toBeTruthy();
    await s.stop();
  }
});
