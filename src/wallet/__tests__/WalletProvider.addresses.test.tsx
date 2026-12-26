/**
 * Audit L31 (accounts): the own address list is signed, and at every unlock each address in it is derived again
 * from the vault. An address the vault does not give is never in use, never offered, and never signed for: not
 * when the database row was edited (its signature fails), and not when it was re-signed by someone holding the
 * signing key (the derivation fails). The first start after the update signs the plain list instead of flagging it.
 * Also L33: a new install forgets the earlier install's versions and key.
 *
 * Each start is a fresh set of modules (jest.resetModules) over the same database rows and Keychain items, so the
 * test renders with the React of that start.
 * Replaced: the app database and the Keychain (maps that outlive a start), a cheap Argon2, expo-local-authentication.
 */
import { hexToBytes } from '@noble/hashes/utils.js';
import type { ReactElement } from 'react';

import { addedAtOf, type AccountsState } from '@/core/accounts/accounts';
import { sign } from '@/core/integrity/signed';

import type { useWallet as UseWallet } from '../WalletProvider';

const mockRows = new Map<string, string>();
// A new install has neither mark (audit A4-L27).
jest.mock('@/store/db/installMark', () => ({ installMarked: () => false, markInstall: () => true }));
jest.mock('../appDriver', () => ({
  appDriver: () => ({ get: (k: string) => mockRows.get(k) ?? null, set: (k: string, v: string) => void mockRows.set(k, v), delete: (k: string) => void mockRows.delete(k) }),
  driverPersists: () => true,
}));
const mockSecrets = new Map<string, string>();
/** Keychain removals that fail ('delete <item>'): a Keychain error. */
const mockRefused = new Set<string>();
/** How many more reads of a wallet's secret the phone does not answer (C254). */
const mockSilent = { left: 0 };
jest.mock('@/core/vault/secureStorage', () => ({
  secureStorage: {
    get: async (k: string) => {
      if (k.startsWith('vault.secret.') && mockSilent.left > 0) {
        mockSilent.left -= 1;
        throw Object.assign(new Error('No answer.'), { code: 'ERR_SECURESTORE_KEY_UNAVAILABLE' });
      }
      return mockSecrets.get(k) ?? null;
    },
    set: async (k: string, v: string) => void mockSecrets.set(k, v),
    delete: async (k: string) => {
      if (mockRefused.has(`delete ${k}`)) throw new Error('Not removed.');
      mockSecrets.delete(k);
    },
  },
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

type Wallet = ReturnType<typeof UseWallet>;
type Rtl = typeof import('@testing-library/react-native/pure');
type Stores = typeof import('../protectedStores');
type Start = { wallet: () => Wallet; rtl: Rtl; stores: Stores; stop: () => Promise<void> };

const PIN = '135790';
// A public development address (Hardhat/Foundry), no real funds.
const OTHER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const cache = globalThis as { __ethpayIntegrityKey?: unknown; __ethpayIntegrityVersions?: unknown };

/** A start of the app: new modules, the same rows and Keychain. Waits until it is past loading. */
async function start(): Promise<Start> {
  jest.resetModules();
  delete cache.__ethpayIntegrityKey;
  delete cache.__ethpayIntegrityVersions;
  /* eslint-disable @typescript-eslint/no-require-imports */
  const React = require('react') as typeof import('react');
  // The pure entry: the automatic cleanup cannot be registered inside a test; each start unmounts itself.
  const rtl = require('@testing-library/react-native/pure') as Rtl;
  const { WalletProvider, useWallet } = require('../WalletProvider') as typeof import('../WalletProvider');
  const stores = require('../protectedStores') as Stores;
  const { grant } = require('../authGate') as typeof import('../authGate');
  /* eslint-enable @typescript-eslint/no-require-imports */
  let current: Wallet | null = null;
  function Probe() {
    const w = useWallet();
    React.useEffect(() => {
      current = w;
    });
    return null;
  }
  const r = await rtl.render(React.createElement(WalletProvider, null, React.createElement(Probe)) as ReactElement);
  await rtl.waitFor(() => expect(current && current.status !== 'loading').toBe(true));
  grantNext = grant;
  return {
    wallet: () => current!,
    rtl,
    stores,
    async stop() {
      await stores.flushIntegrityVersions();
      await r.unmount();
    },
  };
}
let grantNext: typeof import('../authGate').grant = () => {};

/** A first run: a new phrase with two addresses, unlocked. */
async function firstRun(): Promise<void> {
  const s = await start();
  expect(s.wallet().status).toBe('new');
  await s.rtl.act(async () => {
    s.wallet().startNewWallet();
    (await s.wallet().finishSetup(PIN)).commit();
  });
  await s.rtl.waitFor(() => expect(s.wallet().status).toBe('unlocked'));
  const walletId = s.wallet().accounts.wallets[0].id;
  await s.rtl.act(async () => s.wallet().addAddress(walletId));
  await s.rtl.waitFor(() => expect(s.wallet().accounts.accounts).toHaveLength(2));
  await s.stop();
}

/** The next start, unlocked with the PIN, after the check of the addresses has run. */
async function unlocked(): Promise<Start> {
  const s = await start();
  expect(s.wallet().status).toBe('locked');
  await s.rtl.act(async () => {
    const r = await s.wallet().unlockWithPin(PIN);
    if (!r.ok) throw new Error('PIN');
    r.commit();
  });
  await s.rtl.waitFor(() => expect(s.wallet().activeStatus === 'ok' || s.wallet().activeStatus === 'bad').toBe(true));
  return s;
}

const saved = () => JSON.parse(mockRows.get('accounts.v1')!) as { v: AccountsState; n: number; mac: string };
// The key as the Keychain keeps it once the saves are numbered: `<64 hex>:n` in integrity.v2 (A2-L54).
const integrityKey = () => hexToBytes(mockSecrets.get('integrity.v2')!.slice(0, 64));

beforeEach(() => {
  mockRows.clear();
  mockSecrets.clear();
  mockRefused.clear();
});
// Each start opens the settings store again, which says once that there is no database under Jest.
const warn = console.warn;
jest.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
  if (String(args[0]).startsWith('Settings storage is unavailable')) return;
  warn(...args);
});

// Each test starts the provider afresh and derives keys: slow when many suites run at once.
jest.setTimeout(30_000);

describe('the own address list', () => {
  it('is signed, and every address is checked against the vault at unlock', async () => {
    await firstRun();
    expect(saved().n).toBeGreaterThanOrEqual(1);
    expect(typeof saved().mac).toBe('string');
    const s = await unlocked();
    expect(s.wallet().activeStatus).toBe('ok');
    expect(s.wallet().accounts.accounts.map((a) => s.wallet().addressStatus(a.id))).toEqual(['ok', 'ok']);
    expect(s.wallet().unverified).toEqual([]);
    expect(s.stores.getSignedAccountsStore().tampered()).toBe(false);
    await s.stop();
  });

  // Audit A4-I108: it was listed under the day its wallet was made.
  it('an address added later is listed under its own day', async () => {
    await firstRun();
    const s = await unlocked();
    const wallet = s.wallet().accounts.wallets[0];
    const later = wallet.createdAt + 33 * 24 * 60 * 60 * 1000;
    const clock = jest.spyOn(Date, 'now').mockReturnValue(later);
    try {
      await s.rtl.act(async () => s.wallet().addAddress(wallet.id));
    } finally {
      clock.mockRestore();
    }
    const { accounts } = s.wallet().accounts;
    expect(accounts).toHaveLength(3);
    expect(addedAtOf(s.wallet().accounts, accounts[2])).toBe(later);
    await s.stop();
  });

  it('an address edited in the database: the list fails its check, and that address is used nowhere', async () => {
    await firstRun();
    const row = mockRows.get('accounts.v1')!;
    const mine = saved().v.accounts[0].address;
    mockRows.set('accounts.v1', row.replace(mine, OTHER));

    const s = await unlocked();
    expect(s.stores.getSignedAccountsStore().tampered()).toBe(true);
    expect(s.wallet().activeStatus).toBe('bad');
    // Not in use: the receive screen, sites and the register get no address.
    expect(s.wallet().accounts.activeId).toBeNull();
    expect(s.wallet().accounts.accounts.map((a) => a.address)).not.toContain(OTHER);
    expect(s.wallet().unverified.map((a) => a.address)).toEqual([OTHER]);
    // The other address, which the vault does give, is still the owner's.
    expect(s.wallet().accounts.accounts).toHaveLength(1);
    expect(s.wallet().addressStatus(s.wallet().accounts.accounts[0].id)).toBe('ok');
    // And nothing is signed for it.
    const bad = s.wallet().unverified[0].id;
    await expect(s.wallet().withSigningKey(bad, async () => 'signed')).rejects.toThrow();
    await s.stop();
  });

  it('re-signed by someone holding the signing key: the derivation still refuses it', async () => {
    await firstRun();
    const now = saved();
    const value: AccountsState = { ...now.v, accounts: now.v.accounts.map((a, i) => (i === 0 ? { ...a, address: OTHER } : a)) };
    mockRows.set('accounts.v1', sign(integrityKey(), 'accounts.v1', value, now.n + 1));

    const s = await unlocked();
    expect(s.stores.getSignedAccountsStore().tampered()).toBe(false);
    expect(s.wallet().activeStatus).toBe('bad');
    expect(s.wallet().accounts.activeId).toBeNull();
    expect(s.wallet().unverified.map((a) => a.address)).toEqual([OTHER]);
    await expect(s.wallet().withSigningKey(s.wallet().unverified[0].id, async () => 'signed')).rejects.toThrow();
    await s.stop();
  });

  it('signed by the build before paper and cloud were both kept: no change is seen, nothing is made up, and the second backup is added and signed', async () => {
    await firstRun();
    const now = saved();
    const value = { ...now.v, wallets: now.v.wallets.map((w) => ({ ...w, backup: 'google' as const })) };
    mockRows.set('accounts.v1', sign(integrityKey(), 'accounts.v1', value, now.n));
    const s = await unlocked();
    expect(s.stores.getSignedAccountsStore().tampered()).toBe(false);
    expect(s.wallet().accounts.wallets).toEqual(value.wallets);
    expect(s.wallet().accounts.wallets[0]).not.toHaveProperty('paper');
    await s.rtl.act(async () => s.wallet().markBackedUp(value.wallets[0].id, 'paper'));
    expect(saved().v.wallets[0]).toEqual({ ...value.wallets[0], paper: true });
    await s.stop();
    const again = await unlocked();
    expect(again.stores.getSignedAccountsStore().tampered()).toBe(false);
    expect(again.wallet().activeStatus).toBe('ok');
    expect(again.wallet().accounts.wallets[0]).toMatchObject({ backup: 'google', paper: true });
    await again.stop();
  });

  it('an address that a phrase gives, but at another index, is refused too; signing checks the key against it', async () => {
    await firstRun();
    const now = saved();
    // The two addresses swap their indexes: each is still one of the owner's, but not the one its index gives.
    const value: AccountsState = { ...now.v, accounts: now.v.accounts.map((a, i) => ({ ...a, index: i === 0 ? 1 : 0 })) };
    mockRows.set('accounts.v1', sign(integrityKey(), 'accounts.v1', value, now.n + 1));
    const s = await unlocked();
    expect(s.wallet().unverified).toHaveLength(2);
    expect(s.wallet().activeStatus).toBe('bad');
    await s.stop();
  });

  it('an imported key whose listed address is not the key\'s is not added', async () => {
    await firstRun();
    const s = await unlocked();
    grantNext('wallet.add');
    // A public development key (Hardhat/Foundry account 2), listed with another address.
    const key = '5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a';
    await expect(s.wallet().addWallet({ kind: 'privateKey', hex: key, address: OTHER })).rejects.toThrow();
    expect(s.wallet().accounts.accounts).toHaveLength(2);
    await s.stop();
  });
});

describe('a secret the phone does not hand out (C254)', () => {
  const unlock = (s: Start) =>
    s.rtl.act(async () => {
      const r = await s.wallet().unlockWithPin(PIN);
      if (!r.ok) throw new Error('PIN');
      r.commit();
    });
  afterEach(() => void (mockSilent.left = 0));

  it('once: it is asked for again, and nothing is said of a changed address', async () => {
    await firstRun();
    const s = await start();
    mockSilent.left = 1;
    await unlock(s);
    expect(mockSilent.left).toBe(0);
    expect(s.wallet().activeStatus).toBe('checking');
    expect(s.wallet().unverified).toEqual([]);
    await s.rtl.waitFor(() => expect(s.wallet().activeStatus).toBe('ok'), { timeout: 3000 });
    await s.stop();
  });

  it('each time: it is "unread", not "bad"; the address stays in its list and is not handed out; the next unlock asks anew', async () => {
    await firstRun();
    const s = await start();
    mockSilent.left = Infinity;
    await unlock(s);
    await s.rtl.waitFor(() => expect(s.wallet().activeStatus).toBe('unread'), { timeout: 8000 });
    const w = s.wallet();
    expect(w.unverified).toEqual([]);
    expect(w.accounts.activeId).toBe(saved().v.activeId);
    expect(w.addressStatus(w.accounts.activeId!)).toBe('unread');
    mockSilent.left = 0;
    await s.rtl.act(async () => s.wallet().lock());
    await unlock(s);
    await s.rtl.waitFor(() => expect(s.wallet().activeStatus).toBe('ok'));
    await s.stop();
  }, 20_000);

  it('a lock ends the asking', async () => {
    await firstRun();
    const s = await start();
    mockSilent.left = 100;
    await unlock(s);
    await s.rtl.act(async () => s.wallet().lock());
    const { left } = mockSilent;
    await new Promise((r) => setTimeout(r, 600));
    expect(mockSilent.left).toBe(left);
    await s.stop();
  });

  it('an entry with the wrong index whose address the phrase does give: put right with the same address, its site stays', async () => {
    await firstRun();
    const row = saved();
    const [first, second] = row.v.accounts;
    // At the second one's index: the first free one, 0, gives its own address again.
    mockRows.set('accounts.v1', sign(integrityKey(), 'accounts.v1', { ...row.v, accounts: [{ ...first, index: 1 }, second], activeId: first.id }, row.n + 1));
    const s = await unlocked();
    expect(s.wallet().unverified.map((x) => x.id)).toEqual([first.id]);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const { getSitesStore } = require('../browserState') as typeof import('../browserState');
    getSitesStore().update(() => [{ origin: 'https://app.example', address: first.address, at: 1 }] as never);
    grantNext('account.repair');
    await s.rtl.act(async () => void (await s.wallet().repairAccount(first.id)));
    expect(s.wallet().accounts.accounts.find((a) => a.id === first.id)).toMatchObject({ address: first.address, index: 0 });
    expect(getSitesStore().get()).toHaveLength(1);
    await s.stop();
  });
});

describe('the first start after the update', () => {
  it('signs the plain list instead of flagging it; that plain list put back later is a change', async () => {
    await firstRun();
    // As the version before saved it: plain JSON, and no versions in the Keychain.
    const plain = JSON.stringify(saved().v);
    mockRows.set('accounts.v1', plain);
    mockSecrets.delete('integrity.versions.v1');
    // Without the lists this build numbers at every start (D134): that version had them plain, or not at all.
    for (const label of ['history.v1', 'networks.v1', 'lock.v1', 'tokens.v1']) mockRows.delete(label);
    // And the key as it kept it: in integrity.v1, without the mark that the saves are numbered (A2-L54).
    mockSecrets.set('integrity.v1', mockSecrets.get('integrity.v2')!.slice(0, 64));
    mockSecrets.delete('integrity.v2');

    const s = await unlocked();
    expect(s.stores.getSignedAccountsStore().tampered()).toBe(false);
    expect(s.wallet().activeStatus).toBe('ok');
    expect(saved().n).toBe(1);
    await s.stop();

    mockRows.set('accounts.v1', plain);
    const again = await unlocked();
    expect(again.stores.getSignedAccountsStore().tampered()).toBe(true);
    // Its addresses are still the vault's own, so they are still used.
    expect(again.wallet().activeStatus).toBe('ok');
    await again.stop();
  });
});

describe('a new install (L33)', () => {
  it('forgets the versions and the key an earlier install left in the Keychain', async () => {
    await firstRun();
    const s1 = await unlocked();
    s1.stores.getSiteAuthStore().update(() => 'never');
    await s1.stop();
    const oldKey = mockSecrets.get('integrity.v2');
    expect(JSON.parse(mockSecrets.get('integrity.versions.v1')!)['siteAuth.v1']).toBe(1);

    // iOS: removed and put back. The database is new; the Keychain stays.
    mockRows.clear();
    const s = await start();
    expect(s.wallet().status).toBe('new');
    expect(s.stores.getSiteAuthStore().tampered()).toBe(false);
    expect(s.stores.getSignedAccountsStore().tampered()).toBe(false);
    expect(mockSecrets.get('integrity.v2')).not.toBe(oldKey);
    // Only what this start numbered: the history, the added networks, the auto-lock time and the token list, at every start (D134, A4-L30).
    expect(JSON.parse(mockSecrets.get('integrity.versions.v1')!)).toEqual({ 'history.v1': 1, 'networks.v1': 1, 'lock.v1': 1, 'tokens.v1': 1 });
    await s.stop();
  });

  // A2-L54, round 6: the removal of the earlier install's marked key fails (a Keychain error), at reconcile and again
  // when that start tries it again. Before, the new wallet found that mark without versions and took every signed
  // setting as changed, at that start and the next.
  it('a removal that fails (the marked key): the new wallet is not flagged, then or at the next start, and integrity.v2 holds its new key', async () => {
    await firstRun();
    const s1 = await unlocked();
    s1.stores.getSiteAuthStore().update(() => 'never');
    await s1.stop();
    const oldKey = mockSecrets.get('integrity.v2');

    mockRows.clear();
    mockRefused.add('delete integrity.v2');
    const flags = (st: Stores) => [st.getSiteAuthStore(), st.getLimitsStore(), st.getContactsStore(), st.getSignedAccountsStore()].map((x) => x.tampered());
    const s = await start();
    expect(s.wallet().status).toBe('new');
    expect(flags(s.stores)).toEqual([false, false, false, false]);
    await s.rtl.act(async () => {
      s.wallet().startNewWallet();
      (await s.wallet().finishSetup(PIN)).commit();
    });
    await s.rtl.waitFor(() => expect(s.wallet().status).toBe('unlocked'));
    await s.stop();
    mockRefused.clear();
    expect(mockSecrets.get('integrity.v2')).toMatch(/^[0-9a-f]{64}:n$/);
    expect(mockSecrets.get('integrity.v2')).not.toBe(oldKey);

    const again = await unlocked();
    expect(flags(again.stores)).toEqual([false, false, false, false]);
    expect(again.wallet().activeStatus).toBe('ok');
    await again.stop();
  });
});

/**
 * Audit R2-L8: このアドレスを使うのをやめる. It asks for the PIN, takes the address out of the list, erases a key or
 * phrase left with no address, disconnects the sites it was given to, keeps one address the vault gives, and is
 * told after the next unlock.
 */
describe('stopping to use an address', () => {
  const secrets = () => [...mockSecrets.keys()].filter((k) => k.startsWith('vault.secret.'));
  // A public development key and its address (Hardhat/Foundry account 2), no real funds.
  const KEY2 = '5de4111afa1a4b94908f83103eb1f1706367c2e68ca870fc3fb9a804cdab365a';
  const ADDRESS2 = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';

  it('needs the PIN; the phrase stays while it has another; the address in use moves on; its sites are disconnected', async () => {
    await firstRun();
    const s = await unlocked();
    /* eslint-disable @typescript-eslint/no-require-imports */
    const { getSitesStore } = require('../browserState') as typeof import('../browserState');
    const { activeNotice } = require('../activeNotice') as typeof import('../activeNotice');
    /* eslint-enable @typescript-eslint/no-require-imports */
    const [first, second] = s.wallet().accounts.accounts;
    expect(s.wallet().accounts.activeId).toBe(first.id);
    getSitesStore().update(() => [
      { origin: 'https://a.example', address: first.address, at: 1 },
      { origin: 'https://b.example', address: second.address, at: 2 },
    ]);
    await expect(s.wallet().removeAccount(first.id)).rejects.toThrow('Needs authorize');
    expect(s.wallet().accounts.accounts).toHaveLength(2);

    grantNext('account.remove');
    await s.rtl.act(async () => s.wallet().removeAccount(first.id));
    expect(s.wallet().accounts.accounts.map((a) => a.id)).toEqual([second.id]);
    expect(s.wallet().accounts.activeId).toBe(second.id);
    expect(s.wallet().accounts.wallets).toHaveLength(1);
    expect(secrets()).toHaveLength(1);
    expect(getSitesStore().get().map((x) => x.origin)).toEqual(['https://b.example']);
    expect(activeNotice.changes().map((c) => [c.kind, c.address])).toEqual([
      ['removed', first.address],
      ['active', second.address],
    ]);
    await s.stop();
  });

  it('erases an imported key left with no address; the last address the vault gives stays', async () => {
    await firstRun();
    const s = await unlocked();
    grantNext('wallet.add');
    await s.rtl.act(async () => s.wallet().addWallet({ kind: 'privateKey', hex: KEY2, address: ADDRESS2 }));
    const imported = s.wallet().accounts.accounts.find((a) => a.address === ADDRESS2)!;
    await s.rtl.waitFor(() => expect(s.wallet().addressStatus(imported.id)).toBe('ok'));
    expect(secrets()).toHaveLength(2);

    grantNext('account.remove');
    await s.rtl.act(async () => s.wallet().removeAccount(imported.id));
    expect(s.wallet().accounts.wallets).toHaveLength(1);
    expect(secrets()).toHaveLength(1);

    const [a, b] = s.wallet().accounts.accounts;
    grantNext('account.remove');
    await s.rtl.act(async () => s.wallet().removeAccount(b.id));
    grantNext('account.remove');
    await expect(s.wallet().removeAccount(a.id)).rejects.toThrow('The last address stays.');
    expect(s.wallet().accounts.accounts.map((x) => x.id)).toEqual([a.id]);
    expect(secrets()).toHaveLength(1);
    await s.stop();
  });

  it('a key that could not be erased goes at the next unlock; a secret nobody asked to erase never does (C304)', async () => {
    await firstRun();
    let s = await unlocked();
    grantNext('wallet.add');
    await s.rtl.act(async () => s.wallet().addWallet({ kind: 'privateKey', hex: KEY2, address: ADDRESS2 }));
    const imported = s.wallet().accounts.accounts.find((a) => a.address === ADDRESS2)!;
    // In the vault, and in no list.
    mockSecrets.set('vault.secret.unlisted', 'x');
    const meta = JSON.parse(mockSecrets.get('vault.meta')!) as { ids: string[] };
    mockSecrets.set('vault.meta', JSON.stringify({ ...meta, ids: [...meta.ids, 'unlisted'] }));

    mockRefused.add(`delete vault.secret.${imported.walletId}`);
    grantNext('account.remove');
    await s.rtl.act(async () => s.wallet().removeAccount(imported.id));
    expect(s.wallet().accounts.wallets).toHaveLength(1);
    expect(secrets()).toHaveLength(3);
    await s.stop();
    mockRefused.clear();

    // A list changed outside the app has no say in what is erased.
    const row = mockRows.get('accounts.v1')!;
    expect(saved().v.erase).toEqual([imported.walletId]);
    mockRows.set('accounts.v1', JSON.stringify({ ...saved(), v: { ...saved().v, erase: ['unlisted', imported.walletId] } }));
    s = await unlocked();
    await s.rtl.act(async () => void (await new Promise((r) => setTimeout(r, 20))));
    expect(secrets()).toHaveLength(3);
    await s.stop();

    mockRows.set('accounts.v1', row);
    s = await unlocked();
    await s.rtl.waitFor(() => expect(secrets()).toHaveLength(2));
    expect(secrets()).toContain('vault.secret.unlisted');
    expect(secrets()).not.toContain(`vault.secret.${imported.walletId}`);
    expect(saved().v.erase).toBeUndefined();
    await s.stop();
  });
});

describe('the same words in two cards (C293, C338)', () => {
  // Public dev phrase; its first and second address, no real funds.
  const PHRASE = 'test test test test test test test test test test test junk';
  const FIRST = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';

  it('＋ passes over the numbers that another card has, words or key; the phrase is known to be in the other card', async () => {
    await firstRun();
    const s = await unlocked();
    const add = async (index: number, address: string) => {
      grantNext('wallet.add');
      await s.rtl.act(async () => s.wallet().addWallet({ kind: 'mnemonic', words: PHRASE, backup: 'imported', picks: [{ index, address }] }));
      return s.wallet().accounts.wallets.at(-1)!.id;
    };
    const one = await add(0, FIRST);
    const two = await add(1, OTHER);
    const numbers = (walletId: string) => s.wallet().accounts.accounts.filter((a) => a.walletId === walletId).map((a) => a.index);
    await s.rtl.act(async () => s.wallet().addAddress(one));
    expect(numbers(one)).toEqual([0, 2]);
    await s.rtl.act(async () => s.wallet().addAddress(two));
    expect(numbers(two)).toEqual([1, 3]);

    const made = s.wallet().accounts.wallets[0].id;
    await expect(s.wallet().phraseElsewhere(one)).resolves.toBe(true);
    await expect(s.wallet().phraseElsewhere(made)).resolves.toBe(false);
    await s.stop();
  });
});

describe('putting right an address that failed its check (L31)', () => {
  const secrets = () => [...mockSecrets.keys()].filter((k) => k.startsWith('vault.secret.'));

  it('needs the PIN, makes the address again from the phrase at its index, and disconnects the planted one', async () => {
    await firstRun();
    const mine = saved().v.accounts[0].address;
    mockRows.set('accounts.v1', mockRows.get('accounts.v1')!.replace(mine, OTHER));
    const s = await unlocked();
    /* eslint-disable-next-line @typescript-eslint/no-require-imports */
    const { getSitesStore } = require('../browserState') as typeof import('../browserState');
    getSitesStore().update(() => [{ origin: 'https://a.example', address: OTHER, at: 1 }]);
    const bad = s.wallet().unverified[0];
    expect(bad.address).toBe(OTHER);

    await expect(s.wallet().repairAccount(bad.id)).rejects.toThrow('Needs authorize');
    grantNext('account.repair');
    let outcome = '';
    await s.rtl.act(async () => {
      outcome = await s.wallet().repairAccount(bad.id);
    });
    expect(outcome).toBe('fixed');
    await s.rtl.waitFor(() => expect(s.wallet().addressStatus(bad.id)).toBe('ok'));
    expect(s.wallet().unverified).toEqual([]);
    expect(s.wallet().accounts.accounts.find((a) => a.id === bad.id)?.address).toBe(mine);
    expect(s.wallet().accounts.activeId).toBe(bad.id);
    expect(getSitesStore().get()).toEqual([]);
    expect(secrets()).toHaveLength(1);
    await s.stop();
  });

  it('only an address that failed its check can be put right', async () => {
    await firstRun();
    const s = await unlocked();
    grantNext('account.repair');
    await expect(s.wallet().repairAccount(s.wallet().accounts.accounts[0].id)).rejects.toThrow('failed its check');
    await s.stop();
  });
});
