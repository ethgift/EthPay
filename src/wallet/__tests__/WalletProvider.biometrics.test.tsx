/**
 * Audit L3 (docs/security/AUDIT_2026-12-09.md): biometric unlock could be turned on without the app PIN, so
 * someone who knew only the phone's passcode could enrol their own finger on the phone and tie it to EthPay.
 * Now turning it on, and off (D55), takes the app PIN, counted under the same limit as the lock screen; and a
 * key the phone dropped because its fingerprints or faces changed is said once on the home screen.
 */
import { act, cleanup, render, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { Vault, type VaultSession } from '@/core/vault/vault';
import { getSettingsStore } from '@/store/settings';
import { forgetAddresses } from '@/test/forgetAddresses';

import { bioNotice, useBioNotice } from '../bioNotice';
import { getLockStore } from '../protectedStores';
import { useWallet, WalletProvider } from '../WalletProvider';

jest.mock('@/wallet/appDriver', () => jest.requireActual('@/test/savedData'));
jest.mock('@/core/vault/secureStorage', () => {
  const { memoryStorage } = jest.requireActual('@/core/vault/storage');
  let s = memoryStorage();
  return {
    secureStorage: {
      get: (k: string, o?: object) => s.get(k, o),
      set: (k: string, v: string, o?: object) => s.set(k, v, o),
      delete: (k: string, o?: object) => s.delete(k, o),
    },
    __reset: () => {
      s = memoryStorage();
    },
    /** The phone drops the biometric key (its fingerprints or faces changed). */
    __dropBioKey: () => s.delete('vault.bio'),
  };
});
jest.mock('@/core/crypto/kdf', () => {
  const real = jest.requireActual('@/core/crypto/kdf');
  return { ...real, PIN_KDF: { alg: 'argon2id', m: 64, t: 1, p: 1 } };
});
// A phone with a strong fingerprint enrolled.
jest.mock('expo-local-authentication', () => ({
  hasHardwareAsync: async () => true,
  isEnrolledAsync: async () => true,
  getEnrolledLevelAsync: async () => 3,
  supportedAuthenticationTypesAsync: async () => [1],
  authenticateAsync: async () => ({ success: false, error: 'not_used' }),
  SecurityLevel: { NONE: 0, SECRET: 1, BIOMETRIC_WEAK: 2, BIOMETRIC_STRONG: 3 },
  AuthenticationType: { FINGERPRINT: 1, FACIAL_RECOGNITION: 2, IRIS: 3 },
}));

const storage = () => jest.requireMock('@/core/vault/secureStorage') as { __reset(): void; __dropBioKey(): Promise<void> };

let wallet: ReturnType<typeof useWallet> | null = null;
let noticeDue = false;
function Probe() {
  const w = useWallet();
  const due = useBioNotice();
  useEffect(() => {
    wallet = w;
    noticeDue = due;
  });
  return null;
}
const PIN = '135790';

async function setUp(biometricsAtSetup: boolean) {
  storage().__reset();
  forgetAddresses();
  getSettingsStore().set('biometrics', biometricsAtSetup);
  getSettingsStore().set('bioInvalidated', false);
  wallet = null;
  render(
    <WalletProvider>
      <Probe />
    </WalletProvider>,
  );
  await waitFor(() => expect(wallet?.status).toBe('new'));
  await act(async () => {
    wallet!.startNewWallet();
    (await wallet!.finishSetup(PIN)).commit();
  });
  await waitFor(() => expect(wallet?.status).toBe('unlocked'));
}

/** Whether the lock screen's biometric unlock would open the vault now. */
async function biometricUnlockWorks(): Promise<boolean> {
  await act(async () => wallet!.lock());
  let ok = false;
  await act(async () => {
    const r = await wallet!.unlockWithBiometrics();
    ok = r.ok;
    if (r.ok) r.commit();
  });
  if (!ok) {
    await act(async () => {
      const r = await wallet!.unlockWithPin(PIN);
      if (r.ok) r.commit();
    });
  }
  return ok;
}

describe('L3: biometric unlock goes on and off only with the app PIN', () => {
  it('a wrong PIN turns nothing on; the right one does', async () => {
    await setUp(false);
    expect(await wallet!.setBiometrics(true, '000000')).toEqual({ reason: 'wrong', waitMs: 0 });
    expect(getSettingsStore().get('biometrics')).toBe(false);
    expect(await biometricUnlockWorks()).toBe(false);

    expect(await wallet!.setBiometrics(true, PIN)).toBe('ok');
    expect(getSettingsStore().get('biometrics')).toBe(true);
    expect(await biometricUnlockWorks()).toBe(true);
  });

  it('a wrong PIN turns nothing off either (D55); the right one does', async () => {
    await setUp(true);
    expect(getSettingsStore().get('biometrics')).toBe(true);
    expect(await wallet!.setBiometrics(false, '000000')).toEqual({ reason: 'wrong', waitMs: 0 });
    expect(getSettingsStore().get('biometrics')).toBe(true);
    expect(await biometricUnlockWorks()).toBe(true);

    expect(await wallet!.setBiometrics(false, PIN)).toBe('ok');
    expect(getSettingsStore().get('biometrics')).toBe(false);
    expect(await biometricUnlockWorks()).toBe(false);
  });

  it('the tries count toward the wrong-PIN limit, like the lock screen', async () => {
    await setUp(false);
    for (let i = 0; i < 3; i++) expect(await wallet!.setBiometrics(true, '000000')).toEqual({ reason: 'wrong', waitMs: 0 });
    expect(await wallet!.setBiometrics(true, '000000')).toEqual({ reason: 'wrong', waitMs: 60_000 });
    const r = await wallet!.setBiometrics(true, PIN);
    expect(typeof r === 'object' && r.reason).toBe('wait');
    expect(getSettingsStore().get('biometrics')).toBe(false);
    expect(await wallet!.waitMs()).toBeGreaterThan(0);
  });
});

describe('the phone dropped the key (its fingerprints or faces changed)', () => {
  it('biometric unlock stops, and the home screen is to say so once', async () => {
    await setUp(true);
    await storage().__dropBioKey();
    expect(await wallet!.confirmWithBiometrics('x')).toBe(false);
    expect(getSettingsStore().get('biometrics')).toBe(false);
    expect(getSettingsStore().get('bioInvalidated')).toBe(true);
    // Turned on again with the PIN, the notice is no longer due.
    expect(await wallet!.setBiometrics(true, PIN)).toBe('ok');
    expect(getSettingsStore().get('bioInvalidated')).toBe(false);
  });

  it('J206: closed on a full phone, then turned on again and lost again: said again', async () => {
    await setUp(true);
    await storage().__dropBioKey();
    await act(async () => void (await wallet!.confirmWithBiometrics('x')));
    expect(noticeDue).toBe(true);
    const store = getSettingsStore();
    const write = store.set;
    store.set = () => {
      throw new Error('Error code 13: database or disk is full');
    };
    await act(async () => bioNotice.answered());
    store.set = write;
    expect(noticeDue).toBe(false);
    await act(async () => void (await wallet!.setBiometrics(true, PIN)));
    expect(noticeDue).toBe(false);
    await storage().__dropBioKey();
    await act(async () => void (await wallet!.confirmWithBiometrics('x')));
    expect(noticeDue).toBe(true);
  });
});

describe('the app left right after the PIN was set (device check 2026-12-13)', () => {
  // Android drops a biometric prompt asked for from the background and never answers: the first run's PIN screen
  // turned forever. The prompt now waits until the app is back.
  let listeners: ((s: AppStateStatus) => void)[] = [];
  let now: AppStateStatus = 'background';
  const before = Object.getOwnPropertyDescriptor(AppState, 'currentState');
  beforeEach(() => {
    listeners = [];
    now = 'background';
    Object.defineProperty(AppState, 'currentState', { get: () => now, configurable: true });
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, l) => {
      listeners.push(l as (s: AppStateStatus) => void);
      return { remove: () => void (listeners = listeners.filter((x) => x !== l)) } as ReturnType<typeof AppState.addEventListener>;
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    if (before) Object.defineProperty(AppState, 'currentState', before);
  });

  it('the fingerprint is asked for only once the app is back, and the setup then ends', async () => {
    storage().__reset();
    forgetAddresses();
    getSettingsStore().set('biometrics', true);
    wallet = null;
    render(
      <WalletProvider>
        <Probe />
      </WalletProvider>,
    );
    await waitFor(() => expect(wallet?.status).toBe('new'));
    const secure = jest.requireMock('@/core/vault/secureStorage').secureStorage as { set: (k: string, v: string, o?: { biometric?: boolean }) => Promise<void> };
    const set = jest.spyOn(secure, 'set');
    const asked = () => set.mock.calls.filter((c) => c[2]?.biometric).length;
    let done: { commit: () => boolean } | null = null;
    await act(async () => {
      wallet!.startNewWallet();
      void wallet!.finishSetup(PIN).then((r) => (done = r));
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(asked()).toBe(0);
    expect(done).toBeNull();

    now = 'active';
    await act(async () => {
      listeners.forEach((l) => l('active'));
      await new Promise((r) => setTimeout(r, 50));
    });
    expect(asked()).toBe(1);
    expect(done).not.toBeNull();
    await act(async () => void done!.commit());
    await waitFor(() => expect(wallet?.status).toBe('unlocked'));
    expect(getSettingsStore().get('biometrics')).toBe(true);
  });
});

describe('A4-L36: nothing is asked while the app is in the background', () => {
  const state = AppState as { currentState: AppStateStatus };
  const before = state.currentState;
  let listeners: ((s: AppStateStatus) => void)[] = [];
  const to = (s: AppStateStatus) => {
    state.currentState = s;
    for (const l of [...listeners]) l(s);
  };
  beforeEach(() => {
    listeners = [];
    jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, l) => {
      const mine = l as (s: AppStateStatus) => void;
      listeners.push(mine);
      return { remove: () => void (listeners = listeners.filter((x) => x !== mine)) } as ReturnType<typeof AppState.addEventListener>;
    });
  });
  afterEach(() => {
    jest.restoreAllMocks();
    state.currentState = before;
  });
  /** How often the phone was asked for the key behind the fingerprint. */
  const asked = () => {
    const { secureStorage } = jest.requireMock('@/core/vault/secureStorage') as { secureStorage: { get(k: string, o?: object): Promise<string | null> } };
    return jest.spyOn(secureStorage, 'get').mock.calls.filter(([, o]) => (o as { biometric?: boolean } | undefined)?.biometric).length;
  };

  it('the lock screen drawn there (auto-lock 「すぐ」) asks once the app is in front, and opens', async () => {
    await setUp(true);
    getLockStore().update(() => ({ autoLockSeconds: 0 }));
    asked();
    await act(async () => to('background'));
    expect(wallet!.status).toBe('locked');
    let ok: boolean | null = null;
    await act(async () => {
      void wallet!.unlockWithBiometrics().then((r) => {
        ok = r.ok && r.commit();
      });
    });
    await act(async () => to('inactive'));
    expect([ok, asked()]).toEqual([null, 0]);
    await act(async () => to('active'));
    await waitFor(() => expect(ok).toBe(true));
    expect(asked()).toBe(1);
    await waitFor(() => expect(wallet!.status).toBe('unlocked'));
  });

  // Audit A4-I109: the key the PIN had opened waited in memory through the lock, and the fingerprint was then asked for
  // and set over the lock screen.
  it('the switch, left right after its PIN: a lock drops the waiting key, and the switch stays off', async () => {
    await setUp(false);
    getLockStore().update(() => ({ autoLockSeconds: 0 }));
    const keys: VaultSession[] = [];
    const real = Vault.prototype.unlockWithPin;
    const spy = jest.spyOn(Vault.prototype, 'unlockWithPin').mockImplementation(async function (this: Vault, pin: string) {
      const r = await real.call(this, pin);
      if (r.ok) keys.push(r.session);
      return r;
    });
    const enable = jest.spyOn(Vault.prototype, 'enableBiometrics');
    let answer: unknown = null;
    // Left with the shade first: the auto-lock 「すぐ」 comes with 'background'.
    state.currentState = 'background';
    await act(async () => {
      void wallet!.setBiometrics(true, PIN).then((r) => (answer = r));
    });
    await waitFor(() => expect(keys).toHaveLength(1));
    expect([keys[0].locked, answer]).toEqual([false, null]);
    await act(async () => to('background'));
    expect(wallet!.status).toBe('locked');
    expect(keys[0].locked).toBe(true);
    await act(async () => to('active'));
    await waitFor(() => expect(answer).toBe('failed'));
    expect(enable).not.toHaveBeenCalled();
    expect(getSettingsStore().get('biometrics')).toBe(false);
    // Tried again with the wallet open, it goes on.
    spy.mockRestore();
    await act(async () => {
      const r = await wallet!.unlockWithPin(PIN);
      if (r.ok) r.commit();
    });
    await act(async () => void (answer = await wallet!.setBiometrics(true, PIN)));
    expect(answer).toBe('ok');
  });

  it('a confirmation waits as well; locked meanwhile, it is a no and nothing is asked', async () => {
    await setUp(true);
    getLockStore().update(() => ({ autoLockSeconds: 300 }));
    asked();
    const answers: boolean[] = [];
    await act(async () => {
      to('background');
      void wallet!.confirmWithBiometrics('x').then((r) => answers.push(r));
    });
    expect([answers, asked()]).toEqual([[], 0]);
    await act(async () => to('active'));
    await waitFor(() => expect(answers).toEqual([true]));
    expect(asked()).toBe(1);

    await act(async () => {
      to('background');
      void wallet!.confirmWithBiometrics('x').then((r) => answers.push(r));
    });
    await act(async () => wallet!.lock());
    await act(async () => to('active'));
    await waitFor(() => expect(answers).toEqual([true, false]));
    expect(asked()).toBe(1);
  });

  // Audit A4, J12: Android made the screen anew while the question waited, and the one that had gone asked first.
  it('a screen that Android made anew meanwhile asks nothing: the new one does, once, and opens', async () => {
    await setUp(true);
    getLockStore().update(() => ({ autoLockSeconds: 300 }));
    asked();
    await act(async () => to('background'));
    const said: unknown[] = [];
    const old = wallet!;
    await act(async () => {
      old.lock();
      void old.unlockWithBiometrics().then((r) => said.push(r.ok));
    });
    // Held open by a request of a site as the screen goes.
    void old.confirmWithBiometrics('x').then((r) => said.push(r));
    await cleanup();
    wallet = null;
    render(
      <WalletProvider>
        <Probe />
      </WalletProvider>,
    );
    await waitFor(() => expect(wallet?.status).toBe('locked'));
    let ok: boolean | null = null;
    await act(async () => {
      void wallet!.unlockWithBiometrics().then((r) => {
        ok = r.ok && r.commit();
      });
    });
    await act(async () => to('active'));
    await waitFor(() => expect(ok).toBe(true));
    expect(said).toEqual([false, false]);
    expect(asked()).toBe(1);
  });
});
