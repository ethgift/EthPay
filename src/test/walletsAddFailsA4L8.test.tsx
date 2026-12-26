/**
 * 「新しく作る」 and the ＋ on the wallets screen when nothing could be saved (audit A4-L8): the first said nothing at
 * all, and the second not why.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import WalletsScreen from '@/app/manage/wallets';
import { STORAGE_FULL_CODE } from '@/core/vault/storageFull';
import { renderWithTheme } from '@/test/render';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useLocalSearchParams: () => ({}), useRouter: () => ({ back: jest.fn(), push: mockPush }) }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: (t: string) => mockToast(t) }) }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
jest.mock('@/wallet/delegation', () => ({ useDelegated: () => false }));
const mockCreate = jest.fn(async () => {});
const mockAdd = jest.fn(async (_id: string) => {});
// A public development address (Hardhat/Foundry), no real funds.
const mockAccounts = {
  wallets: [{ id: 'wp', kind: 'mnemonic', backup: 'paper', createdAt: 1, origin: 'created' }],
  accounts: [{ id: 'a', walletId: 'wp', index: 0, address: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', name: '貯金', icon: 'user', color: 'blue' }],
  activeId: 'a',
};
jest.mock('@/wallet/WalletProvider', () => ({
  LastAddress: class extends Error {},
  useWallet: () => ({ accounts: mockAccounts, unverified: [], createAnotherWallet: () => mockCreate(), addAddress: (id: string) => mockAdd(id) }),
}));

const FULL = '空き容量が足りないため、保存できません。スマホの空きを作ってから、もう一度お試しください。';
const full = () => Object.assign(new Error('full'), { code: STORAGE_FULL_CODE });
const press = (el: Parameters<typeof fireEvent.press>[0]) => act(async () => void fireEvent.press(el));
beforeEach(() => jest.clearAllMocks());

it.each([
  [full(), FULL],
  [new Error('Locked.'), '追加できませんでした'],
])('新しく作る: said, and the backup question does not come up for a wallet that is not there: %s', async (error, line) => {
  mockCreate.mockRejectedValueOnce(error);
  await renderWithTheme(<WalletsScreen />);
  await press(screen.getByText('新しく作る・読み込む'));
  await press(screen.getByText('新しく作る'));
  expect(mockToast.mock.calls).toEqual([[line]]);
  expect(mockPush).not.toHaveBeenCalled();
});

it('新しく作る, saved: on to the backup question', async () => {
  await renderWithTheme(<WalletsScreen />);
  await press(screen.getByText('新しく作る・読み込む'));
  await press(screen.getByText('新しく作る'));
  expect(mockPush).toHaveBeenCalledWith('/backup-ask');
  expect(mockToast).not.toHaveBeenCalled();
});

it('＋: with no free space, that is what is said', async () => {
  mockAdd.mockRejectedValueOnce(full());
  await renderWithTheme(<WalletsScreen />);
  await press(screen.getByLabelText('このひみつの言葉からアドレスを追加'));
  expect(mockToast.mock.calls).toEqual([[FULL]]);
});
