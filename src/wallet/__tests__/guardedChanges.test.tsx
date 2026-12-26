/**
 * The protected changes refuse to happen without the owner's confirmation, whatever screen calls them
 * (docs/security fixes auth-gates-rpc 1; audit H3, R2-M3, L32 and their PoC). Each was possible on an unlocked
 * phone without the PIN: a lying RPC, an added network, a token named like another, a longer auto-lock, someone
 * else's key added as the owner's own, the address in use or its look changed.
 * Replaced: secure storage -> memory (fresh per test), a cheap Argon2, expo-local-authentication, the app driver,
 * the clock, and AppState.
 */
import { act, render, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { AccountsError } from '@/core/accounts/accounts';
import { customToken } from '@/core/tokens/registry';
import { getSettingsStore } from '@/store/settings';
import { forgetAddresses } from '@/test/forgetAddresses';

import { activeNotice } from '../activeNotice';
import { clearGrants, grant, NotAuthorized } from '../authGate';
import { autoLockSeconds, setAutoLockSeconds } from '../lockSettings';
import { addCustomNetwork, getNetworkStore, removeCustomNetwork } from '../networkState';
import { rpcUrlFor, setRpcUrl } from '../rpcKeys';
import { addCustomToken, getTokenStore } from '../tokenState';
import { replaceTx } from '../txActivity';
import { useWallet, WalletProvider } from '../WalletProvider';
import { getLockStore } from '@/wallet/protectedStores';

const mockSecrets = new Map<string, string>();
jest.mock('@/core/vault/secureStorage', () => {
  const { memoryStorage } = jest.requireActual('@/core/vault/storage');
  let s = memoryStorage();
  return {
    secureStorage: {
      get: (k: string, o?: object) => s.get(k, o),
      set: (k: string, v: string, o?: object) => {
        mockSecrets.set(k, v);
        return s.set(k, v, o);
      },
      delete: (k: string, o?: object) => s.delete(k, o),
    },
    __reset: () => {
      s = memoryStorage();
      mockSecrets.clear();
    },
  };
});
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
jest.mock('@/wallet/appDriver', () => jest.requireActual('@/test/savedData'));
jest.mock('../AuthProvider', () => ({ useAuthorize: () => async () => false }));
const mockClock = { boot: 'run-1', ms: 1_000 };
jest.mock('@/core/guard/clock', () => ({ ...jest.requireActual('@/core/guard/clock'), monotonicNow: () => mockClock }));
let appStateListener: ((s: AppStateStatus) => void) | null = null;
jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, fn) => {
  appStateListener = fn as (s: AppStateStatus) => void;
  return { remove: () => {} } as ReturnType<typeof AppState.addEventListener>;
});

// Public development keys and addresses (Hardhat/Foundry), no real funds.
const OTHER_KEY = '0x59c6995e998f97a5a0044966f0945389dc9e86dae88c7a8412f4603b6b78690d';
const OTHER_ADDRESS = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8';
const TOKEN = customToken('ethereum', '0x5FbDB2315678afecb367f032d93F642f64180aa3', 'USDC', 6);
const RPC = 'https://rpc.example.org/v1/attacker';

let wallet: ReturnType<typeof useWallet> | null = null;
function Probe() {
  const w = useWallet();
  useEffect(() => {
    wallet = w;
  });
  return null;
}

async function unlockedWallet() {
  (jest.requireMock('@/core/vault/secureStorage') as { __reset(): void }).__reset();
  forgetAddresses();
  wallet = null;
  render(
    <WalletProvider>
      <Probe />
    </WalletProvider>,
  );
  await waitFor(() => expect(wallet?.status).toBe('new'));
  await act(async () => {
    wallet!.startNewWallet();
    (await wallet!.finishSetup('135790')).commit();
  });
  await waitFor(() => expect(wallet?.status).toBe('unlocked'));
}

beforeEach(() => clearGrants());

