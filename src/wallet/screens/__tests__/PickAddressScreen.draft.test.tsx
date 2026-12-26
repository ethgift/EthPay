/**
 * At the first run, the checked phrase that the import screen hands to 「使うアドレスを選んでください」 (importDraft) is
 * let go when the wallet locks and when that screen goes (audit A2-L13; from the PoC
 * docs/security/poc/2026-12-11/tests/F11-01-code/firstRunImportNoAwayLimit.test.tsx). The screen reads it once, as it
 * opens, and keeps its own copy. Away for longer than the auto-lock time, that copy and the wallet's pending import
 * go too, and the first run starts over (D107; the screens going back to the first one is (onboarding)/_layout's,
 * tested in onboardingRestartD107.test.tsx). A shorter time away keeps everything, as before.
 *
 * The real WalletProvider (first run: no vault, status 'new'), the real PickAddressScreen, importDraft and derivation.
 * Only platform edges are replaced (secure storage -> memory, no biometrics, router, the auth sheet, balances over the
 * network). The time away is moved on BOTH clocks the app reads, so it is a real time away, not a clock trick. The
 * words are made at run time and never printed.
 */
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { useEffect, useState } from 'react';
import { AppState, type AppStateStatus } from 'react-native';

import { setClockSource } from '@/core/guard/clock';
import { deriveAddresses, seedFromMnemonic } from '@/core/wallet/derive';
import { generateMnemonic } from '@/core/wallet/mnemonic';
import { wipe } from '@/core/wallet/wipe';
import { getSettingsStore } from '@/store/settings';
import { renderWithTheme } from '@/test/render';
import { importDraft } from '@/wallet/importDraft';
import { tellLocked, whenLocked } from '@/wallet/lockSignal';
import { useWallet, WalletProvider } from '@/wallet/WalletProvider';

import PickAddressScreen from '../PickAddressScreen';

