/**
 * Audit A2-L50: on iOS the Keychain outlives the app. A new install (a new database: no install.v1) erases what the
 * earlier install left there: not only the vault, the AI keys and the integrity key (L33), but the owner's own
 * endpoints (with their API keys) and the till keys of shops (development builds) too, before any of them is read.
 * An ordinary restart keeps the endpoint.
 *
 * Each start is a fresh set of modules over the same database rows and Keychain items (as in
 * WalletProvider.addresses.test.tsx). Replaced: the app database and the Keychain (maps that outlive a start), a
 * cheap Argon2, expo-local-authentication; createChainClient is wrapped (the real one is called) to record which
 * endpoints a client is made with. The PIN is made at run time and written nowhere; the endpoint and the AI key are
 * placeholders, not keys.
 */
import type { ReactElement } from 'react';

import { pinWeakness } from '@/core/vault/pinRules';

import type { useWallet as UseWallet } from '../WalletProvider';

const mockRows = new Map<string, string>();
// A new install has neither mark (audit A4-L27).
jest.mock('@/store/db/installMark', () => ({ installMarked: () => false, markInstall: () => true }));
jest.mock('../appDriver', () => ({
  appDriver: () => ({ get: (k: string) => mockRows.get(k) ?? null, set: (k: string, v: string) => void mockRows.set(k, v), delete: (k: string) => void mockRows.delete(k) }),
  driverPersists: () => true,
}));
const mockSecrets = new Map<string, string>();
// The endpoints are read slowly: the wallet must not leave 'loading' before they are in memory.
const mockSlow = (k: string) => (k.startsWith('rpc.') ? new Promise((r) => setTimeout(r, 20)) : null);
jest.mock('@/core/vault/secureStorage', () => ({
  secureStorage: {
    get: async (k: string) => {
      const v = mockSecrets.get(k) ?? null;
      await mockSlow(k);
      return v;
    },
    set: async (k: string, v: string) => void mockSecrets.set(k, v),
    delete: async (k: string) => void mockSecrets.delete(k),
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
const mockMade: { network: string; extra: string[] }[] = [];
jest.mock('@/core/chain/client', () => {
  const real = jest.requireActual('@/core/chain/client');
  return {
    ...real,
    createChainClient: (network: { id: string }, extra: string[] = [], transport?: unknown) => {
      mockMade.push({ network: network.id, extra: [...extra] });
      return real.createChainClient(network, extra, transport);
    },
  };
});

type Wallet = ReturnType<typeof UseWallet>;
type Rtl = typeof import('@testing-library/react-native/pure');
type RpcKeys = typeof import('../rpcKeys');
/** `atReady`: the own endpoint for Ethereum as it was in memory when the status first left 'loading'. */
type Start = { wallet: () => Wallet; rtl: Rtl; rpc: RpcKeys; atReady: string | null; stop: () => Promise<void> };

/** A 6-digit PIN that the vault accepts, made now (not stored). */
function runtimePin(): string {
  for (;;) {
    const p = String(Math.floor(Math.random() * 1_000_000)).padStart(6, '0');
    if (!pinWeakness(p)) return p;
  }
}
const PIN_NOW = runtimePin();
// A known provider's form (D80) with a placeholder where the key would be.
const OWN = 'https://eth-mainnet.g.alchemy.com/v2/placeholder-not-a-real-key';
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
  const stores = require('../protectedStores') as typeof import('../protectedStores');
  const rpc = require('../rpcKeys') as RpcKeys;
  /* eslint-enable @typescript-eslint/no-require-imports */
  let current: Wallet | null = null;
  let atReady: string | null | undefined;
  function Probe() {
    const w = useWallet();
    React.useEffect(() => {
      current = w;
      if (w.status !== 'loading' && atReady === undefined) atReady = rpc.rpcUrlFor('ethereum') ?? null;
    });
    return null;
  }
  const r = await rtl.render(React.createElement(WalletProvider, null, React.createElement(Probe)) as ReactElement);
  await rtl.waitFor(() => expect(current && current.status !== 'loading').toBe(true));
  return {
    wallet: () => current!,
    rtl,
    rpc,
    atReady: atReady ?? null,
    async stop() {
      await stores.flushIntegrityVersions();
      await r.unmount();
    },
  };
}

beforeEach(() => {
  mockRows.clear();
  mockSecrets.clear();
  mockMade.length = 0;
});
// Each start opens the settings store again, which says once that there is no database under Jest.
const warn = console.warn;
jest.spyOn(console, 'warn').mockImplementation((...args: unknown[]) => {
  if (String(args[0]).startsWith('Settings storage is unavailable')) return;
  warn(...args);
});
// Each test starts the provider afresh and derives keys: slow when many suites run at once.
jest.setTimeout(30_000);

/** Install 1: a wallet, the owner's endpoint (after the PIN), an AI key, till keys (development builds). */
async function firstInstall(): Promise<void> {
  const s = await start();
  expect(s.wallet().status).toBe('new');
  await s.rtl.act(async () => {
    s.wallet().startNewWallet();
    (await s.wallet().finishSetup(PIN_NOW)).commit();
  });
  await s.rtl.waitFor(() => expect(s.wallet().status).toBe('unlocked'));
  /* eslint-disable @typescript-eslint/no-require-imports */
  const { grant } = require('../authGate') as typeof import('../authGate');
  const ai = require('../aiKeys') as typeof import('../aiKeys');
  const till = require('../tillKeys') as typeof import('../tillKeys');
  /* eslint-enable @typescript-eslint/no-require-imports */
  grant('rpc.set');
  await s.rtl.act(async () => s.rpc.setRpcUrl('ethereum', OWN));
  await ai.setAiKey('claude', 'placeholder-ai-key-not-real');
  await till.ensureTillKey('0123456789abcdef');
  await till.replaceTillKey(till.PENDING_TILL);
  await till.ensureTillKey(till.OPENING_TILL);
  await s.stop();
  expect(mockSecrets.get('rpc.ethereum')).toBe(OWN);
  expect(mockSecrets.has('vault.meta')).toBe(true);
}

const leftOver = () => [...mockSecrets.keys()].filter((k) => k.startsWith('rpc.') || k.startsWith('shopTill') || k.startsWith('ai.key.')).sort();

describe('a new install (A2-L50)', () => {
  it("erases the earlier install's own endpoint and till keys; the new wallet's client asks only the standard endpoints", async () => {
    await firstInstall();
    expect(leftOver()).toEqual(expect.arrayContaining(['ai.key.claude', 'rpc.ethereum', 'shopTill.0123456789abcdef', 'shopTill.opening', 'shopTill.pending']));

    // iOS: removed and put back. The database is new; the Keychain stays.
    mockRows.clear();
    mockMade.length = 0;
    const s = await start();
    expect(s.wallet().status).toBe('new');
    expect(mockSecrets.has('vault.meta')).toBe(false);
    expect(leftOver()).toEqual([]);
    expect(s.atReady).toBeNull();
    expect(s.rpc.rpcUrlFor('ethereum')).toBeUndefined();
    // The client every read, nonce, fee quote and broadcast of the new wallet uses.
    /* eslint-disable-next-line @typescript-eslint/no-require-imports */
    (require('../chainState') as typeof import('../chainState')).getClient('ethereum');
    expect(mockMade.filter((m) => m.network === 'ethereum').at(-1)).toEqual({ network: 'ethereum', extra: [] });
    await s.stop();
  });

  it('an ordinary restart keeps the endpoint, in memory before the wallet leaves loading', async () => {
    await firstInstall();
    const s = await start();
    expect(s.wallet().status).toBe('locked');
    expect(s.atReady).toBe(OWN);
    expect(s.rpc.rpcUrlFor('ethereum')).toBe(OWN);
    expect(mockSecrets.get('rpc.ethereum')).toBe(OWN);
    await s.stop();
  });
});
