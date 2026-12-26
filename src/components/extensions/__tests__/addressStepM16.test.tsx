/**
 * An extension's address step says of a typed address what the send screen's recipient says (audit M16): never that a
 * valid address is correct; a contact's name in green, an address swap in red, otherwise not in the address book.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';
import { getAddress, type Address } from 'viem';

import type { Contact } from '@/core/contacts/contacts';
import type { SendRecord } from '@/core/history/history';
import { renderWithTheme } from '@/test/render';

import { AddressStep } from '../InputSteps';
import { forgetPairs } from '@/wallet/lookalikeMemory';

jest.mock('@/wallet/extensionState', () => ({ useTokenFacts: () => null, useBalanceOf: () => null, readTokenAgain: () => {} }));
const mockBook: { list: Contact[] } = { list: [] };
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => ({ get: () => mockBook.list, subscribe: () => () => {} }) }));
const mockHistory: { list: SendRecord[] } = { list: [] };
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({}), getHistoryStore: () => ({ get: () => mockHistory.list, subscribe: () => () => {} }) }));
const mockAccounts = { wallets: [], accounts: [], activeId: null };
jest.mock('@/wallet/WalletProvider', () => ({ getAccountsStore: () => ({ get: () => mockAccounts, subscribe: () => () => {} }) }));
jest.mock('@/wallet/tokenState', () => ({ shownTokens: () => [] }));
jest.mock('expo-clipboard', () => ({ getStringAsync: async () => '' }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));

// Public development address (Hardhat/Foundry), no real funds; FAKE is made up: the same head and tail.
const REAL = getAddress('0x3c44cdddb6a900fa2b585dd299e03d12fa4293bc');
const FAKE = getAddress(`0x3c44${'d'.repeat(32)}93bc`);
const sentTo = (to: Address): SendRecord => ({ hash: `0x${'11'.repeat(32)}`, network: 'ethereum', tokenId: 'ethereum:ETH', from: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', to, amount: String(10n ** 18n), at: 1, status: 'confirmed' });

const open = async () => {
  const onChange = jest.fn();
  await renderWithTheme(<AddressStep def={{ id: 'to', kind: 'address', label: '送り先' }} value={undefined} onChange={onChange} />);
  return onChange;
};
const typeIn = async (text: string) => {
  await act(async () => {
    fireEvent.changeText(screen.getByLabelText('送り先'), text);
  });
};

beforeEach(() => {
  forgetPairs();
  mockBook.list = [];
  mockHistory.list = [];
});

describe('the address step of an extension (audit M16)', () => {
  it('a valid address no one knows: not called correct, but outside the address book', async () => {
    const onChange = await open();
    await typeIn(FAKE);
    expect(screen.queryByText('正しいアドレスです')).toBeNull();
    expect(screen.getByText('アドレス帳にないアドレスです。')).toBeTruthy();
    expect(onChange).toHaveBeenLastCalledWith({ kind: 'address', address: FAKE });
  });

  it('like someone sent to: red, naming the recent recipient', async () => {
    mockHistory.list = [sentTo(REAL)];
    await open();
    await typeIn(FAKE.toLowerCase());
    expect(screen.getByText('頭と尻尾が同じで、中身の違うアドレスがもう一つあります。相手が見せているアドレスと、全体を見比べてください。')).toBeTruthy();
    expect(screen.getByText('前に送ったアドレス')).toBeTruthy();
  });

  it('a contact: its name in green; one like it: named in red', async () => {
    mockBook.list = [{ id: 'c1', address: REAL, name: 'お店', icon: 'user', color: 'blue', trusted: false, createdAt: 0 }];
    await open();
    await typeIn(REAL);
    expect(screen.getAllByText('お店')).toHaveLength(2);
    await typeIn(FAKE);
    expect(screen.getByText('頭と尻尾が同じで、中身の違うアドレスがもう一つあります。相手が見せているアドレスと、全体を見比べてください。')).toBeTruthy();
    expect(screen.getByText('アドレス帳の「お店」')).toBeTruthy();
  });
});
