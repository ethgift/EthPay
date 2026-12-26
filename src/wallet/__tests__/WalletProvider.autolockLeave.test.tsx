/**
 * Audit A2-L58 (docs/security/AUDIT_2026-12-11.md): the auto-lock took the moment the app left when its 'background'
 * handler ran on the JS thread. A connected site that keeps that thread busy as the owner leaves (A2-L18) delays the
 * handler, and the time it was busy was not counted as time away: the wallet stayed open that much longer. Now
 * modules/ethpay-guard takes the moment on Android's main thread as the app goes (onHostPause, numbered), and the
 * auto-lock counts from the earlier of that record and its own moment.
 *
 * Adapted from docs/security/poc/2026-12-11/tests/G02-02-code/autoLockBusyThread.test.tsx. The PoC's real busy thread
 * (a 128 KiB personal_sign read) is played by the test's clock: the native record is taken, the clock moves on, and
 * only then does the JS side see 'background', as React Native delivers it once the thread is free. Real
 * WalletProvider; only the platform edges are replaced, as in WalletProvider.autolock.test.tsx. The PIN is made at
 * run time and kept in memory only.
 */
import { act, render, waitFor } from '@testing-library/react-native';
import { useEffect } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { setClockSource, type ClockSource } from '@/core/guard/clock';
import { pinWeakness } from '@/core/vault/pinRules';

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
jest.mock('@/core/guard/clock', () => {
  const real = jest.requireActual('@/core/guard/clock');
  // As with modules/ethpay-guard in the app.
  return { ...real, clockIsStrong: true, onClockSet: () => () => {} };
});

const handlers: ((s: AppStateStatus) => void)[] = [];
jest.spyOn(AppState, 'addEventListener').mockImplementation(((type: string, h: (s: AppStateStatus) => void) => {
  if (type === 'change') handlers.push(h);
  return { remove: () => handlers.splice(handlers.indexOf(h) >>> 0, 1) };
}) as never);
/** The JS thread gets to an AppState change (React Native queues it there, to be run when the thread is free). */
const jsSees = (s: AppStateStatus) => act(async () => handlers.slice().forEach((h) => h(s)));

// The phone's clock and the one nobody can set, moved together (nothing is set by hand here).
const BOOT = 'a12';
let wall = Date.UTC(2026, 11, 12, 9, 0, 0);
let mono = 9_000_000;
const later = (ms: number) => {
  wall += ms;
  mono += ms;
};
/** What the native module's lastLeave() gives: the last leave, numbered, or an empty object before the first. */
type Leave = { n: number; boot: string; ms: number; wall: number };
let record: Leave | null = null;
let leaves = 0;
/** onHostPause on the main thread: the module takes the moment as the app goes, whatever the JS thread is doing. */
const nativeLeave = (changed: Partial<Leave> = {}) => {
  leaves += 1;
  record = { n: leaves, boot: BOOT, ms: mono, wall, ...changed };
};
const withLeave: ClockSource = { wall: () => wall, mono: () => ({ boot: BOOT, ms: mono }), leave: () => record ?? {} };
/** iOS, and an Android build made before the record: no leave function. */
const withoutLeave: ClockSource = { wall: () => wall, mono: () => ({ boot: BOOT, ms: mono }) };
afterAll(() => setClockSource(null));

let wallet: ReturnType<typeof useWallet> | null = null;
function Probe() {
  const w = useWallet();
  useEffect(() => {
    wallet = w;
  });
  return null;
}
/** A throwaway PIN, in memory only: one the vault takes (not an easy one, audit L1). */
function throwawayPin(): string {
  for (;;) {
    const p = String(100000 + Math.floor(Math.random() * 900000));
    if (!pinWeakness(p)) return p;
  }
}
const PIN = throwawayPin();

