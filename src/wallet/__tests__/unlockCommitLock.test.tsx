/**
 * Audit A2-L36 (docs/security/AUDIT_2026-12-11.md): an unlock with the PIN reached the wallet only after the PIN
 * pad's done ring (50 ms before the check, 650 ms after it), and until then the wallet held nothing to lock. When
 * the app left in that time, the auto-lock (on 'background' with 「すぐ」, on 'active' after the time away) found
 * nothing open, and the late commit opened the wallet after the return, whatever the setting. The same went for
 * the first PIN, set in a first run. Now every lock is counted, the lock screens take the count as the last digit
 * is typed, and an unlock that a lock overtook stays locked: its key goes as the lock comes, the ring still plays,
 * and the lock screen starts over.
 *
 * 2026-12-18 (the owner asked whether the 1-2 s from the PIN to the home screen could be shorter): the lock screen
 * now takes the audit's first fix as well: the wallet opens as soon as the vault accepts the PIN, and the done ring
 * plays after, on the opening cover (wallet/openingCover), over the home screen being drawn. A leave in the ring then
 * finds the wallet open, and the auto-lock locks it as on any screen of the wallet. A lock in the check itself
 * (before the vault's answer) is still caught by the count: no wallet opens, no ring plays, and the pad starts over.
 * The first run's PIN setup keeps the ring before the commit (unchanged).
 *
 * Adapted from docs/security/poc/2026-12-11/tests/F00-02-code/lockCommitPausedTimers.test.tsx. Real WalletProvider,
 * LockScreen, PinSetupScreen and PinPad. Android's order is modelled with Jest's fake timers (only setTimeout and
 * setInterval are faked): RN pauses JS timers while the app is away, and on return sends 'active' before the paused
 * timers run (JavaTimerManager, AppStateModule). So the timers do not move between 'background' and 'active', and
 * move right after 'active'.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { useEffect, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import PinSetupScreen from '@/app/(onboarding)/pin-setup';
import LockScreen from '@/app/lock';
import { setClockSource } from '@/core/guard/clock';
import { Vault, type VaultSession } from '@/core/vault/vault';
import { getSettingsStore } from '@/store/settings';
import { forgetAddresses } from '@/test/forgetAddresses';
import { renderWithTheme } from '@/test/render';
import { lockedNow } from '@/wallet/lockSignal';
import { openingCover } from '@/wallet/openingCover';
import { trustedNow } from '@/wallet/unlockClock';

import { useWallet, WalletProvider } from '../WalletProvider';
import { getLockStore } from '@/wallet/protectedStores';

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
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter }));

const storage = () => jest.requireMock('@/core/vault/secureStorage') as { __reset(): void };

const handlers: ((s: AppStateStatus) => void)[] = [];
jest.spyOn(AppState, 'addEventListener').mockImplementation(((type: string, h: (s: AppStateStatus) => void) => {
  if (type === 'change') handlers.push(h);
  return { remove: () => handlers.splice(handlers.indexOf(h) >>> 0, 1) };
}) as never);
const appState = (s: AppStateStatus) => handlers.slice().forEach((h) => h(s));

let wall = Date.UTC(2026, 11, 12, 9, 0, 0);
let mono = 7_000_000;
const away = (ms: number) => {
  wall += ms;
  mono += ms;
};
beforeAll(() => setClockSource({ wall: () => wall, mono: () => ({ boot: 'b7', ms: mono }) }));
afterAll(() => setClockSource(null));
jest.mock('@/core/guard/clock', () => {
  const real = jest.requireActual('@/core/guard/clock');
  return { ...real, clockIsStrong: true, onClockSet: () => () => {} };
});

// Every data key the vault hands out (a PIN unlock, the first run's new vault), to see when it is wiped.
const sessions: VaultSession[] = [];
const realUnlock = Vault.prototype.unlockWithPin;
const realCreate = Vault.prototype.create;
jest.spyOn(Vault.prototype, 'unlockWithPin').mockImplementation(async function (this: Vault, pin: string) {
  const r = await realUnlock.call(this, pin);
  if (r.ok) sessions.push(r.session);
  return r;
});
jest.spyOn(Vault.prototype, 'create').mockImplementation(async function (this: Vault, pin: string) {
  const s = await realCreate.call(this, pin);
  sessions.push(s);
  return s;
});
// The Face ID / fingerprint prompt, when it is on: cancelled each time.
const bioPrompt = jest.spyOn(Vault.prototype, 'unlockWithBiometrics').mockResolvedValue({ ok: false, reason: 'cancelled' });
const lastKey = () => sessions[sessions.length - 1];

let wallet: ReturnType<typeof useWallet> | null = null;
let showSetup: () => void = () => {};
function Harness() {
  const w = useWallet();
  const [setup, setSetup] = useState(false);
  useEffect(() => {
    wallet = w;
    showSetup = () => setSetup(true);
  });
  // As the guards in src/app/_layout.tsx: the lock screen while locked, the PIN setup in a first run.
  if (w.status === 'locked') return <LockScreen />;
  return w.status === 'new' && setup ? <PinSetupScreen /> : null;
}

const PIN = '135790';
const HOURS_3 = 3 * 60 * 60 * 1000;

/** Lets promises settle (memory storage, the KDF chain) without moving the fake timers. */
async function settle(rounds = 30) {
  for (let i = 0; i < rounds; i++) await act(async () => {});
}
/** Moves only the (fake) timers: what the next frame does on Android after a resume. */
async function frames(ms: number) {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
  await settle();
}
async function typeDigits(digits: string) {
  for (const d of digits) {
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: d }));
    });
  }
}