describe('R2-M3: the wallet list and the address in use', () => {
  it('someone else\'s key is not added without a confirmation; with one, once', async () => {
    await unlockedWallet();
    const before = wallet!.accounts.accounts.length;
    await expect(wallet!.addWallet({ kind: 'privateKey', hex: OTHER_KEY, address: OTHER_ADDRESS })).rejects.toThrow(NotAuthorized);
    await expect(wallet!.createAnotherWallet()).rejects.toThrow(NotAuthorized);
    expect(wallet!.accounts.accounts.length).toBe(before);
    grant('wallet.add');
    await act(async () => wallet!.addWallet({ kind: 'privateKey', hex: OTHER_KEY, address: OTHER_ADDRESS }));
    await waitFor(() => expect(wallet!.accounts.accounts.length).toBe(before + 1));
  });

  it('an address\'s look changes only after a confirmation; the address in use changes with none (owner, 2026-12-23)', async () => {
    await unlockedWallet();
    grant('wallet.add');
    await act(async () => wallet!.addWallet({ kind: 'privateKey', hex: OTHER_KEY, address: OTHER_ADDRESS }));
    const theirs = wallet!.accounts.accounts.find((a) => a.address === OTHER_ADDRESS)!;
    const mine = wallet!.accounts.accounts.find((a) => a.address !== OTHER_ADDRESS)!;
    expect(wallet!.accounts.activeId).toBe(mine.id);
    expect(() => wallet!.editAccount(theirs.id, { name: mine.name, icon: mine.icon, color: mine.color })).toThrow(NotAuthorized);
    expect(wallet!.accounts.activeId).toBe(mine.id);
    await act(async () => wallet!.setActiveAccount(theirs.id));
    await waitFor(() => expect(wallet!.accounts.activeId).toBe(theirs.id));
    grant('account.edit');
    await act(async () => wallet!.editAccount(theirs.id, { color: 'pink' }));
    await waitFor(() => expect(wallet!.accounts.accounts.find((a) => a.id === theirs.id)!.color).toBe('pink'));
  });

  it('the look-alike of the audit stops at the name; a switch is told after the next unlock', async () => {
    await unlockedWallet();
    // The switch in the case before was told at this setup's unlock: answered here.
    if (activeNotice.get()) activeNotice.answered();
    grant('wallet.add');
    await act(async () => wallet!.addWallet({ kind: 'privateKey', hex: OTHER_KEY, address: OTHER_ADDRESS }));
    // Another wallet added, the one in use kept: the addition is told after the next unlock, with how it came (audit R2-L8).
    expect(getSettingsStore().get('activeChanged')).toBe(true);
    expect(activeNotice.changes().map((c) => [c.kind, c.kind === 'added' ? c.how : null, c.address])).toEqual([['added', 'key', OTHER_ADDRESS]]);
    const theirs = wallet!.accounts.accounts.find((a) => a.address === OTHER_ADDRESS)!;
    const mine = wallet!.accounts.accounts.find((a) => a.address !== OTHER_ADDRESS)!;
    grant('account.edit');
    expect(() => wallet!.editAccount(theirs.id, { name: mine.name, icon: mine.icon, color: mine.color })).toThrow(new AccountsError('same-name'));
    await act(async () => wallet!.setActiveAccount(theirs.id));
    expect(getSettingsStore().get('activeChanged')).toBe(true);
    expect(activeNotice.changes().map((c) => c.kind)).toEqual(['added', 'active']);
    expect(activeNotice.get()).toBe(false);
    await act(async () => wallet!.lock());
    await act(async () => {
      const r = await wallet!.unlockWithPin('135790');
      if (!r.ok) throw new Error('unlock failed');
      r.commit();
    });
    expect(activeNotice.get()).toBe(true);
    activeNotice.answered();
    expect(activeNotice.changes()).toEqual([]);
  });

  it('a lock, or leaving the app, ends a confirmation not used yet', async () => {
    await unlockedWallet();
    const id = wallet!.accounts.accounts[0].id;
    grant('account.edit');
    await act(async () => appStateListener!('background'));
    expect(() => wallet!.editAccount(id, { color: 'pink' })).toThrow(NotAuthorized);
    grant('account.edit');
    await act(async () => wallet!.lock());
    expect(() => wallet!.editAccount(id, { color: 'pink' })).toThrow(NotAuthorized);
    // The address in use needs no confirmation, but an open wallet.
    expect(() => wallet!.setActiveAccount(id)).toThrow('Locked.');
  });
});

