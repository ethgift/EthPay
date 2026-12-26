/**
 * Audits A4-L27, A4-L28, A4-I68: the vault (Keychain/Keystore) and the app's database fail apart from each other.
 * - The database could not be opened: the app went on with an empty one in memory. A wallet made then had its key saved
 *   and nothing else, and the next start erased it as an earlier install's; an owner with a wallet saw an empty one.
 * - The database was made anew (its file lost): the same erasing.
 * - The list could not be saved: a vault was left with nothing in it.
 *
 * Real: the provider, the vault, the signed stores, the start-problem screen, and what stands beside it (_layout). Replaced: the database (rows that outlive a
 * start, and can fail), install.db's SQLite, the Keychain, a cheap Argon2.
 */
import type { ReactElement } from 'react';

import { DataUnreadable } from '@/store/db/unreadable';

import type { useWallet as UseWallet } from '../WalletProvider';

const mockRows = new Map<string, string>();
/** `opens`: ethpay.db can be opened; `reads`: its rows can be read; `failSet`: the label whose row cannot be written. */
const mockDb = { opens: true, reads: true, failSet: '' };
jest.mock('../appDriver', () => {
  const memory = new Map<string, string>();
  const { DataUnreadable: Unreadable } = jest.requireActual('@/store/db/unreadable');
  const rows = () => (mockDb.opens ? mockRows : memory);
  return {
    appDriver: () => ({
      get(k: string) {
        if (!mockDb.reads) throw new Unreadable();
        return rows().get(k) ?? null;
      },
      set(k: string, v: string) {
        if (k === mockDb.failSet) throw new Error('Error code 13: database or disk is full');
        rows().set(k, v);
      },
      delete: (k: string) => void rows().delete(k),
    }),
    driverPersists: () => mockDb.opens,
  };
});
const mockMark = { there: false, opens: true };
jest.mock('expo-sqlite', () => ({
  openDatabaseSync: () => {
    if (!mockMark.opens) throw new Error('unable to open database file');
    return {
      execSync() {},
      closeSync() {},
      getFirstSync: () => (mockMark.there ? { name: 'install' } : null),
      runSync: () => void (mockMark.there = true),
    };
  },
}));
/** The Keychain/Keystore. */
const mockItems = new Map<string, string>();
jest.mock('expo-secure-store', () => ({
  WHEN_UNLOCKED_THIS_DEVICE_ONLY: 6,
  getItemAsync: async (k: string) => mockItems.get(k) ?? null,
  setItemAsync: async (k: string, v: string) => void mockItems.set(k, v),
  deleteItemAsync: async (k: string) => void mockItems.delete(k),
}));
const mockReload = jest.fn(async (_why?: string) => {});
jest.mock('expo', () => ({ ...jest.requireActual('expo'), reloadAppAsync: (why?: string) => mockReload(why) }));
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
const mockRouter = {};
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter }));
jest.spyOn(console, 'warn').mockImplementation(() => {});

type Wallet = ReturnType<typeof UseWallet>;
type Rtl = typeof import('@testing-library/react-native/pure');
const cache = globalThis as { __ethpayIntegrityKey?: unknown; __ethpayIntegrityVersions?: unknown };
const PIN = '482913';
let stop: (() => Promise<unknown>) | null = null;

/** A start of the app: new modules over the same phone and rows. */
async function start() {
  await stop?.();
  jest.resetModules();
  delete cache.__ethpayIntegrityKey;
  delete cache.__ethpayIntegrityVersions;
  /* eslint-disable @typescript-eslint/no-require-imports */
  const React = require('react') as typeof import('react');
  const rtl = require('@testing-library/react-native/pure') as Rtl;
  const { GestureHandlerRootView } = require('react-native-gesture-handler') as typeof import('react-native-gesture-handler');
  const { ThemeProvider } = require('@/theme') as typeof import('@/theme');
  const { WalletProvider, useWallet } = require('../WalletProvider') as typeof import('../WalletProvider');
  const stores = require('../protectedStores') as typeof import('../protectedStores');
  const { AfterStart } = require('../AfterStart') as typeof import('../AfterStart');
  const { TxRunner } = require('../TxRunner') as typeof import('../TxRunner');
  const { TxNoticeHost } = require('../TxNoticeHost') as typeof import('../TxNoticeHost');
  const { StartProblemScreen } = require('../screens/StartProblemScreen') as typeof import('../screens/StartProblemScreen');
  (require('@/store/settings') as typeof import('@/store/settings')).getSettingsStore().set('biometrics', false);
  /* eslint-enable @typescript-eslint/no-require-imports */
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
            <AfterStart>
              <TxRunner />
            </AfterStart>
            <Screens />
            <AfterStart>
              <TxNoticeHost />
            </AfterStart>
          </WalletProvider>
        </ThemeProvider>
      </GestureHandlerRootView>
    ) as ReactElement,
  );
  stop = async () => {
    await stores.flushIntegrityVersions();
    await r.unmount();
  };
  await rtl.waitFor(() => expect(current && current.status !== 'loading').toBe(true));
  const make = async () => {
    let failed: unknown = null;
    await rtl.act(async () => {
      current!.startNewWallet();
      await current!.finishSetup(PIN).then((s) => s.commit(), (e: unknown) => (failed = e));
    });
    return failed;
  };
  return { wallet: () => current!, rtl, make, shows: (text: string) => rtl.screen.queryAllByText(text).length > 0 };
}
const vaultThere = () => [...mockItems.keys()].some((k) => k.startsWith('vault.'));

