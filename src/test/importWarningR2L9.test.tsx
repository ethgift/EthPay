/**
 * Audit R2-L9: a key or secret words somebody gave ("a wallet with a gift in it") are theirs too. Before either is
 * taken in, and before an address taken in from outside is put in use, the owner reads the warning in the caution
 * colour; on the address list, money on the imported words is said in grey, not in green.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { renderWithTheme } from '@/test/render';
import { light } from '@/theme/colors';
import { AuthProvider, NEXT_SHEET_MS, useAuthorize } from '@/wallet/AuthProvider';
import { IMPORT_WARNING, importWarningFor } from '@/wallet/importWarning';
import PickAddressScreen from '@/wallet/screens/PickAddressScreen';

jest.mock('expo-screen-capture', () => ({
  preventScreenCaptureAsync: async () => {},
  allowScreenCaptureAsync: async () => {},
  enableAppSwitcherProtectionAsync: async () => {},
  disableAppSwitcherProtectionAsync: async () => {},
}));
const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn(), dismissTo: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));

let mockBioOn = true;
const mockConfirmBio = jest.fn(async (_prompt: string) => true);
const mockAddWallet = jest.fn(async (_p: unknown) => {});
const mockWallet = {
  status: 'unlocked',
  accounts: { accounts: [] },
  unverified: [],
  biometricSupport: async () => (mockBioOn ? 'ok' : 'none'),
  biometricLabel: async () => '指紋認証',
  confirmWithBiometrics: (p: string) => mockConfirmBio(p),
  checkPin: async () => ({ ok: false, waitMs: 0 }),
  addWallet: (p: unknown) => mockAddWallet(p),
  startImport: jest.fn(),
};
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));

// The phrase is never read: the addresses come from the stand-in below. Public development addresses (Hardhat/Foundry).
jest.mock('@/wallet/importDraft', () => ({ importDraft: { get: () => 'stand-in', cloud: () => null, clear: jest.fn() } }));
const ROWS = ['0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'];
jest.mock('@/core/wallet/derive', () => ({
  seedFromMnemonic: () => new Uint8Array(64),
  deriveAddresses: (_seed: Uint8Array, from: number, n: number) =>
    ROWS.slice(from, from + n).map((address, i) => ({ index: from + i, address })),
}));
jest.mock('@/core/tokens/balances', () => ({
  fetchBalances: async (_c: unknown, address: string) => ({ native: address === ROWS[0] ? 1n : 0n }),
}));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({}), useNetwork: () => [{ id: 'ethereum' }] }));
jest.mock('@/wallet/tokenState', () => ({ shownTokens: () => [] }));

beforeEach(() => {
  jest.clearAllMocks();
  mockBioOn = true;
});

describe('R2-L9: which addresses carry the warning', () => {
  const wallets = [
    { id: 'made', kind: 'mnemonic' as const, backup: 'paper' as const, createdAt: 1, origin: 'created' as const },
    { id: 'words', kind: 'mnemonic' as const, backup: 'imported' as const, createdAt: 1 },
    { id: 'key', kind: 'privateKey' as const, backup: 'imported' as const, createdAt: 1 },
  ];
  it('a key brought in, words brought in, and none for words made on this phone', () => {
    expect(importWarningFor({ wallets }, { walletId: 'key' })).toBe(IMPORT_WARNING.key);
    expect(importWarningFor({ wallets }, { walletId: 'words' })).toBe(IMPORT_WARNING.words);
    expect(importWarningFor({ wallets }, { walletId: 'made' })).toBeNull();
    expect(importWarningFor({ wallets }, { walletId: 'gone' })).toBeNull();
  });
  it("says it in the owner's words", () => {
    expect(IMPORT_WARNING.key).toBe('他人からもらった秘密鍵は読み込まないでください。資産を入れると盗まれる恐れがあります。');
    expect(IMPORT_WARNING.words).toBe('他人からもらったひみつの言葉は読み込まないでください。資産を入れると盗まれる恐れがあります。');
  });
});

describe('R2-L9: the confirmation with a warning', () => {
  let authorize: ReturnType<typeof useAuthorize> | null = null;
  function Grab() {
    authorize = useAuthorize();
    return null;
  }
  const mount = () =>
    renderWithTheme(
      <AuthProvider>
        <Grab />
      </AuthProvider>,
    );

  it('shows the sheet with the warning first, in the caution colour, and Face ID / the fingerprint from its key', async () => {
    await mount();
    let answer: Promise<boolean> | null = null;
    await act(async () => {
      answer = authorize!('ウォレットを読み込みます。', 'wallet.add', { warning: IMPORT_WARNING.key });
    });
    // Nothing put over it at once: the warning is read first.
    expect(mockConfirmBio).not.toHaveBeenCalled();
    const line = screen.getByTestId('pin-warning');
    expect(line).toHaveTextContent(IMPORT_WARNING.key);
    expect(StyleSheet.flatten(line.props.style).color).toBe(light.warn);
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: '指紋認証' }));
    });
    expect(mockConfirmBio).toHaveBeenCalledWith('ウォレットを読み込みます。');
    await expect(answer).resolves.toBe(true);
  });

  it('a Face ID / fingerprint pass that comes late does not pass a confirmation opened meanwhile', async () => {
    await mount();
    let first: Promise<boolean> | null = null;
    let second: Promise<boolean> | null = null;
    await act(async () => {
      first = authorize!('ウォレットを読み込みます。', 'wallet.add', { warning: IMPORT_WARNING.key });
    });
    let pass: (ok: boolean) => void = () => {};
    mockConfirmBio.mockImplementationOnce(() => new Promise<boolean>((r) => (pass = r)));
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: '指紋認証' }));
    });
    // D103 (A2-L4): the second waits its turn; the first is not answered no for it.
    await act(async () => {
      second = authorize!('別の確認です。', 'wallet.add', { warning: IMPORT_WARNING.words });
    });
    let settled = false;
    void second!.then(() => (settled = true));
    await act(async () => {
      pass(true);
    });
    // The pass is the first's own: it answers the first, and nothing else.
    await expect(first).resolves.toBe(true);
    await act(async () => {
      await new Promise((r) => setTimeout(r, NEXT_SHEET_MS + 50));
    });
    expect(settled).toBe(false);
    expect(mockConfirmBio).toHaveBeenCalledTimes(1);
    // The second comes in its own sheet, with its own warning.
    expect(screen.getByTestId('pin-warning')).toHaveTextContent(IMPORT_WARNING.words);
  });

  it('without Face ID / the fingerprint, the sheet has no key for it, and the PIN is what is left', async () => {
    mockBioOn = false;
    await mount();
    await act(async () => {
      void authorize!('ウォレットを読み込みます。', 'wallet.add', { warning: IMPORT_WARNING.words });
    });
    expect(screen.getByTestId('pin-warning')).toHaveTextContent(IMPORT_WARNING.words);
    expect(screen.queryByRole('button', { name: '指紋認証' })).toBeNull();
    expect(mockConfirmBio).not.toHaveBeenCalled();
  });

  it('without a warning, as before: Face ID / the fingerprint at once', async () => {
    await mount();
    let ok = false;
    await act(async () => {
      ok = await authorize!('アドレスの名前や色を変えます。', 'account.edit');
    });
    expect(ok).toBe(true);
    expect(mockConfirmBio).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('pin-warning')).toBeNull();
  });
});

describe('R2-L9: choosing the addresses of words brought in', () => {
  it('says money on an address in grey (not green), shows the warning, and asks with it before adding', async () => {
    await renderWithTheme(
      <AuthProvider>
        <PickAddressScreen />
      </AuthProvider>,
    );
    const funded = await screen.findByText('1番目　残高あり');
    expect(StyleSheet.flatten(funded.props.style).color).toBe(light.sub);
    expect(screen.getByTestId('import-warning')).toHaveTextContent(IMPORT_WARNING.words);
    await act(async () => {
      fireEvent.press(screen.getByText('1 つを追加する'));
    });
    // The confirmation says it again, before anything is added.
    expect(screen.getAllByTestId('pin-warning').at(-1)).toHaveTextContent(IMPORT_WARNING.words);
    expect(mockAddWallet).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.press(screen.getByRole('button', { name: '指紋認証' }));
    });
    expect(mockAddWallet).toHaveBeenCalledTimes(1);
  });
});