/** A new install: no vault yet. */
async function start() {
  storage().__reset();
  forgetAddresses();
  sessions.length = 0;
  wallet = null;
  await renderWithTheme(
    <WalletProvider>
      <Harness />
    </WalletProvider>,
  );
  await settle();
  await frames(10);
  expect(wallet!.status).toBe('new');
}

let accountId = '';
/** A wallet set up, then locked: the lock screen with its PIN pad. */
async function lockedWallet(autoLockSeconds: number, biometrics = false) {
  getSettingsStore().set('biometrics', false);
  await start();
  await act(async () => {
    wallet!.startNewWallet();
    (await wallet!.finishSetup(PIN)).commit();
  });
  await settle();
  expect(wallet!.status).toBe('unlocked');
  accountId = wallet!.accounts.accounts[0].id;
  getLockStore().update(() => ({ autoLockSeconds }));
  getSettingsStore().set('biometrics', biometrics);
  bioPrompt.mockClear();
  await act(async () => wallet!.lock());
  await settle();
  await frames(10);
  expect(wallet!.status).toBe('locked');
  expect(screen.getByRole('button', { name: '1' })).toBeTruthy();
}

/**
 * The owner types the right PIN; the vault accepts it after the 50 ms wait, and the wallet opens at once. The 650 ms
 * ring now plays on the opening cover (not part of this harness: src/app/_layout.tsx draws it).
 */
async function typeRightPin() {
  await typeDigits(PIN);
  await frames(50);
  expect(wallet!.status).toBe('unlocked');
  expect(openingCover.ring()).toBe(true);
}

/** First run up to the PIN asked again: the first entry taken, the pad waiting for the same six digits. */
async function firstRun(autoLockSeconds: number) {
  getSettingsStore().set('biometrics', false);
  await start();
  getLockStore().update(() => ({ autoLockSeconds }));
  await act(async () => {
    wallet!.startNewWallet();
    showSetup();
  });
  await settle();
  await typeDigits(PIN);
  await frames(50);
  expect(screen.getByText('もう一度入れてください')).toBeTruthy();
}

/** The lock screen as one opened now: the pad empty and taking digits, and the right PIN opening the wallet. */
async function freshPadOpensWithPin() {
  expect(wallet!.status).toBe('locked');
  expect(screen.getByText('EthPay のパスコード')).toBeTruthy();
  await typeDigits(PIN.slice(0, 1));
  expect(screen.getByLabelText('6桁のうち1桁入力済み')).toBeTruthy();
  await typeDigits(PIN.slice(1));
  await frames(50);
  expect(wallet!.status).toBe('unlocked');
}

beforeEach(() => {
  jest.useFakeTimers({
    doNotFake: ['nextTick', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'performance', 'Date', 'hrtime', 'requestAnimationFrame', 'cancelAnimationFrame', 'requestIdleCallback', 'cancelIdleCallback'],
  });
});
afterEach(async () => {
  openingCover.drop();
  try {
    await screen.unmount();
  } catch {
    // nothing rendered
  }
  jest.useRealTimers();
});