async function setUp(autoLockSeconds: number) {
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

const MIN = 60_000;

describe('the auto-lock counts from the moment the app left (A2-L58)', () => {
  beforeEach(() => {
    setClockSource(withLeave);
  });

  it('the JS thread busy 20 s as the app leaves, back 45 s later: 65 s away locks with the 60 s setting', async () => {
    await setUp(60);
    nativeLeave(); // the owner leaves while a connected site's request is being read...
    later(20_000); // ...which keeps the JS thread for 20 s
    await jsSees('background');
    later(45_000);
    await jsSees('active');
    expect(wallet!.status).toBe('locked');
    expect(wallet!.lockReason).toBeNull();
  });

  it('the thread free as the app leaves: 59 s away stays unlocked and 61 s locks, as before', async () => {
    await setUp(60);
    nativeLeave();
    await jsSees('background');
    later(59_000);
    await jsSees('active');
    expect(wallet!.status).toBe('unlocked');
    later(MIN);
    nativeLeave();
    await jsSees('background');
    later(61_000);
    await jsSees('active');
    expect(wallet!.status).toBe('locked');
    expect(wallet!.lockReason).toBeNull();
  });

  it('a record is used once: a later leave with no new record counts from the JS moment', async () => {
    await setUp(60);
    nativeLeave(); // at t0
    await jsSees('background');
    later(10_000);
    await jsSees('active'); // back at +10 s
    expect(wallet!.status).toBe('unlocked');
    later(30_000);
    await jsSees('background'); // +40 s, and no new record
    later(40_000);
    await jsSees('active'); // +80 s: 40 s away, not 80 s from the old record
    expect(wallet!.status).toBe('unlocked');
  });

  it('a record from another start of the phone is not used: counted from the JS moment, as before', async () => {
    await setUp(60);
    nativeLeave({ boot: 'a11' });
    later(20_000);
    await jsSees('background');
    later(45_000);
    await jsSees('active');
    expect(wallet!.status).toBe('unlocked');
  });

  it('a record later than the JS moment is not used: it cannot shorten the time away', async () => {
    await setUp(30);
    nativeLeave({ ms: mono + 30_000, wall: wall + 30_000 });
    await jsSees('background');
    later(45_000);
    await jsSees('active'); // 45 s away by the JS moment (15 s by the record)
    expect(wallet!.status).toBe('locked');
  });

  it('the race: "background" handled before the record is written; that late record never counts later', async () => {
    await setUp(60);
    nativeLeave();
    await jsSees('background');
    later(5_000);
    await jsSees('active');
    later(10 * MIN); // the record of that leave is now 10 minutes old
    await jsSees('background'); // the old record, already used: the JS moment
    nativeLeave(); // the hook runs a moment later
    later(45_000);
    await jsSees('active');
    expect(wallet!.status).toBe('unlocked'); // 45 s, not 10 minutes
    later(10 * MIN);
    await jsSees('background'); // the same race again: the record written late last time is not used
    nativeLeave();
    later(45_000);
    await jsSees('active');
    expect(wallet!.status).toBe('unlocked'); // 45 s, not 10 minutes 45 s
  });

  it('a record taken before the wallet was opened in this run is not used', async () => {
    nativeLeave(); // a leave before this WalletProvider was there
    later(10 * MIN);
    await setUp(60);
    await jsSees('background'); // before this leave's record is written
    later(45_000);
    await jsSees('active');
    expect(wallet!.status).toBe('unlocked');
  });

  it('no leave function (iOS, a build made before): counted from the JS moment, as before', async () => {
    setClockSource(withoutLeave);
    await setUp(60);
    nativeLeave(); // nothing reads it
    later(20_000);
    await jsSees('background');
    later(45_000);
    await jsSees('active');
    expect(wallet!.status).toBe('unlocked');
  });

  it('"immediately" still locks as the JS side sees "background"', async () => {
    await setUp(0);
    nativeLeave();
    later(20_000);
    await jsSees('background');
    expect(wallet!.status).toBe('locked');
    await jsSees('active');
    expect(wallet!.status).toBe('locked');
  });
});
