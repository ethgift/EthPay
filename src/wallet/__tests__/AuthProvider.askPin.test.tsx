/**
 * Audit L3: the PIN-only sheet for turning biometric unlock on or off. The fingerprint never stands in for the
 * PIN there; a wrong PIN keeps the sheet up with the PIN pad's message; the capture guard is on while it is up.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import { BioChangedSheet } from '@/components/wallet/BioChangedSheet';
import type { PinResult } from '@/components/wallet/PinPad';
import { getSettingsStore } from '@/store/settings';
import { renderWithTheme } from '@/test/render';

import { AuthProvider, useAskPin } from '../AuthProvider';

const mockCapture: string[] = [];
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async (key: string) => void mockCapture.push(`prevent ${key}`),
  allowScreenCaptureAsync: async (key: string) => void mockCapture.push(`allow ${key}`),
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
const mockWallet = { confirmWithBiometrics: jest.fn(async () => true), checkPin: jest.fn(async () => ({ ok: true })) };
jest.mock('../WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));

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

beforeEach(() => {
  mockCapture.length = 0;
  jest.clearAllMocks();
});

describe('L3: askPin', () => {
  it('asks for the PIN itself (no fingerprint), keeps the sheet up on a wrong one, and is done on the right one', async () => {
    let askPin: ReturnType<typeof useAskPin> | null = null;
    function Grab() {
      askPin = useAskPin();
      return null;
    }
    await renderWithTheme(
      <AuthProvider>
        <Grab />
      </AuthProvider>,
    );
    const onPin = jest.fn(async (pin: string): Promise<PinResult> => (pin === '135790' ? { kind: 'ok' } : { kind: 'wrong' }));
    let done: Promise<boolean> | null = null;
    await act(async () => {
      done = askPin!('指紋・顔での解除をオンにします。', onPin);
    });
    expect(mockWallet.confirmWithBiometrics).not.toHaveBeenCalled();
    expect(mockWallet.checkPin).not.toHaveBeenCalled();
    expect(screen.getByText('指紋・顔での解除をオンにします。')).toBeTruthy();
    expect(mockCapture).toEqual(['prevent pin:auth-sheet']);

    await enter('000000');
    expect(onPin).toHaveBeenLastCalledWith('000000');
    expect(screen.getByText('番号がちがいます')).toBeTruthy();
    await enter('135790');
    await act(async () => {
      await new Promise((r) => setTimeout(r, 700));
    });
    await expect(done).resolves.toBe(true);
    expect(mockCapture).toEqual(['prevent pin:auth-sheet', 'allow pin:auth-sheet']);
  });
});

describe('the notice after the phone dropped the biometric key', () => {
  it('shows once, and goes when read', async () => {
    getSettingsStore().set('bioInvalidated', true);
    await renderWithTheme(<BioChangedSheet />);
    expect(screen.getByText(/スマホの指紋や顔の登録が変わったので/)).toBeTruthy();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: 'わかりました' }));
    });
    expect(getSettingsStore().get('bioInvalidated')).toBe(false);
  });
});
