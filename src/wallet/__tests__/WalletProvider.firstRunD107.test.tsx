/**
 * D107 (audit A2-L13): the D51 rule covers the whole first run. Away from the app for longer than the auto-lock time
 * (measured as the auto-lock measures it, the screen off counting too) before the PIN is set, the wallet being set up
 * is let go (the new words, the key read, the words picked) and setupRound moves, so the first-run screens start over
 * at the first one. A shorter time away keeps it. Once the PIN has been typed and the vault is being made, a lock
 * leads to the lock screen as before (A2-L36), not to a new start.
 *
 * Real WalletProvider and vault; memory secure storage (a new install for each test), a cheap Argon2, no biometrics,
 * a fake AppState and both clocks moved together (time that really goes by).
 */
import { act, cleanup, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { setClockSource } from '@/core/guard/clock';
import { getSettingsStore } from '@/store/settings';
import { forgetAddresses } from '@/test/forgetAddresses';
import { renderWithTheme } from '@/test/render';

import { useWallet, WalletProvider } from '../WalletProvider';
import { getLockStore } from '@/wallet/protectedStores';

jest.mock('@/wallet/appDriver', () => jest.requireActual('@/test/savedData'));
jest.mock('@/core/vault/secureStorage', () => {
  const { memoryStorage } = jest.requireActual('@/core/vault/storage');
  let s = memoryStorage();
  return {
    secureStorage: {
      get: (k: string, o?: object) => s.get(k, o),
      // No free space for the wallet's secret (D110), while a test says so.
      set: async (k: string, v: string, o?: object) => {
        if (mockFull && k.startsWith('vault.secret')) throw Object.assign(new Error('no free space'), { code: 'ERR_SECURESTORE_STORAGE_FULL' });
        return s.set(k, v, o);
      },
      delete: (k: string, o?: object) => s.delete(k, o),
    },
    __reset: () => {
      s = memoryStorage();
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
  authenticateAsync: async () => ({ success: false, error: 'not_available' }),
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2, IRIS: 3 },
}));
jest.mock('@/core/guard/clock', () => {
  const real = jest.requireActual('@/core/guard/clock');
  return { ...real, clockIsStrong: true, onClockSet: () => () => {} };
});

let mockFull = false;
afterEach(() => {
  mockFull = false;
});

const storage = () => jest.requireMock('@/core/vault/secureStorage') as { __reset(): void };

const handlers: ((s: AppStateStatus) => void)[] = [];
jest.spyOn(AppState, 'addEventListener').mockImplementation(((type: string, h: (s: AppStateStatus) => void) => {
  if (type === 'change') handlers.push(h);
  return { remove: () => handlers.splice(handlers.indexOf(h) >>> 0, 1) };
}) as never);
const appState = (s: AppStateStatus) => act(async () => handlers.slice().forEach((h) => h(s)));

let wall = Date.UTC(2026, 11, 13, 9, 0, 0);
let mono = 5_000_000;
const pass = (ms: number) => {
  wall += ms;
  mono += ms;
};
beforeEach(() => setClockSource({ wall: () => wall, mono: () => ({ boot: 'f1', ms: mono }) }));
afterEach(() => setClockSource(null));

let wallet: ReturnType<typeof useWallet> | null = null;
function Probe() {
  const w = useWallet();
  useEffect(() => {
    wallet = w;
  });
  return null;
}

/** A new install at its first run, with the auto-lock time given. */
async function firstRun(autoLockSeconds = 60) {
  storage().__reset();
  forgetAddresses();
  getSettingsStore().set('biometrics', false);
  wallet = null;
  await renderWithTheme(
    <WalletProvider>
      <Probe />
    </WalletProvider>,
  );
  await waitFor(() => expect(wallet?.status).toBe('new'));
  getLockStore().update(() => ({ autoLockSeconds }));
}

async function away(ms: number) {
  await appState('background');
  pass(ms);
  await appState('active');
}

// A key made at run time (not a real one), with its address.
const KEY = { kind: 'privateKey' as const, hex: '4c0883a69102937d6231471b5dbb6204fe5129617082792ae468d01a3f362318', address: '0x2c7536E3605D9C16a7a3D7b1898e529396a65c23' };

describe('D107: the first run is let go after a minute away', () => {
  it('a key read, then 61 s away (screen off counts): nothing is pending, and the screens start over', async () => {
    await firstRun();
    await act(async () => wallet!.startImport(KEY));
    expect(wallet!.hasPending()).toBe(true);
    await away(61_000);
    expect(wallet!.status).toBe('new');
    expect(wallet!.hasPending()).toBe(false);
    expect(wallet!.setupRound).toBe(1);
    await expect(wallet!.finishSetup('135790')).rejects.toThrow('Nothing to set up.');
  });

  it('new words made (「新しいウォレット」), then away for longer: let go too; 「新しいウォレット」 again makes another wallet', async () => {
    await firstRun();
    await act(async () => wallet!.startNewWallet());
    await away(5 * 60_000);
    expect(wallet!.hasPending()).toBe(false);
    expect(wallet!.setupRound).toBe(1);
    await act(async () => wallet!.startNewWallet());
    expect(wallet!.hasPending()).toBe(true);
  });

  it('control: back within the auto-lock time, everything stays', async () => {
    await firstRun();
    await act(async () => wallet!.startImport(KEY));
    await away(59_000);
    expect(wallet!.hasPending()).toBe(true);
    expect(wallet!.setupRound).toBe(0);
  });

  it('a time left from a wallet before does not count, neither 「すぐ」 nor 15 minutes: always the minute (audit A4-J181)', async () => {
    for (const left of [0, 900]) {
      await firstRun(left);
      await act(async () => wallet!.startImport(KEY));
      await away(5_000);
      expect(wallet!.hasPending()).toBe(true);
      expect(wallet!.setupRound).toBe(0);
      await away(61_000);
      expect(wallet!.hasPending()).toBe(false);
      expect(wallet!.setupRound).toBe(1);
      await cleanup();
    }
  });

  it('the phone’s clock set while away: let go, as the auto-lock locks then', async () => {
    await firstRun();
    await act(async () => wallet!.startImport(KEY));
    await appState('background');
    mono += 10_000;
    wall -= 30 * 60_000;
    await appState('active');
    expect(wallet!.hasPending()).toBe(false);
  });

  it('control: away right on the confirming sixth digit (before finishSetup runs): kept, and the lock screen follows (A2-L36)', async () => {
    await firstRun();
    await act(async () => wallet!.startImport(KEY));
    let since = -1;
    await act(async () => {
      since = wallet!.confirmingSetup(true);
    });
    await away(3 * 60 * 60_000);
    expect(wallet!.setupRound).toBe(0);
    expect(wallet!.hasPending()).toBe(true);
    const r = await wallet!.finishSetup('135790', since);
    let opened = true;
    await act(async () => {
      opened = r.commit();
    });
    expect(opened).toBe(false);
    expect(wallet!.status).toBe('locked');
  });

  it('a lock in the moment between the confirming digit and a mismatch: starts over at the mismatch', async () => {
    await firstRun();
    await act(async () => wallet!.startImport(KEY));
    let since = -1;
    await act(async () => {
      since = wallet!.confirmingSetup(true);
    });
    await away(61_000);
    // Kept while the PIN might be set ...
    expect(wallet!.hasPending()).toBe(true);
    expect(wallet!.setupRound).toBe(0);
    // ... and the two did not match: the lock counts now.
    await act(async () => {
      wallet!.confirmingSetup(false, since);
    });
    expect(wallet!.hasPending()).toBe(false);
    expect(wallet!.setupRound).toBe(1);
  });

  it('control: a mismatch with no lock since the digit keeps the wallet being set up', async () => {
    await firstRun();
    await act(async () => wallet!.startImport(KEY));
    let since = -1;
    await act(async () => {
      since = wallet!.confirmingSetup(true);
    });
    await act(async () => {
      wallet!.confirmingSetup(false, since);
    });
    expect(wallet!.hasPending()).toBe(true);
    expect(wallet!.setupRound).toBe(0);
  });

  it('the wallet not saved (no free space, D110): the D107 rule is back, away for 3 h drops the words', async () => {
    await firstRun();
    await act(async () => wallet!.startImport(KEY));
    let since = -1;
    await act(async () => {
      since = wallet!.confirmingSetup(true);
    });
    mockFull = true;
    await act(async () => {
      await expect(wallet!.finishSetup('135790', since)).rejects.toMatchObject({ code: 'ERR_SECURESTORE_STORAGE_FULL' });
    });
    mockFull = false;
    expect(wallet!.hasPending()).toBe(true);
    await away(3 * 60 * 60_000);
    expect(wallet!.hasPending()).toBe(false);
    expect(wallet!.setupRound).toBe(1);
  });

  it('a lock while the wallet was being saved, and then not saved: starts over at once', async () => {
    await firstRun();
    await act(async () => wallet!.startImport(KEY));
    let since = -1;
    await act(async () => {
      since = wallet!.confirmingSetup(true);
    });
    await away(3 * 60 * 60_000);
    expect(wallet!.hasPending()).toBe(true);
    mockFull = true;
    await act(async () => {
      await expect(wallet!.finishSetup('135790', since)).rejects.toMatchObject({ code: 'ERR_SECURESTORE_STORAGE_FULL' });
    });
    expect(wallet!.hasPending()).toBe(false);
    expect(wallet!.setupRound).toBe(1);
  });

  it('the two PINs did not match (confirmingSetup(false)): away for longer starts over again', async () => {
    await firstRun();
    await act(async () => wallet!.startImport(KEY));
    await act(async () => {
      wallet!.confirmingSetup(true);
      wallet!.confirmingSetup(false);
    });
    await away(61_000);
    expect(wallet!.hasPending()).toBe(false);
    expect(wallet!.setupRound).toBe(1);
  });

  it('control: away after the PIN was typed (the vault being made): no new start, the lock screen follows (A2-L36)', async () => {
    await firstRun();
    await act(async () => wallet!.startImport(KEY));
    let done: Promise<{ commit: () => boolean }> | null = null;
    await act(async () => {
      done = wallet!.finishSetup('135790', wallet!.lockCount());
      await away(2 * 60_000);
    });
    const r = await done!;
    expect(wallet!.setupRound).toBe(0);
    let opened = true;
    await act(async () => {
      opened = r.commit();
    });
    expect(opened).toBe(false);
    expect(wallet!.status).toBe('locked');
  });
});