jest.mock('@/wallet/appDriver', () => jest.requireActual('@/test/savedData'));
jest.mock('@/core/vault/secureStorage', () => {
  const { memoryStorage } = jest.requireActual('@/core/vault/storage');
  return { secureStorage: memoryStorage() };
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
const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn(), dismissTo: jest.fn(), canGoBack: () => true };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
// First run: nothing is asked (there is no PIN yet).
const mockAuthorize = jest.fn(async () => false);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
// No network: every address reads as empty.
jest.mock('@/core/tokens/balances', () => ({ fetchBalances: async () => ({}) }));
jest.mock('@/wallet/chainState', () => ({
  ...jest.requireActual('@/wallet/chainState'),
  getClient: () => ({}),
  useNetwork: () => [{ id: 'ethereum' }, () => {}],
}));
jest.mock('@/wallet/tokenState', () => ({ ...jest.requireActual('@/wallet/tokenState'), shownTokens: () => [] }));

// AppState: every listener the app registers (the provider's auto-lock among them) gets every change.
const listeners = new Set<(s: AppStateStatus) => void>();
const emit = (s: AppStateStatus) =>
  act(async () => {
    for (const h of [...listeners]) h(s);
  });

// Both clocks, moved together.
let wall = Date.UTC(2026, 11, 12, 9, 0, 0);
let mono = 7_000_000;
beforeAll(() => {
  jest.spyOn(AppState, 'addEventListener').mockImplementation(((type: string, h: (s: AppStateStatus) => void) => {
    if (type === 'change') listeners.add(h);
    return { remove: () => listeners.delete(h) };
  }) as never);
  setClockSource({ wall: () => wall, mono: () => ({ boot: 'b1', ms: mono }) });
});
afterAll(() => {
  setClockSource(null);
  jest.restoreAllMocks();
});

let wallet: ReturnType<typeof useWallet> | null = null;
function Probe() {
  const w = useWallet();
  useEffect(() => {
    wallet = w;
  });
  return null;
}

/** Takes the pick screen away (back to the import screen) while the provider stays. */
let closeScreen = () => {};
function Host() {
  const [open, setOpen] = useState(true);
  useEffect(() => {
    closeScreen = () => setOpen(false);
  });
  return open ? <PickAddressScreen /> : null;
}

/** The owner's words (stand-in for words typed or pasted), handed over as ImportScreen.finishWords does. */
function handOver(): string {
  const words = generateMnemonic(12);
  const seed = seedFromMnemonic(words);
  const [first] = deriveAddresses(seed, 0, 1);
  wipe(seed);
  importDraft.set(words);
  return `${first.address.slice(0, 6)} ・・ ${first.address.slice(-4)}`;
}

async function openPickAddress() {
  wallet = null;
  await renderWithTheme(
    <WalletProvider>
      <Probe />
      <Host />
    </WalletProvider>,
  );
  await waitFor(() => expect(wallet?.status).toBe('new'));
}

// Compared, not shown: a failure must not print the words.
const draftGone = () => importDraft.get() === null;

describe('PickAddressScreen and importDraft at the first run (audit A2-L13)', () => {
  beforeEach(() => {
    listeners.clear();
    importDraft.clear();
    jest.clearAllMocks();
  });

  it('an hour away: the auto-lock lets the shared copy go, and the screen’s own copy and the pending import go too (D107)', async () => {
    const row = handOver();
    await openPickAddress();
    expect(getSettingsStore().get('autoLockSeconds')).toBe(60); // the default
    await screen.findByText(row);
    expect(screen.getByText('1 つを追加する')).toBeTruthy();

    let locks = 0;
    const off = whenLocked(() => locks++);
    await emit('background');
    wall += 60 * 60_000;
    mono += 60 * 60_000;
    await emit('active');
    off();

    // The auto-lock ran (lockFor -> tellLocked), and the shared copy is gone with it.
    expect(locks).toBeGreaterThanOrEqual(1);
    expect(draftGone()).toBe(true);
    // The first run starts over: the screen's own copy goes (its list with it), and nothing is pending (D107).
    expect(wallet!.status).toBe('new');
    expect(wallet!.setupRound).toBe(1);
    expect(screen.queryByText(row)).toBeNull();
    expect(screen.queryByText('1 つを追加する')).toBeNull();
    expect(screen.getByText('もう一度、言葉を入れてください')).toBeTruthy();
  });

  it('away for less than the auto-lock time: the screen and its list stay, as before (D51)', async () => {
    const row = handOver();
    await openPickAddress();
    await screen.findByText(row);
    await emit('background');
    wall += 50_000;
    mono += 50_000;
    await emit('active');
    expect(wallet!.setupRound).toBe(0);
    expect(screen.getByText(row)).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByText('1 つを追加する'));
    });
    expect(mockRouter.push).toHaveBeenCalledWith('/pin-setup');
    expect(wallet!.hasPending()).toBe(true);
  });

  it('the words picked, on the PIN step, then an hour away: the pending import is let go (D107)', async () => {
    const row = handOver();
    await openPickAddress();
    await screen.findByText(row);
    await act(async () => {
      fireEvent.press(screen.getByText('1 つを追加する'));
    });
    expect(wallet!.hasPending()).toBe(true);
    await emit('background');
    wall += 60 * 60_000;
    mono += 60 * 60_000;
    await emit('active');
    expect(wallet!.hasPending()).toBe(false);
    await expect(wallet!.finishSetup('135790')).rejects.toThrow('Nothing to set up.');
  });

  it('the lock signal alone (no time away) takes the shared copy only: the screen keeps its list and adds with its own copy', async () => {
    const row = handOver();
    await openPickAddress();
    await screen.findByText(row);

    await act(async () => {
      tellLocked();
    });
    expect(draftGone()).toBe(true);
    expect(screen.getByText(row)).toBeTruthy();
    expect(screen.queryByText('もう一度、言葉を入れてください')).toBeNull();

    // The owner, back from fetching the paper, adds: the words go on to the PIN setup as before.
    await act(async () => {
      fireEvent.press(screen.getByText('1 つを追加する'));
    });
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockRouter.push).toHaveBeenCalledWith('/pin-setup');
    expect(wallet!.hasPending()).toBe(true);
  });

  it('the screen goes without adding: the shared copy goes with it', async () => {
    const row = handOver();
    await openPickAddress();
    await screen.findByText(row);
    expect(draftGone()).toBe(false);

    let locks = 0;
    const off = whenLocked(() => locks++);
    await act(async () => {
      closeScreen();
    });
    off();

    expect(screen.queryByText(row)).toBeNull();
    expect(locks).toBe(0); // no lock: the screen going is what lets it go
    expect(draftGone()).toBe(true);
  });
});