describe('H3: the owner\'s endpoint', () => {
  it('is not set, nor taken back to the standard one, without a confirmation, and nothing is written', async () => {
    await expect(setRpcUrl('ethereum', RPC)).rejects.toThrow(NotAuthorized);
    expect(rpcUrlFor('ethereum')).toBeUndefined();
    expect([...mockSecrets.keys()].filter((k) => k.startsWith('rpc.'))).toEqual([]);
    grant('rpc.set');
    await setRpcUrl('ethereum', RPC);
    expect(rpcUrlFor('ethereum')).toBe(RPC);
    await expect(setRpcUrl('ethereum', null)).rejects.toThrow(NotAuthorized);
    expect(rpcUrlFor('ethereum')).toBe(RPC);
    grant('rpc.remove');
    await setRpcUrl('ethereum', null);
    expect(rpcUrlFor('ethereum')).toBeUndefined();
  });
});

describe('L32: networks, tokens and the auto-lock', () => {
  it('a network is not added or removed without a confirmation', async () => {
    const arb = { chainId: 42161, name: 'Arb', rpc: RPC, symbol: 'ETH', explorer: null };
    expect(() => addCustomNetwork(arb)).toThrow(NotAuthorized);
    expect(getNetworkStore().get()).toEqual([]);
    grant('network.add');
    await addCustomNetwork(arb);
    expect(() => removeCustomNetwork(42161)).toThrow(NotAuthorized);
    expect(getNetworkStore().get()).toHaveLength(1);
    grant('network.remove');
    removeCustomNetwork(42161);
    expect(getNetworkStore().get()).toEqual([]);
  });

  it('a token is not added without a confirmation, even with an amount of 0 (D78)', () => {
    expect(() => addCustomToken(TOKEN, 0n)).toThrow(NotAuthorized);
    expect(getTokenStore().get().custom).toEqual([]);
    grant('token.add');
    addCustomToken(TOKEN, 0n);
    expect(getTokenStore().get().custom.map((x) => x.symbol)).toEqual(['USDC']);
  });

  it('the auto-lock is made longer only after a confirmation; shorter needs none', () => {
    getLockStore().update(() => ({ autoLockSeconds: 60 }));
    expect(() => setAutoLockSeconds(900)).toThrow(NotAuthorized);
    expect(autoLockSeconds()).toBe(60);
    setAutoLockSeconds(0);
    expect(autoLockSeconds()).toBe(0);
    grant('autolock.longer');
    setAutoLockSeconds(900);
    expect(autoLockSeconds()).toBe(900);
  });
});

describe('L30: speeding up a transaction', () => {
  it('signs the kept call again only after a confirmation; a cancel needs none', async () => {
    const fee = { maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, gas: 21_000n, maxFee: 21_000n };
    await expect(replaceTx('none', 'faster', fee)).rejects.toThrow(NotAuthorized);
    await expect(replaceTx('none', 'cancel', fee)).resolves.toBe('gone');
  });
});

describe('D138 at the function too: addCustomNetwork refuses what the add screen refuses', () => {
  const ok = { chainId: 42161, name: 'Arbitrum', rpc: 'https://arb1.node-example.com/v1', symbol: 'ｅｔｈ', explorer: null };
  afterEach(() => {
    for (const n of getNetworkStore().get()) {
      grant('network.remove');
      removeCustomNetwork(n.chainId);
    }
  });

  it.each([
    ['a built-in network’s name', { ...ok, name: 'Ethereum' }],
    ['a built-in name in full-width letters', { ...ok, name: 'Ｂａｓｅ' }],
    ['JPYC as the fee currency', { ...ok, symbol: 'JPYC' }],
    ['COINU in full-width letters', { ...ok, symbol: 'ＣＯＩＮＵ' }],
  ])('%s: refused, even with the PIN given, and nothing is added', (_, n) => {
    grant('network.add');
    expect(() => addCustomNetwork(n)).toThrow('Refused (D138).');
    expect(getNetworkStore().get()).toEqual([]);
  });

  it('control: another name and currency are added, the currency kept in half-width capitals (ｅｔｈ is ETH)', async () => {
    grant('network.add');
    await addCustomNetwork(ok);
    expect(getNetworkStore().get().map((n) => [n.name, n.symbol])).toEqual([['Arbitrum', 'ETH']]);
  });
});