const KEPT = 'ウォレットの鍵は、スマホに残っています。アプリを消さないでください。';
const TRY = 'スマホの空きを作るか、スマホを再起動してから、もう一度ためしてください。';

beforeEach(() => {
  mockRows.clear();
  mockItems.clear();
  Object.assign(mockDb, { opens: true, reads: true, failSet: '' });
  Object.assign(mockMark, { there: false, opens: true });
  mockReload.mockClear();
});
afterAll(async () => void (await stop?.()));

it('the first start without the database: nothing can be made, and it says what to do', async () => {
  mockDb.opens = false;
  const app = await start();
  expect(app.wallet().status).toBe('unreadable');
  expect(app.wallet().startProblem).toBe('no-data');
  expect(app.shows(TRY)).toBe(true);
  // No wallet on this phone: nothing is said of its keys.
  expect(app.shows(KEPT)).toBe(false);
});

it('a wallet, and a start without its database: told, not an empty wallet; the next start has it again', async () => {
  const first = await start();
  expect(first.wallet().status).toBe('new');
  expect(await first.make()).toBeNull();
  const address = first.wallet().accounts.accounts[0].address;

  mockDb.opens = false;
  const app = await start();
  expect(app.wallet().startProblem).toBe('data');
  expect(app.shows(KEPT)).toBe(true);
  // What was read so far came from an empty stand-in: the app is read in again.
  await app.rtl.act(async () => void app.rtl.fireEvent.press(app.rtl.screen.getByText('もう一度ためす')));
  expect(mockReload).toHaveBeenCalledTimes(1);

  mockDb.opens = true;
  const next = await start();
  expect(next.wallet().status).toBe('locked');
  await next.rtl.act(async () => {
    const r = await next.wallet().unlockWithPin(PIN);
    if (r.ok) r.commit();
  });
  expect(next.wallet().accounts.accounts.map((a) => a.address)).toEqual([address]);
});

it('its rows cannot be read: the same', async () => {
  await (await start()).make();
  mockDb.reads = false;
  const app = await start();
  expect(app.wallet().startProblem).toBe('data');
  // J08: the lists read beside the screens threw in the first render, and it was never drawn.
  expect(app.shows(KEPT)).toBe(true);
  expect(vaultThere()).toBe(true);
});

it('_layout puts what reads the lists beside the screens behind the start (J08)', () => {
  const { readFileSync } = jest.requireActual('fs') as { readFileSync(path: string, encoding: 'utf8'): string };
  const layout = readFileSync('src/app/_layout.tsx', 'utf8').replace(/\s+/g, ' ');
  for (const part of ['TxRunner', 'TxNoticeHost']) expect(layout).toContain(`<AfterStart> <${part} /> </AfterStart>`);
});

it('ethpay.db lost, the other mark there or not to be read: the vault is not erased', async () => {
  await (await start()).make();
  expect(mockMark.there).toBe(true);
  mockRows.clear();
  expect((await start()).wallet().startProblem).toBe('data');
  mockMark.opens = false;
  expect((await start()).wallet().startProblem).toBe('data');
  expect(vaultThere()).toBe(true);
});

it('both marks gone: an earlier install’s vault goes, as before (A2-L50)', async () => {
  await (await start()).make();
  mockRows.clear();
  mockMark.there = false;
  const app = await start();
  expect(app.wallet().status).toBe('new');
  expect(vaultThere()).toBe(false);
});

it('an install from before the second mark gets it at its next start', async () => {
  mockMark.opens = false;
  await (await start()).make();
  expect(mockMark.there).toBe(false);
  mockMark.opens = true;
  expect((await start()).wallet().status).toBe('locked');
  expect(mockMark.there).toBe(true);
});

it('the list cannot be saved: no vault is left, it says so as a full phone, and the same run can try again', async () => {
  const app = await start();
  mockDb.failSet = 'accounts.v1';
  const failed = await app.make();
  expect(failed).toBeInstanceOf(Error);
  expect(vaultThere()).toBe(false);
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  expect((require('@/core/vault/storageFull') as typeof import('@/core/vault/storageFull')).isStorageFull(failed)).toBe(true);
  mockDb.failSet = '';
  expect(await app.make()).toBeNull();
  expect(app.wallet().accounts.accounts).toHaveLength(1);
});

it('a wallet added whose list cannot be saved leaves no secret behind', async () => {
  const app = await start();
  await app.make();
  const before = [...mockItems.keys()].filter((k) => k.startsWith('vault.'));
  mockDb.failSet = 'accounts.v1';
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { grant } = require('../authGate') as typeof import('../authGate');
  await app.rtl.act(async () => {
    grant('wallet.add');
    await expect(app.wallet().createAnotherWallet()).rejects.toThrow('database or disk is full');
  });
  expect([...mockItems.keys()].filter((k) => k.startsWith('vault.'))).toEqual(before);
});

it('a setting that cannot be read is at its default: the first screen can be drawn', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  const { createSettingsStore, sqliteDriver } = require('@/store/settings') as typeof import('@/store/settings');
  const broken = sqliteDriver({
    getFirstSync() {
      throw new Error('Error code 11: database disk image is malformed');
    },
  } as never);
  expect(() => broken.get('theme')).toThrow('The saved data could not be read.');
  expect(createSettingsStore(broken).get('theme')).toBe('system');
  expect(new DataUnreadable()).toBeInstanceOf(Error);
});
