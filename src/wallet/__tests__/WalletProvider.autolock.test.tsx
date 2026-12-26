/**
 * M1 (docs/security/AUDIT_2026-12-09.md, PoC lock/m1-autolock): the auto-lock in the real WalletProvider, driven by
 * a fake AppState and a clock whose two halves move apart: the phone's clock (which the owner, or a thief, can
 * set) and the clock nobody can set (modules/ethpay-guard). The time away is measured on the second, so setting
 * the first back, by a day or by a little less than the time away, no longer keeps the wallet open; a clock set
 * while away, or while open (M3, split screen), locks and says why (D83). Only the platform edges are replaced:
 * secure storage -> memory, a cheap Argon2, no biometrics.
 */
import { act, cleanup, render, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { setClockSource } from '@/core/guard/clock';

import { awayNow, lockedNow, whenBack } from '../lockSignal';
import { useWallet, WalletProvider } from '../WalletProvider';
import { getLockStore } from '@/wallet/protectedStores';

jest.mock('@/wallet/appDriver', () => jest.requireActual('@/test/savedData'));
jest.mock('@/core/vault/secureStorage', () => {
  const { memoryStorage } = jest.requireActual('@/core/vault/storage');
  return { secureStorage: memoryStorage() };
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

let onChange: ((s: AppStateStatus) => void) | null = null;
jest.spyOn(AppState, 'addEventListener').mockImplementation(((type: string, h: (s: AppStateStatus) => void) => {
  if (type === 'change') onChange = h;
  return { remove: () => {} };
}) as never);

// The phone's clock and the monotonic one, moved separately.
let wall = Date.UTC(2026, 11, 9, 12, 0, 0);
let mono = 5_000_000;
let broken = false;
let clockSet: (() => void) | null = null;
beforeAll(() =>
  setClockSource({
    wall: () => wall,
    mono: () => {
      if (broken) throw new Error('no clock');
      return { boot: 'a1', ms: mono };
    },
  }),
);
afterAll(() => setClockSource(null));
jest.mock('@/core/guard/clock', () => {
  const real = jest.requireActual('@/core/guard/clock');
  return {
    ...real,
    // As with modules/ethpay-guard in the app.
    clockIsStrong: true,
    onClockSet: (f: () => void) => {
      clockSet = f;
      return () => {};
    },
  };
});

let wallet: ReturnType<typeof useWallet> | null = null;
function Probe() {
  const w = useWallet();
  useEffect(() => {
    wallet = w;
  });
  return null;
}
const PIN = '135790';

async function setUp(autoLockSeconds: number) {
  // One wallet on screen, as in the app: of two, the probe would speak for whichever drew last.
  await cleanup();
  wallet = null;
  render(
    <WalletProvider>
      <Probe />
    </WalletProvider>,
  );
  await waitFor(() => expect(['new', 'locked']).toContain(wallet?.status));
  getLockStore().update(() => ({ autoLockSeconds }));
  // The vault (in memory) outlives one test: the first test sets it up, later ones unlock it with the PIN.
  await act(async () => {
    if (wallet!.status === 'new') {
      wallet!.startNewWallet();
      (await wallet!.finishSetup(PIN)).commit();
    } else {
      const r = await wallet!.unlockWithPin(PIN);
      if (!r.ok) throw new Error('unlock failed');
      r.commit();
    }
  });
  await waitFor(() => expect(wallet?.status).toBe('unlocked'));
}

/** Leaves, lets `realMs` really go by while the phone's clock is set by `setBy`, and comes back. */
async function leaveAndReturn(realMs: number, setBy = 0, state: AppStateStatus = 'background') {
  await act(async () => onChange!(state));
  mono += realMs;
  wall += realMs + setBy;
  await act(async () => onChange!('active'));
  return wallet!.status;
}

const MIN = 60_000;
const HOUR = 60 * MIN;

describe('auto-lock on the clock nobody can set (M1)', () => {
  beforeEach(() => {
    broken = false;
  });

  it('2 minutes away with the 60 s setting locks, and says nothing more', async () => {
    await setUp(60);
    expect(await leaveAndReturn(2 * MIN)).toBe('locked');
    expect(wallet!.lockReason).toBeNull();
  });

  it('a short time away within the setting stays unlocked', async () => {
    await setUp(15 * 60);
    expect(await leaveAndReturn(5 * MIN)).toBe('unlocked');
  });

  it('"immediately": 3 hours away with the date set a day back locks, and says the clock changed', async () => {
    await setUp(0);
    expect(await leaveAndReturn(3 * HOUR, -24 * HOUR)).toBe('locked');
  });

  it('15 minutes: 5 hours away with the date set a day back locks', async () => {
    await setUp(15 * 60);
    expect(await leaveAndReturn(5 * HOUR, -24 * HOUR)).toBe('locked');
    expect(wallet!.lockReason).toBe('clock');
  });

  it('15 minutes: an hour away with the clock set back 59 min 30 s (30 s by the phone) locks', async () => {
    await setUp(15 * 60);
    expect(await leaveAndReturn(HOUR, -(59 * MIN + 30_000))).toBe('locked');
  });

  it('15 minutes: 30 real seconds with the clock set forward a day locks too (it was set)', async () => {
    await setUp(15 * 60);
    expect(await leaveAndReturn(30_000, 24 * HOUR)).toBe('locked');
    expect(wallet!.lockReason).toBe('clock');
  });

  it('the network setting the time by a few seconds does not count as set', async () => {
    await setUp(15 * 60);
    expect(await leaveAndReturn(MIN, 5_000)).toBe('unlocked');
  });

  it('"immediately": the keys go when the app goes to the background, before it comes back', async () => {
    await setUp(0);
    await act(async () => onChange!('background'));
    expect(wallet!.status).toBe('locked');
    await expect(wallet!.withSigningKey('any', async () => 1)).rejects.toThrow('Locked.');
    await act(async () => onChange!('active'));
  });

  it('"immediately": a moment of inactive (a Face ID prompt) does not lock until it is back', async () => {
    await setUp(0);
    await act(async () => onChange!('inactive'));
    expect(wallet!.status).toBe('unlocked');
    await act(async () => onChange!('active'));
    expect(wallet!.status).toBe('locked');
  });

  it('a clock that cannot be read locks', async () => {
    await setUp(15 * 60);
    await act(async () => onChange!('background'));
    broken = true;
    await act(async () => onChange!('active'));
    expect(wallet!.status).toBe('locked');
  });

  it('M3: set forward a day while open (split screen) locks at once', async () => {
    await setUp(15 * 60);
    wall += 25 * HOUR;
    await act(async () => clockSet!());
    expect(wallet!.status).toBe('locked');
    expect(wallet!.lockReason).toBe('clock');
  });

  it('M3: the network setting the time by 5 s while open does not lock', async () => {
    await setUp(15 * 60);
    wall += 5_000;
    await act(async () => clockSet!());
    expect(wallet!.status).toBe('unlocked');
  });

  it('what waits for the app to be back is told only once it is decided whether to lock (audit C264)', async () => {
    const lockedWhenTold: boolean[] = [];
    whenBack(() => lockedWhenTold.push(lockedNow()));
    await setUp(60);
    await act(async () => onChange!('background'));
    expect(awayNow()).toBe(true);
    // The way back on an iPhone: not yet.
    await act(async () => onChange!('inactive'));
    expect(awayNow()).toBe(true);
    wall += 2 * MIN;
    mono += 2 * MIN;
    await act(async () => onChange!('active'));
    expect(awayNow()).toBe(false);
    await setUp(15 * 60);
    expect(await leaveAndReturn(MIN)).toBe('unlocked');
    expect(lockedWhenTold).toEqual([true, false]);
  });

  it('unlocking again clears the reason', async () => {
    await setUp(15 * 60);
    wall += 25 * HOUR;
    await act(async () => clockSet!());
    expect(wallet!.lockReason).toBe('clock');
    await setUp(15 * 60);
    expect(wallet!.lockReason).toBeNull();
  });
});
