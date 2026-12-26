/**
 * Found 2026-12-17: on 「使うアドレスを選んでください」, with a wallet already there, picking an address that is in the
 * list already added nothing and said nothing (the add throws; nobody caught it). It is said now, as the import screen
 * says it for a key, and the screen stays so that another address can be picked.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import { AccountsError } from '@/core/accounts/accounts';
import { STORAGE_FULL_CODE } from '@/core/vault/storageFull';
import { renderWithTheme } from '@/test/render';

import PickAddressScreen from '../PickAddressScreen';

const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn(), dismissTo: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: mockToast }) }));
const mockAuthorize = jest.fn(async () => true);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
const mockAddWallet = jest.fn(async (_p: unknown) => {});
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ status: 'unlocked', setupRound: 0, accounts: { accounts: [] }, unverified: [], addWallet: (p: unknown) => mockAddWallet(p), startImport: jest.fn() }) }));
// The phrase is never read: the addresses come from the stand-in below. Public development addresses (Hardhat/Foundry).
jest.mock('@/wallet/importDraft', () => ({ importDraft: { get: () => 'stand-in', cloud: () => null, clear: jest.fn() } }));
const ROWS = ['0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8'];
jest.mock('@/core/wallet/derive', () => ({
  seedFromMnemonic: () => new Uint8Array(64),
  deriveAddresses: (_seed: Uint8Array, from: number, n: number) => ROWS.slice(from, from + n).map((address, i) => ({ index: from + i, address })),
}));
jest.mock('@/core/tokens/balances', () => ({ fetchBalances: async () => ({}) }));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({}), useNetwork: () => [{ id: 'ethereum' }] }));
jest.mock('@/wallet/tokenState', () => ({ shownTokens: () => [] }));

beforeEach(() => jest.clearAllMocks());

async function openAndAdd() {
  jest.useFakeTimers();
  await renderWithTheme(<PickAddressScreen />);
  // The first page is derived after a short delay.
  await act(async () => {
    jest.advanceTimersByTime(50);
  });
  jest.useRealTimers();
  await act(async () => {
    fireEvent.press(screen.getByText('1 つを追加する'));
  });
}

it('an address already in the list: said, nothing more happens, and the screen stays', async () => {
  mockAddWallet.mockRejectedValueOnce(new AccountsError('duplicate-address'));
  await openAndAdd();
  expect(mockAddWallet).toHaveBeenCalledTimes(1);
  expect(mockToast).toHaveBeenCalledWith('このアドレスはもう入っています');
  expect(mockRouter.dismissTo).not.toHaveBeenCalled();
  expect(screen.getByText('1 つを追加する')).toBeTruthy();
});

it.each([
  ['no free space', Object.assign(new Error('full'), { code: STORAGE_FULL_CODE }), '空き容量が足りないため、保存できません。スマホの空きを作ってから、もう一度お試しください。'],
  ['any other failure', new Error('Locked.'), '追加できませんでした'],
])('%s: not said to be in the list already, as nothing was added (audit A4-L8)', async (_what, error, line) => {
  mockAddWallet.mockRejectedValueOnce(error);
  await openAndAdd();
  expect(mockToast.mock.calls).toEqual([[line]]);
  expect(mockRouter.dismissTo).not.toHaveBeenCalled();
});

it('a new address: added, back to the wallets, nothing said', async () => {
  await openAndAdd();
  expect(mockAddWallet).toHaveBeenCalledTimes(1);
  expect(mockToast).not.toHaveBeenCalled();
  expect(mockRouter.dismissTo).toHaveBeenCalledWith('/manage/wallets');
});