describe('A2-L36: an unlock that a lock overtook stays locked', () => {
  it('「すぐ」: a leave in the done ring locks the wallet and wipes its key as the app goes, and it is still locked after the return', async () => {
    await lockedWallet(0);
    await typeRightPin();
    await act(async () => appState('background'));
    // The key leaves memory as the app goes (M1), not when it comes back.
    expect(wallet!.status).toBe('locked');
    expect(lastKey().locked).toBe(true);
    away(HOURS_3);
    await act(async () => appState('active'));
    await frames(700); // the paused ring ends now
    expect(wallet!.status).toBe('locked');
    await expect(wallet!.withSigningKey(accountId, async () => 'key in hand')).rejects.toThrow('Locked.');
    await freshPadOpensWithPin();
  });

  it('60 s: the same leave, 3 h away: locked on return', async () => {
    await lockedWallet(60);
    await typeRightPin();
    await act(async () => appState('background'));
    away(HOURS_3);
    await act(async () => appState('active'));
    expect(wallet!.status).toBe('locked');
    expect(lastKey().locked).toBe(true);
    await frames(700);
    expect(wallet!.status).toBe('locked');
    await expect(wallet!.withSigningKey(accountId, async () => 'key in hand')).rejects.toThrow('Locked.');
    await freshPadOpensWithPin();
  });

  it.each([0, 60])('a leave right on the sixth digit, before the check starts (%i s), 3 h away: locked on return', async (seconds) => {
    await lockedWallet(seconds);
    await typeDigits(PIN);
    await act(async () => appState('background'));
    away(HOURS_3);
    await act(async () => appState('active'));
    await frames(50); // the check runs only now, after the lock
    // The vault said yes, but the key is wiped already: no wallet opens, no ring plays, and the pad starts over.
    expect(lastKey().locked).toBe(true);
    expect(wallet!.status).toBe('locked');
    expect(openingCover.get()).toBe(false);
    expect(screen.queryByLabelText('確認しました')).toBeNull();
    expect(screen.getByLabelText('6桁のうち0桁入力済み')).toBeTruthy();
    await frames(700);
    expect(wallet!.status).toBe('locked');
    await freshPadOpensWithPin();
  });

  it('first run, 「すぐ」 saved: the ring after the PIN is set still counts as on a new phone (A4-J181); 3 h away goes to the lock screen, and that PIN opens it', async () => {
    await firstRun(0);
    await typeDigits(PIN);
    await frames(50);
    expect(screen.getByLabelText('確認しました')).toBeTruthy();
    expect(wallet!.status).toBe('new');
    await act(async () => appState('background'));
    expect(lastKey().locked).toBe(false);
    away(HOURS_3);
    await act(async () => appState('active'));
    expect(lastKey().locked).toBe(true);
    await frames(700);
    expect(wallet!.status).toBe('locked');
    // The wallet was saved: only opening it waits for the PIN.
    expect(wallet!.accounts.accounts).toHaveLength(1);
    await freshPadOpensWithPin();
  });

  it('first run: a leave right on the confirming sixth digit (60 s, 3 h away) goes to the lock screen too, with no words grant', async () => {
    await firstRun(60);
    await typeDigits(PIN);
    await act(async () => appState('background'));
    away(HOURS_3);
    await act(async () => appState('active'));
    await frames(50);
    expect(screen.getByLabelText('確認しました')).toBeTruthy();
    expect(lastKey().locked).toBe(true);
    await frames(700);
    expect(wallet!.status).toBe('locked');
    // After a lock, showing the words asks for the PIN again (R2-M1, D48), as after any lock.
    expect(wallet!.hasWordsGrant(wallet!.accounts.wallets[0].id)).toBe(false);
    await freshPadOpensWithPin();
  });

  it('with Face ID / fingerprint on, the lock screen that starts over asks for it first, as one opened now', async () => {
    await lockedWallet(60, true);
    expect(bioPrompt).toHaveBeenCalledTimes(1); // when the lock screen opened
    // A leave right on the sixth digit: the unlock the lock overtook is refused, and the pad starts over.
    await typeDigits(PIN);
    await act(async () => appState('background'));
    away(HOURS_3);
    await act(async () => appState('active'));
    await frames(50);
    await frames(700);
    expect(wallet!.status).toBe('locked');
    expect(bioPrompt).toHaveBeenCalledTimes(2);
  });
});

