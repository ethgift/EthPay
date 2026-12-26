/**
 * クラウドからの復元 (M1-7): a phrase read back from the owner's cloud goes through "pick addresses" like a typed-in
 * one, and the wallet it makes is marked as saved in that cloud (not 「外から読み込み」). The warning about a phrase
 * somebody gave stands over the list all the same (audit R2-L9).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import { renderWithTheme } from '@/test/render';

import PickAddressScreen from '../PickAddressScreen';

const mockRouter = { back: jest.fn(), replace: jest.fn(), push: jest.fn(), dismissTo: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => jest.fn(async () => true) }));
const mockStartImport = jest.fn((_p: unknown) => {});
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ status: 'new', setupRound: 0, accounts: { accounts: [] }, unverified: [], addWallet: jest.fn(), startImport: (p: unknown) => mockStartImport(p) }) }));
const mockCloud: { value: 'icloud' | 'google' | null } = { value: 'google' };
jest.mock('@/wallet/importDraft', () => ({ importDraft: { get: () => 'stand-in', cloud: () => mockCloud.value, clear: jest.fn() } }));
// Public development addresses (Hardhat/Foundry).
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
  await act(async () => {
    jest.advanceTimersByTime(50);
  });
  jest.useRealTimers();
  await act(async () => {
    fireEvent.press(screen.getByText('1 つを追加する'));
  });
}

it.each(['google', 'icloud'] as const)('read back from %s: the wallet is handed on as saved there, with the warning shown', async (cloud) => {
  mockCloud.value = cloud;
  await openAndAdd();
  expect(screen.getByTestId('import-warning')).toBeTruthy();
  expect(mockStartImport).toHaveBeenCalledWith(expect.objectContaining({ kind: 'mnemonic', backup: cloud }));
});

it('typed in: 外から読み込み, as before', async () => {
  mockCloud.value = null;
  await openAndAdd();
  expect(mockStartImport).toHaveBeenCalledWith(expect.objectContaining({ kind: 'mnemonic', backup: 'imported' }));
});
