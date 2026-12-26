/**
 * Audit A4: what a full phone, or starting over, leaves behind.
 * - C389: the first setup failed at the wallet's secret, and so did taking the vault away again: trying again in the
 *   same run found "a wallet already exists", and the next start opened a wallet with nothing in it.
 * - C390: a key that could not be saved stayed in Android's memory of the file, was saved with the next thing, and
 *   「使うのをやめる」 later removed only the second copy.
 * - C391: the wallet was saved, but not its fingerprint nor the setting: 「保存できません」, and no way on.
 * - C392: 「はじめからやり直す」 kept the connected sites and what had changed in the wallet before.
 *
 * Real: WalletProvider, Vault, the signed stores, the lists of sites and of changes. Replaced: the app database (rows
 * that outlive a start), secure storage -> SharedPreferences as AOSP has it under the patched module (memory first, kept
 * when the write fails, saved whole by the next write that succeeds; a delete fails likewise), a cheap Argon2, the phone's
 * prompt and its notifications.
 */
import type { ReactElement } from 'react';

import type { useWallet as UseWallet } from '../WalletProvider';

const mockRows = new Map<string, string>();
jest.mock('@/store/db/installMark', () => ({ installMarked: () => false, markInstall: () => true }));
jest.mock('../appDriver', () => ({
  appDriver: () => ({
    get: (k: string) => mockRows.get(k) ?? null,
    set: (k: string, v: string) => void mockRows.set(k, v),
    delete: (k: string) => void mockRows.delete(k),
  }),
  driverPersists: () => true,
}));
/** `full`: whether there is no room as this name is written or removed. `hold`: a write of this name waits for it. */
const mockPhone = {
  file: new Map<string, string>(),
  memory: new Map<string, string>(),
  full: (_key: string): boolean => false,
  hold: async (_key: string, _value: string): Promise<void> => {},
  /** Whether a read of this name fails (the phone's key store does not answer). */
  unread: (_key: string): boolean => false,
};
jest.mock('@/core/vault/secureStorage', () => {
  const p = mockPhone;
  const save = (key: string) => {
    if (p.full(key)) return false;
    p.file = new Map(p.memory);
    return true;
  };
  return {
    secureStorage: {
      get: async (k: string) => {
        if (p.unread(k)) throw new Error('Could not decrypt the value');
        return p.memory.get(k) ?? null;
      },
      async set(k: string, v: string) {
        await p.hold(k, v);
        p.memory.set(k, v);
        if (!save(k)) throw Object.assign(new Error('no free space'), { code: 'ERR_SECURESTORE_STORAGE_FULL' });
      },
      async delete(k: string) {
        p.memory.delete(k);
        if (!save(k)) throw new Error('Could not delete the item from SecureStore');
      },
    },
  };
});
jest.mock('@/core/crypto/kdf', () => ({ ...jest.requireActual('@/core/crypto/kdf'), PIN_KDF: { alg: 'argon2id', m: 64, t: 1, p: 1 } }));
const mockBio = { there: false };
jest.mock('expo-local-authentication', () => ({
  hasHardwareAsync: async () => mockBio.there,
  isEnrolledAsync: async () => mockBio.there,
  getEnrolledLevelAsync: async () => (mockBio.there ? 3 : 0),
  supportedAuthenticationTypesAsync: async () => [],
  authenticateAsync: async () => ({ success: false }),
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2, IRIS: 3 },
}));
const mockCancelled: string[] = [];
jest.mock('../phoneNotice', () => ({
  ...jest.requireActual('../phoneNotice'),
  cancelSiteTimer: async (id: string) => void mockCancelled.push(id),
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
/** A screen with the wallet, over the modules as they are. */
async function mount() {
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
    /** The first setup up to its commit; what it threw, else null. */
    async make() {
      let failed: unknown = null;
      await rtl.act(async () => {
        if (!w().hasPending()) w().startNewWallet();
        await w()
          .finishSetup(PIN)
          .then((s) => s.commit(), (e: unknown) => (failed = e));
      });
      return failed;
    },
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
/** A start of the app: new modules, and Android reads the file of the secrets. */
async function start(os: 'ios' | 'android' = 'android') {
  jest.resetModules();
  delete cache.__ethpayIntegrityKey;
  delete cache.__ethpayIntegrityVersions;
  mockPhone.memory = new Map(mockPhone.file);
  (require('react-native') as typeof import('react-native')).Platform.OS = os;
  return mount();
}
/* eslint-enable @typescript-eslint/no-require-imports */

const inFile = (start: string) => [...mockPhone.file.keys()].filter((k) => k.startsWith(start)).sort();
const ids = () => (JSON.parse(mockPhone.file.get('vault.meta') ?? '{"ids":[]}') as { ids: string[] }).ids;
/** No room from the first of these on. */
function fullFrom(at: (key: string) => boolean) {
  let hit = false;
  mockPhone.full = (key) => (hit ||= at(key));
}

beforeEach(() => {
  mockRows.clear();
  mockPhone.file = new Map();
  mockPhone.memory = new Map();
  mockPhone.full = () => false;
  mockPhone.hold = async () => {};
  mockPhone.unread = () => false;
  mockBio.there = false;
  mockCancelled.length = 0;
});

/** Full once the vault is there: at the name of the wallet's secret (its first write after that) or at the secret. */
const atTheName = () => {
  let metas = 0;
  fullFrom((key) => key === 'vault.meta' && ++metas === 2);
};
const atTheSecret = () => fullFrom((key) => key.startsWith('vault.secret.'));

describe('C389: the first setup on a full phone', () => {
  it.each([
    ['name', atTheName],
    ['secret', atTheSecret],
  ])('full at the %s: with room again, the same run sets the wallet up', async (_at, fill) => {
    const s = await start();
    fill();
    expect(await s.make()).toMatchObject({ code: 'ERR_SECURESTORE_STORAGE_FULL' });
    mockPhone.full = () => false;
    expect(await s.make()).toBeNull();
    expect(s.w().accounts.accounts).toHaveLength(1);
    expect(inFile('vault.secret.')).toEqual(ids().map((id) => `vault.secret.${id}`));
    expect(ids()).toHaveLength(1);
    await s.stop();
  });

  it.each([
    ['name', atTheName],
    // Its name is written by then (C390): a name alone is no wallet either (J76).
    ['secret', atTheSecret],
  ])('full at the %s, closed before there was room: the next start takes the half-made vault away and is a first start', async (_at, fill) => {
    let s = await start();
    fill();
    await s.make();
    await s.stop();
    expect(inFile('vault.')).toEqual(['vault.attempts', 'vault.meta']);
    mockPhone.full = () => false;
    s = await start();
    expect(s.w().status).toBe('new');
    expect(inFile('vault.')).toEqual([]);
    expect(await s.make()).toBeNull();
    expect(s.w().status).toBe('unlocked');
    await s.stop();
  });

  it('J76: a name whose secret cannot be read, or one secret of several, is a wallet: nothing is taken away', async () => {
    let s = await start();
    atTheSecret();
    await s.make();
    await s.stop();
    mockPhone.full = () => false;
    const files = inFile('vault.');
    mockPhone.unread = (key) => key.startsWith('vault.secret.');
    s = await start();
    expect(s.w().status).toBe('locked');
    expect(inFile('vault.')).toEqual(files);
    await s.stop();
    mockPhone.unread = () => false;
    // A second name, with its secret: the list of addresses was lost, not the wallet.
    const meta = JSON.parse(mockPhone.file.get('vault.meta')!) as { ids: string[] };
    mockPhone.file.set('vault.meta', JSON.stringify({ ...meta, ids: [...meta.ids, 'w2'] }));
    mockPhone.file.set('vault.secret.w2', 'sealed');
    s = await start();
    expect(s.w().status).toBe('locked');
    expect(inFile('vault.secret.')).toEqual(['vault.secret.w2']);
    await s.stop();
  });

  it('that cleanup fails too: the start goes on', async () => {
    let s = await start();
    atTheName();
    await s.make();
    await s.stop();
    fullFrom((key) => key === 'vault.bio');
    s = await start();
    expect(s.w().status).toBe('new');
    mockPhone.full = () => false;
    expect(await s.make()).toBeNull();
    await s.stop();
  });

  it('with only one of the two empty, nothing of the vault is touched', async () => {
    let s = await start();
    await s.make();
    await s.stop();
    const vault = new Map([...mockPhone.file].filter(([k]) => k.startsWith('vault.')));
    const list = mockRows.get('accounts.v1')!;
    // Secrets, and no list.
    mockRows.delete('accounts.v1');
    s = await start();
    expect(s.w().status).toBe('locked');
    expect(new Map([...mockPhone.file].filter(([k]) => k.startsWith('vault.')))).toEqual(vault);
    await s.stop();
    // A list, and a vault that names no secret; also when the list's signature does not hold.
    for (const row of [list, list.replace(/"mac":"../, '"mac":"00')]) {
      mockRows.set('accounts.v1', row);
      mockPhone.file.set('vault.meta', JSON.stringify({ ...JSON.parse(vault.get('vault.meta')!), ids: [] }));
      s = await start();
      expect(s.w().status).toBe('locked');
      expect(inFile('vault.')).toEqual([...vault.keys()].sort());
      await s.stop();
    }
  });

  it('a screen made anew while the wallet is being saved does not take its vault for a half-made one', async () => {
    const first = await start();
    let go = () => {};
    const held = new Promise<void>((done) => (go = done));
    mockPhone.hold = async (key, value) => {
      if (key === 'vault.meta' && !value.includes('"ids":[]')) await held;
    };
    let made: Promise<unknown> = Promise.resolve();
    await first.rtl.act(async () => {
      first.w().startNewWallet();
      made = first.w().finishSetup(PIN);
      await new Promise((done) => setTimeout(done, 50));
    });
    const second = await mount();
    expect(inFile('vault.')).toEqual(['vault.attempts', 'vault.meta']);
    await first.rtl.act(async () => {
      go();
      await made;
    });
    expect(ids()).toHaveLength(1);
    await first.stop();
    await second.stop();
  });
});

describe('C390: a key added on a full phone', () => {
  it.each([
    ['name', (key: string) => key === 'vault.meta'],
    ['key', (key: string) => key.startsWith('vault.secret.')],
  ])('full at the %s: nothing of it stays, and 「使うのをやめる」 leaves no copy', async (_at, at) => {
    const s = await start();
    await s.make();
    const kept = inFile('vault.secret.');
    const add = async () => {
      s.grant('wallet.add');
      let failed: unknown = null;
      await s.rtl.act(async () => s.w().addWallet({ kind: 'privateKey', hex: KEY2, address: ADDRESS2 }).catch((e: unknown) => (failed = e)));
      return failed;
    };
    fullFrom(at);
    expect(await add()).toMatchObject({ code: 'ERR_SECURESTORE_STORAGE_FULL' });
    mockPhone.full = () => false;
    expect(await add()).toBeNull();
    expect(inFile('vault.secret.')).toHaveLength(2);
    s.grant('account.remove');
    await s.rtl.act(async () => s.w().removeAccount(s.w().accounts.accounts[1].id));
    expect(inFile('vault.secret.')).toEqual(kept);
    expect(ids().map((id) => `vault.secret.${id}`)).toEqual(kept);
    await s.stop();
  });
});

describe('C391: the wallet is saved, and its fingerprint cannot be', () => {
  /** Nor the setting that says so. */
  const settingsFull = () => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const settings = (require('@/store/settings') as typeof import('@/store/settings')).getSettingsStore();
    settings.set('biometrics', true);
    settings.set = () => {
      throw new Error('Error code 13: database or disk is full');
    };
  };
  it('nor the setting: the wallet opens all the same, and with its PIN at the next start', async () => {
    mockBio.there = true;
    let s = await start();
    fullFrom((key) => key === 'vault.bio');
    settingsFull();
    expect(await s.make()).toBeNull();
    expect(s.w().status).toBe('unlocked');
    await s.stop();
    mockPhone.full = () => false;
    s = await start();
    settingsFull();
    // Nor can the lock screen save it, which finds no fingerprint: the PIN is asked for.
    await s.rtl.act(async () => expect(await s.w().unlockWithBiometrics()).toEqual({ ok: false }));
    await s.open();
    expect(s.w().accounts.accounts).toHaveLength(1);
    await s.stop();
  });
});

describe('C392: 「はじめからやり直す」', () => {
  const SITE = 'https://s.example';
  it.each(['vault', 'key'] as const)('the %s is gone: no site stays connected or may notify, nothing waits, and no change is told', async (what) => {
    let s = await start();
    await s.make();
    await s.stop();
    /* eslint-disable @typescript-eslint/no-require-imports */
    const lists = () => ({
      sites: (require('../browserState') as typeof import('../browserState')).getSitesStore(),
      notify: require('../siteNotifyState') as typeof import('../siteNotifyState'),
      changes: (require('../activeNotice') as typeof import('../activeNotice')).activeNotice,
      settings: (require('@/store/settings') as typeof import('@/store/settings')).getSettingsStore(),
    });
    /* eslint-enable @typescript-eslint/no-require-imports */
    mockPhone.file.delete('vault.meta');
    s = await start();
    let l = lists();
    l.sites.update(() => [{ origin: SITE, address: ADDRESS2, at: 1 }]);
    l.notify.allowSite(SITE);
    l.notify.getSiteTimersStore().update(() => [{ id: 't1', origin: SITE, tag: '', url: SITE, at: Date.now() + 60_000, title: 'a', body: '', v: 2 }]);
    l.changes.note({ kind: 'active', name: 'a', address: ADDRESS2 });
    expect(s.w().startProblem).toBe('gone');
    if (what === 'key') {
      // Found missing as the first thing is saved: the owner's way is the same, and all of it goes.
      let once = true;
      mockPhone.hold = async (key) => {
        if (!once || !key.startsWith('integrity.')) return;
        once = false;
        throw Object.assign(new Error('gone'), { code: 'ERR_SECURESTORE_KEY_MISSING' });
      };
      mockPhone.memory.delete('integrity.v2');
      mockPhone.memory.delete('integrity.v1');
    }
    await s.rtl.act(async () => s.w().startOver());
    await s.rtl.act(async () => void (await new Promise((done) => setTimeout(done, 20))));
    expect(s.w().status).toBe('new');
    // In memory, and at the next start.
    for (const again of [false, true]) {
      if (again) {
        await s.stop();
        s = await start();
        l = lists();
      }
      expect(l.sites.get()).toEqual([]);
      expect(l.notify.getNotifySitesStore().get()).toEqual([]);
      expect(l.notify.getSiteTimersStore().get()).toEqual([]);
      expect(l.changes.changes()).toEqual([]);
      expect(l.settings.get('activeChanged')).toBe(false);
    }
    expect(mockCancelled).toContain('t1');
    await s.stop();
  });
});
