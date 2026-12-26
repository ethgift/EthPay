/**
 * Audit A4, C307: an older copy of the app's data put back over a newer vault. A phrase made after the copy is in the
 * vault and in no list, and no screen said so: an owner who thought it lost and removed the app lost it. It is found
 * after the unlock, said, and put back into the list with its address; nothing is erased.
 *
 * Real: WalletProvider, Vault, the signed stores. Replaced: the app database and the Keychain (maps that outlive a start),
 * a cheap Argon2, expo-local-authentication.
 */
import type { ReactElement } from 'react';

import type { useWallet as UseWallet } from '../WalletProvider';

const mockRows = new Map<string, string>();
jest.mock('@/store/db/installMark', () => ({ installMarked: () => false, markInstall: () => true }));
jest.mock('../appDriver', () => ({
  appDriver: () => ({ get: (k: string) => mockRows.get(k) ?? null, set: (k: string, v: string) => void mockRows.set(k, v), delete: (k: string) => void mockRows.delete(k) }),
  driverPersists: () => true,
}));
const mockSecrets = new Map<string, string>();
/** The secrets the phone does not hand out now (their names). */
const mockUnread = new Set<string>();
jest.mock('@/core/vault/secureStorage', () => ({
  secureStorage: {
    get: async (k: string) => {
      if (mockUnread.has(k)) throw new Error('The key store does not answer.');
      return mockSecrets.get(k) ?? null;
    },
    set: async (k: string, v: string) => void mockSecrets.set(k, v),
    delete: async (k: string) => void mockSecrets.delete(k),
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
jest.spyOn(console, 'warn').mockImplementation(() => {});
jest.setTimeout(30_000);

type Wallet = ReturnType<typeof UseWallet>;
const cache = globalThis as { __ethpayIntegrityKey?: unknown; __ethpayIntegrityVersions?: unknown };
const PIN = '135790';
// A public development key (Hardhat/Foundry), no real funds.
const KEY2 = '5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a';
const ADDRESS2 = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

/* eslint-disable @typescript-eslint/no-require-imports */
async function start() {
  jest.resetModules();
  delete cache.__ethpayIntegrityKey;
  delete cache.__ethpayIntegrityVersions;
  const React = require('react') as typeof import('react');
  const rtl = require('@testing-library/react-native/pure') as typeof import('@testing-library/react-native/pure');
  const { WalletProvider, useWallet } = require('../WalletProvider') as typeof import('../WalletProvider');
  const { grant } = require('../authGate') as typeof import('../authGate');
  const stores = require('../protectedStores') as typeof import('../protectedStores');
  let current: Wallet | null = null;
  function Probe() {
    const w = useWallet();
    React.useEffect(() => {
      current = w;
    });
    return null;
  }
  const r = await rtl.render((<WalletProvider>{React.createElement(Probe)}</WalletProvider>) as ReactElement);
  await rtl.waitFor(() => expect(current && current.status !== 'loading').toBe(true));
  const w = () => current!;
  return {
    w,
    rtl,
    grant,
    async open() {
      await rtl.act(async () => {
        const u = await w().unlockWithPin(PIN);
        if (!u.ok) throw new Error('PIN');
        u.commit();
      });
      await rtl.act(async () => void (await new Promise((done) => setTimeout(done, 50))));
    },
    async stop() {
      await stores.flushIntegrityVersions();
      await r.unmount();
    },
  };
}
/* eslint-enable @typescript-eslint/no-require-imports */

const secrets = () => [...mockSecrets.keys()].filter((k) => k.startsWith('vault.secret.')).sort();

it('a phrase and a key made after the copy: said after the unlock, put back with the PIN, and nothing is erased', async () => {
  let s = await start();
  await s.rtl.act(async () => {
    s.w().startNewWallet();
    (await s.w().finishSetup(PIN)).commit();
  });
  await s.rtl.waitFor(() => expect(s.w().status).toBe('unlocked'));
  expect(s.w().unlisted).toBe(0);
  await s.stop();
  const copy = new Map(mockRows);

  s = await start();
  await s.open();
  expect(s.w().unlisted).toBe(0);
  s.grant('wallet.add');
  await s.rtl.act(async () => s.w().createAnotherWallet());
  s.grant('wallet.add');
  await s.rtl.act(async () => s.w().addWallet({ kind: 'privateKey', hex: KEY2, address: ADDRESS2 }));
  const all = s.w().accounts.accounts.map((a) => a.address);
  const active = s.w().accounts.accounts[0].address;
  const kept = secrets();
  expect(all).toHaveLength(3);
  await s.stop();

  mockRows.clear();
  copy.forEach((v, k) => mockRows.set(k, v));
  s = await start();
  await s.open();
  expect(s.w().accounts.accounts).toHaveLength(1);
  expect(s.w().unlisted).toBe(2);
  await expect(s.w().listAgain()).rejects.toThrow('Needs authorize');
  s.grant('wallet.add');
  await s.rtl.act(async () => s.w().listAgain());
  expect(s.w().accounts.accounts.map((a) => a.address)).toEqual(all);
  expect(s.w().accounts.accounts.find((a) => a.id === s.w().accounts.activeId)?.address).toBe(active);
  // Not known to be backed up: asked for. Nor where the words came from: never said to be made here (J43).
  expect(s.w().accounts.wallets.map((w) => w.backup)).toEqual(['none', 'none', 'imported']);
  expect(s.w().accounts.wallets.map((w) => w.origin)).toEqual(['created', 'words', 'key']);
  expect(s.w().unlisted).toBe(0);
  expect(secrets()).toEqual(kept);
  await s.stop();

  s = await start();
  await s.open();
  expect(s.w().unlisted).toBe(0);
  expect(s.w().accounts.accounts).toHaveLength(3);
  // Removed with 「使うのをやめる」: gone from both, and not said.
  s.grant('account.remove');
  await s.rtl.act(async () => s.w().removeAccount(s.w().accounts.accounts[2].id));
  await s.stop();
  s = await start();
  await s.open();
  expect(s.w().unlisted).toBe(0);
  await s.stop();
});

it('J42: one of them added by hand meanwhile: the notice counts the other, and that one is still put back', async () => {
  mockRows.clear();
  mockSecrets.clear();
  let s = await start();
  await s.rtl.act(async () => {
    s.w().startNewWallet();
    (await s.w().finishSetup(PIN)).commit();
  });
  await s.rtl.waitFor(() => expect(s.w().status).toBe('unlocked'));
  await s.stop();
  const copy = new Map(mockRows);
  s = await start();
  await s.open();
  s.grant('wallet.add');
  await s.rtl.act(async () => s.w().createAnotherWallet());
  s.grant('wallet.add');
  await s.rtl.act(async () => s.w().addWallet({ kind: 'privateKey', hex: KEY2, address: ADDRESS2 }));
  const all = s.w().accounts.accounts.map((x) => x.address);
  await s.stop();

  mockRows.clear();
  copy.forEach((v, k) => mockRows.set(k, v));
  s = await start();
  await s.open();
  expect(s.w().unlisted).toBe(2);
  s.grant('wallet.add');
  await s.rtl.act(async () => s.w().addWallet({ kind: 'privateKey', hex: KEY2, address: ADDRESS2 }));
  await s.rtl.waitFor(() => expect(s.w().unlisted).toBe(1));
  s.grant('wallet.add');
  await s.rtl.act(async () => s.w().listAgain());
  expect(s.w().unlisted).toBe(0);
  expect(s.w().accounts.accounts.map((x) => x.address).sort()).toEqual([...all].sort());
  await s.stop();
});

it('J55: one that cannot be read when they are put back: the others are, it is no success, and the notice stays until it is', async () => {
  mockRows.clear();
  mockSecrets.clear();
  let s = await start();
  await s.rtl.act(async () => {
    s.w().startNewWallet();
    (await s.w().finishSetup(PIN)).commit();
  });
  await s.rtl.waitFor(() => expect(s.w().status).toBe('unlocked'));
  await s.stop();
  const copy = new Map(mockRows);
  const listed = secrets();
  s = await start();
  await s.open();
  s.grant('wallet.add');
  await s.rtl.act(async () => s.w().createAnotherWallet());
  s.grant('wallet.add');
  await s.rtl.act(async () => s.w().addWallet({ kind: 'privateKey', hex: KEY2, address: ADDRESS2 }));
  const all = s.w().accounts.accounts.map((x) => x.address);
  await s.stop();
  const away = secrets().filter((k) => !listed.includes(k));
  expect(away).toHaveLength(2);

  mockRows.clear();
  copy.forEach((v, k) => mockRows.set(k, v));
  s = await start();
  await s.open();
  expect(s.w().unlisted).toBe(2);
  const again = async () => {
    s.grant('wallet.add');
    let failed = false;
    await s.rtl.act(async () => s.w().listAgain().catch(() => void (failed = true)));
    return failed;
  };
  // None of the two is handed out.
  away.forEach((k) => mockUnread.add(k));
  expect(await again()).toBe(true);
  expect(s.w().unlisted).toBe(2);
  expect(s.w().accounts.accounts).toHaveLength(1);
  // Looked for again after another wallet was added: what could not be read is still said.
  s.grant('wallet.add');
  await s.rtl.act(async () => s.w().createAnotherWallet());
  await s.rtl.act(async () => void (await new Promise((done) => setTimeout(done, 50))));
  expect(s.w().unlisted).toBe(2);
  // One of them is.
  mockUnread.delete(away[0]);
  expect(await again()).toBe(true);
  expect(s.w().unlisted).toBeGreaterThan(0);
  expect(s.w().accounts.accounts).toHaveLength(3);
  // Both.
  mockUnread.clear();
  expect(await again()).toBe(false);
  expect(s.w().unlisted).toBe(0);
  expect(s.w().accounts.accounts.map((x) => x.address)).toEqual(expect.arrayContaining(all));
  await s.stop();
});
