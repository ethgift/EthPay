/**
 * Audit L31: after the address book was changed outside the app, the people held apart are listed at the top with
 * their whole address and two buttons: 「正しい」 (with the PIN, for that one change) and 「消す」. The others are used
 * as before.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import type { Contact } from '@/core/contacts/contacts';
import { renderWithTheme } from '@/test/render';

let mockOwnerSays = true;
const mockAuthorize = jest.fn(async (_prompt: string, _action?: unknown, _opts?: unknown) => mockOwnerSays);
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => mockAuthorize }));
jest.mock('@/wallet/useAuthLabel', () => ({ useAuthLabel: () => 'パスワード認証' }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn() }) }));
jest.mock('expo-clipboard', () => ({ getStringAsync: jest.fn(async () => '') }));
const mockToast = jest.fn();
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: (t: string) => mockToast(t) }) }));
jest.mock('@/wallet/WalletProvider', () => {
  const accounts = { wallets: [], accounts: [], activeId: null };
  return { useWallet: () => ({ accounts }), getAccountsStore: () => ({ get: () => accounts, subscribe: () => () => {} }) };
});
jest.mock('@/wallet/chainState', () => {
  const { NETWORKS } = jest.requireActual('@/core/chain/networks');
  const none: unknown[] = [];
  const history = { get: () => none, update: jest.fn(), subscribe: () => () => {} };
  return { useNetwork: () => [NETWORKS.ethereum, () => {}], useTokens: () => [], getHistoryStore: () => history };
});
// Public development addresses (Hardhat/Foundry), no real funds.
const SON = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const ATTACKER = '0x90F79bf6EB2c4f870365E785982E1f101E93b906';
const person = (id: string, name: string, address: string, trusted: boolean): Contact => ({ id, name, address: address as Contact['address'], icon: 'user', color: 'blue', trusted, createdAt: 1 });
const mockBook = {
  list: [person('son', '息子', SON, true)],
  held: [person('mom', '母', ATTACKER, false)],
  release: jest.fn(),
  dropHeld: jest.fn(),
};
const mockNoLimits = {};
jest.mock('@/wallet/protectedStores', () => ({
  movedHere: () => false,
  getContactsStore: () => ({
    get: () => mockBook.list,
    held: () => mockBook.held,
    tampered: () => mockBook.held.length > 0,
    subscribe: () => () => {},
    update: jest.fn(),
    release: (id: string) => mockBook.release(id),
    dropHeld: (id: string) => mockBook.dropHeld(id),
  }),
  getLimitsStore: () => ({ get: () => mockNoLimits, subscribe: () => () => {} }),
}));

// eslint-disable-next-line import/first
import ContactsScreen from '@/app/manage/contacts';

beforeEach(() => {
  mockAuthorize.mockClear();
  mockBook.release.mockClear();
  mockBook.dropHeld.mockClear();
});

describe('the address book with people held apart', () => {
  it('says only part of it was changed, and shows the whole address of who is held', async () => {
    await renderWithTheme(<ContactsScreen />);
    expect(screen.getByText('アドレス帳の一部が、アプリの外で書き換えられました。下の人は、アドレスが正しいか一人ずつ確かめてください。')).toBeTruthy();
    expect(screen.getByText('0x90F7 9bf6 EB2c 4f87 0365 E785 982E 1f10 1E93 b906')).toBeTruthy();
    // The others are listed as before, still 「認証なしOK」.
    expect(screen.getByText('息子')).toBeTruthy();
    expect(screen.getByText('認証なしOK')).toBeTruthy();
  });

  it('「正しい」 asks for the PIN for that change before bringing the person back', async () => {
    mockOwnerSays = false;
    await renderWithTheme(<ContactsScreen />);
    await act(async () => fireEvent.press(screen.getByText('正しい')));
    expect(mockAuthorize).toHaveBeenCalledWith('「母」のアドレスを正しいとして、アドレス帳に戻します。', 'contact.release', { high: true });
    expect(mockBook.release).not.toHaveBeenCalled();
    mockOwnerSays = true;
    await act(async () => fireEvent.press(screen.getByText('正しい')));
    expect(mockBook.release).toHaveBeenCalledWith('mom');
  });

  it('「消す」 drops the held entry without asking', async () => {
    await renderWithTheme(<ContactsScreen />);
    await act(async () => fireEvent.press(screen.getByText('消す')));
    expect(mockBook.dropHeld).toHaveBeenCalledWith('mom');
    expect(mockAuthorize).not.toHaveBeenCalled();
  });
});
