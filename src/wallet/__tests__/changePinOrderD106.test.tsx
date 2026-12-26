/**
 * D106 (audit A2-L12, docs/security/AUDIT_2026-12-11.md): 暗証番号の変更 checked the current PIN in its first step
 * only, so a phone left on its 新しいパスコード step let whoever picked it up set a PIN of their own. The steps are now
 * 新しいパスコード → もう一度入れてください → いまのパスコード, and the PIN is changed only as the current one is found right,
 * at that last step. A phone left at any step changes nothing without the current PIN; a wrong one counts as on the
 * lock screen (D53). The weak-PIN sheet's 「変える」 opens the same screen (D54).
 *
 * With the wallet, router, toast and screen-capture mocks of src/test/pinChoice.test.tsx. The audit's own scene, on the
 * real WalletProvider, is changePinOrderD106.wallet.test.tsx.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { AccessibilityInfo } from 'react-native';

import ChangePinScreen from '@/app/settings/pin';
import { WEAK_PIN_TEXT } from '@/core/vault/pinRules';
import { renderWithTheme } from '@/test/render';

const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter, usePreventRemove: jest.fn() }));
const mockToast = { show: jest.fn() };
jest.mock('@/components/motion/Toast', () => ({ useToast: () => mockToast }));
jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
const mockWallet = {
  checkPin: jest.fn(async (_pin: string): Promise<{ ok: true } | { ok: false; reason: 'wrong' | 'wait'; waitMs: number }> => ({ ok: true })),
  changePin: jest.fn(async () => {}),
};
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));

beforeEach(() => {
  jest.clearAllMocks();
  mockWallet.checkPin.mockImplementation(async () => ({ ok: true }));
});

const CURRENT = '482913';
const NEW = '730561';
const OTHER = '964273';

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

/** Lets the PIN pad's done ring play out (650 ms); then the screen's onDone runs (the toast, and back). */
async function ring() {
  await act(async () => {
    await new Promise((r) => setTimeout(r, 700));
  });
}
// A change that went through ends with the ring: it ends inside its own test, not in the next one.
afterEach(async () => {
  if (mockWallet.changePin.mock.calls.length) await ring();
});

const at = (title: string, n: number) => {
  expect(screen.getByText(title)).toBeTruthy();
  expect(screen.getByLabelText(`3ステップのうち${n}番目`)).toBeTruthy();
};

describe('D106: new → again → current, changed as the current PIN is found right', () => {
  it('the steps, in that order; the current PIN is checked last, and only then is the PIN changed', async () => {
    await renderWithTheme(<ChangePinScreen />);
    at('新しいパスコード', 1);
    await enter(NEW);
    at('もう一度入れてください', 2);
    await enter(NEW);
    at('いまのパスコード', 3);
    expect(mockWallet.checkPin).not.toHaveBeenCalled();
    expect(mockWallet.changePin).not.toHaveBeenCalled();
    await enter(CURRENT);
    expect(mockWallet.checkPin).toHaveBeenCalledWith(CURRENT);
    expect(mockWallet.changePin).toHaveBeenCalledTimes(1);
    expect(mockWallet.changePin).toHaveBeenCalledWith(NEW);
    await ring();
    expect(mockToast.show).toHaveBeenCalledWith('パスコードを変えました');
    expect(mockRouter.back).toHaveBeenCalledTimes(1);
  });

  it('left at the last step: someone without the current PIN changes nothing, and it stays there', async () => {
    await renderWithTheme(<ChangePinScreen />);
    await enter(NEW);
    await enter(NEW);
    mockWallet.checkPin.mockResolvedValue({ ok: false, reason: 'wrong', waitMs: 0 });
    await enter(OTHER);
    expect(screen.getByText('番号がちがいます')).toBeTruthy();
    at('いまのパスコード', 3);
    expect(mockWallet.changePin).not.toHaveBeenCalled();
    await ring();
    expect(mockToast.show).not.toHaveBeenCalled();
    expect(mockRouter.back).not.toHaveBeenCalled();
  });

  it('a wait after wrong ones (D53) is said as on the lock screen; nothing is changed', async () => {
    await renderWithTheme(<ChangePinScreen />);
    await enter(NEW);
    await enter(NEW);
    mockWallet.checkPin.mockResolvedValueOnce({ ok: false, reason: 'wait', waitMs: 60_000 });
    await enter(OTHER);
    expect(mockWallet.changePin).not.toHaveBeenCalled();
    expect(screen.getByText('いまのパスコード')).toBeTruthy();
  });

  it('an easy new PIN is refused at once (audit L1), at the first step', async () => {
    await renderWithTheme(<ChangePinScreen />);
    await enter('199001');
    expect(screen.getByText(WEAK_PIN_TEXT)).toBeTruthy();
    at('新しいパスコード', 1);
  });

  it('a mismatch sends it back to the new PIN', async () => {
    await renderWithTheme(<ChangePinScreen />);
    await enter(NEW);
    await enter(OTHER);
    expect(screen.getByText('ちがう番号でした。もう一度決めてください')).toBeTruthy();
    at('新しいパスコード', 1);
    expect(mockWallet.checkPin).not.toHaveBeenCalled();
    await enter(NEW);
    await enter(NEW);
    await enter(CURRENT);
    expect(mockWallet.changePin).toHaveBeenCalledWith(NEW);
  });
});

it('C272 (audit 4): a wrong PIN, and the wait after some, are said aloud on the iPhone, each once', async () => {
  const said = jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => {});
  await renderWithTheme(<ChangePinScreen />);
  await enter(NEW);
  await enter(NEW);
  mockWallet.checkPin.mockImplementation(async () => ({ ok: false, reason: 'wrong', waitMs: 0 }));
  await enter(OTHER);
  expect(said.mock.calls).toEqual([['番号がちがいます']]);
  mockWallet.checkPin.mockImplementation(async () => ({ ok: false, reason: 'wait', waitMs: 30_000 }));
  await enter(OTHER);
  expect(said.mock.calls.slice(1)).toEqual([['あと 30 秒']]);
  said.mockRestore();
});
