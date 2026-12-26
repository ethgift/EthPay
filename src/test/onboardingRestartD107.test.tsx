/**
 * D107 (audit A2-L13): when the first run is started over (away for longer than the auto-lock time before the PIN
 * was set: WalletProvider's setupRound moves), the first-run screens go back to the first one, and the PIN step, if
 * it is still there, takes no PIN for a wallet that is no longer pending. The time away itself is tested on the real
 * WalletProvider in src/wallet/__tests__/WalletProvider.firstRunD107.test.tsx.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { useEffect, useState, type ComponentType } from 'react';

import OnboardingLayout from '@/app/(onboarding)/_layout';
import PinSetupScreen from '@/app/(onboarding)/pin-setup';
import { renderWithTheme } from '@/test/render';

const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn(), dismissTo: jest.fn() };
jest.mock('expo-router', () => {
  const Stack = Object.assign(({ children }: { children?: unknown }) => children ?? null, {
    Protected: ({ children }: { children?: unknown }) => children ?? null,
    Screen: () => null,
  });
  return { Stack, useRouter: () => mockRouter, router: mockRouter };
});
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
const mockWallet = {
  status: 'new' as 'new' | 'unlocked',
  backupWalletId: null,
  setupRound: 0,
  hasPending: () => true,
  finishSetup: jest.fn(async () => ({ needsBackup: false, commit: () => true })),
  lockCount: () => 0,
  confirmingSetup: jest.fn(() => 0),
};
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));

/** Draws a screen and lets the test draw it again, as a change of the wallet's state would. */
let redraw = () => {};
function Host({ of: Of }: { of: ComponentType }) {
  const [, setN] = useState(0);
  useEffect(() => {
    redraw = () => setN((n) => n + 1);
  });
  return <Of />;
}

beforeEach(() => {
  jest.clearAllMocks();
  mockWallet.status = 'new';
  mockWallet.setupRound = 0;
});

describe('(onboarding)/_layout', () => {
  it('goes back to the first screen when the first run starts over, and not before', async () => {
    await renderWithTheme(<Host of={OnboardingLayout} />);
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
    mockWallet.setupRound = 1;
    await act(async () => redraw());
    expect(mockRouter.dismissTo).toHaveBeenCalledTimes(1);
    expect(mockRouter.dismissTo).toHaveBeenCalledWith('/welcome');
    // Rendered again for anything else: not again.
    await act(async () => redraw());
    expect(mockRouter.dismissTo).toHaveBeenCalledTimes(1);
  });

  it('not once the wallet is set up (the backup steps share the group)', async () => {
    mockWallet.status = 'unlocked';
    await renderWithTheme(<Host of={OnboardingLayout} />);
    mockWallet.setupRound = 1;
    await act(async () => redraw());
    expect(mockRouter.dismissTo).not.toHaveBeenCalled();
  });
});

describe('the PIN step tells the wallet when the PIN is set (A2-L36 over D107)', () => {
  /** Types six digits on the number pad and lets the PIN pad finish with them. */
  async function enter(pin: string) {
    for (const d of pin) {
      await act(async () => {
        fireEvent.press(screen.getByRole('button', { name: d }));
      });
    }
    await act(async () => {
      await new Promise((r) => setTimeout(r, 80));
    });
  }

  it('the confirming sixth digit says so; a mismatch takes it back', async () => {
    await renderWithTheme(<Host of={PinSetupScreen} />);
    await enter('135790');
    expect(mockWallet.confirmingSetup).not.toHaveBeenCalled();
    await enter('135791');
    // The mismatch hands back the lock count taken at the digit, so a lock in between counts (review of D107).
    expect(mockWallet.confirmingSetup.mock.calls).toEqual([[true], [false, 0]]);
    await enter('135790');
    await enter('135790');
    expect(mockWallet.confirmingSetup).toHaveBeenLastCalledWith(true);
    expect(mockWallet.finishSetup).toHaveBeenCalledTimes(1);
  });
});

describe('the PIN step after a new start', () => {
  it('shows no number pad: only the way back to the first screen', async () => {
    await renderWithTheme(<Host of={PinSetupScreen} />);
    expect(screen.getByText('EthPay のパスコードを決めてください')).toBeTruthy();
    mockWallet.setupRound = 1;
    await act(async () => redraw());
    expect(screen.queryByText('EthPay のパスコードを決めてください')).toBeNull();
    expect(screen.queryByRole('button', { name: '1' })).toBeNull();
    expect(mockWallet.finishSetup).not.toHaveBeenCalled();
  });
});