describe('A2-L36 controls: the unlocks the owner makes go through as before', () => {
  it('back within the 60 s setting during the ring: still unlocked', async () => {
    await lockedWallet(60, true);
    await typeRightPin();
    await act(async () => appState('background'));
    away(10_000);
    await act(async () => appState('active'));
    expect(wallet!.status).toBe('unlocked');
    await frames(700);
    expect(wallet!.status).toBe('unlocked');
    expect(lastKey().locked).toBe(false);
    expect(bioPrompt).toHaveBeenCalledTimes(1);
  });

  it('a lock while the lock screen waited, before the PIN was typed, does not stop the unlock', async () => {
    await lockedWallet(60);
    await act(async () => appState('background'));
    away(2 * 60_000);
    await act(async () => appState('active')); // the auto-lock runs with nothing open
    await typeRightPin();
    await frames(650);
    expect(wallet!.status).toBe('unlocked');
  });

  it('the ring ends before the leave: still unlocked, then 「すぐ」 locks on background', async () => {
    await lockedWallet(0);
    await typeRightPin();
    await frames(650);
    expect(wallet!.status).toBe('unlocked');
    await act(async () => appState('background'));
    expect(wallet!.status).toBe('locked');
  });

  it('first run with no leave: the PIN set opens the wallet after the ring, with the words grant for the backup', async () => {
    await firstRun(0);
    await typeDigits(PIN);
    await frames(50);
    await frames(650);
    expect(wallet!.status).toBe('unlocked');
    expect(wallet!.hasWordsGrant(wallet!.accounts.wallets[0].id)).toBe(true);
  });
});

// Audit A4-I111: the cover the first unlock had raised stayed up through a lock, and an unlock under it is drawn late: a
// lock in that moment left the pad at 「確認中」.
describe('A4-I111: a lock takes the opening cover away', () => {
  it('left before the home screen has drawn: no cover stands over the lock screen, and the next unlock raises its own', async () => {
    await lockedWallet(0);
    await typeRightPin();
    expect(openingCover.get()).toBe(true);
    await act(async () => appState('background'));
    expect(wallet!.status).toBe('locked');
    expect(openingCover.get()).toBe(false);
    await act(async () => appState('active'));
    await freshPadOpensWithPin();
    expect(openingCover.ring()).toBe(true);
  });
});

/**
 * Audit A4-I110: Android makes the screen anew when the font size, the display size or the language is changed. The new
 * WalletProvider starts locked; the old one ended without wiping its open key. The old one's end comes before the new
 * one's start or after it (audit A2-L48).
 */
describe('A4-I110: the screen is made anew', () => {
  it('the open key goes with the screen that held it', async () => {
    await lockedWallet(60);
    await typeRightPin();
    expect(lastKey().locked).toBe(false);
    expect(trustedNow()).not.toBeNull();
    const old = wallet!;
    await screen.unmount();
    expect(lastKey().locked).toBe(true);
    expect(trustedNow()).toBeNull();
    await expect(old.withSigningKey(accountId, async () => 'key in hand')).rejects.toThrow('Locked.');
    // Not a lock: a site's transaction that waits is asked about in the new screen (D121).
    expect(lockedNow()).toBe(false);
  });

  it('a PIN still being checked then opens nothing in the screen that has gone', async () => {
    await lockedWallet(60);
    const old = wallet!;
    const before = sessions.length;
    let opened: boolean | null = null;
    const checking = old.unlockWithPin(PIN).then((r) => (opened = r.ok && r.commit()));
    await screen.unmount();
    await checking;
    expect(sessions).toHaveLength(before + 1);
    expect(lastKey().locked).toBe(true);
    expect(opened).toBe(false);
    expect(trustedNow()).toBeNull();
  });

  it("the old screen's late end leaves what the new one has opened", async () => {
    await lockedWallet(60);
    await typeRightPin();
    const oldKey = lastKey();
    const endOld = screen.unmount;
    let fresh: ReturnType<typeof useWallet> | null = null;
    function NewScreen() {
      const w = useWallet();
      useEffect(() => {
        fresh = w;
      });
      return null;
    }
    const now = () => fresh!;
    await renderWithTheme(
      <WalletProvider>
        <NewScreen />
      </WalletProvider>,
    );
    await settle();
    await frames(10);
    expect(now().status).toBe('locked');
    await act(async () => {
      const r = await now().unlockWithPin(PIN);
      if (r.ok) r.commit();
    });
    await settle();
    await frames(10);
    const newKey = lastKey();
    expect(newKey).not.toBe(oldKey);
    expect(now().addressStatus(accountId)).toBe('ok');
    await endOld();
    expect(oldKey.locked).toBe(true);
    expect(newKey.locked).toBe(false);
    expect(trustedNow()).not.toBeNull();
    expect(now().addressStatus(accountId)).toBe('ok');
    expect(await now().withSigningKey(accountId, async () => 'key in hand')).toBe('key in hand');
  });
});
