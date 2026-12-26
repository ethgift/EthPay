/**
 * The browser's wallet sheet, choosing another account: it is told at once, as nothing is asked (owner, 2026-12-23), and
 * one brought in from outside is marked in the caution colour (audit R2-L9).
 */
import { fireEvent, screen } from '@testing-library/react-native';
import { StyleSheet } from 'react-native';

import { ToastProvider } from '@/components/motion/Toast';
import type { Account } from '@/core/accounts/accounts';
import { renderWithTheme } from '@/test/render';
import { light } from '@/theme/colors';

import { WalletSheet } from '../WalletSheet';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
const mockContacts: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }) }));
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [] }));
// Public development addresses (Hardhat/Foundry), no real funds.
const account = (id: string, walletId: string, address: string, name: string) => ({ id, walletId, index: 0, address, name, icon: 'user', color: 'blue' }) as Account;
const mockState = {
  wallets: [
    { id: 'wp', kind: 'mnemonic', backup: 'paper', createdAt: 1, origin: 'created' },
    { id: 'wi', kind: 'mnemonic', backup: 'imported', createdAt: 2, origin: 'words' },
    { id: 'wk', kind: 'privateKey', backup: 'imported', createdAt: 3 },
  ],
  accounts: [
    account('a', 'wp', '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', '貯金'),
    account('b', 'wp', '0x70997970C51812dc3A010C7d01b50e0d17dc79C8', 'おこづかい'),
    account('c', 'wi', '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC', 'もらった言葉'),
    account('d', 'wk', '0x90F79bf6EB2c4f870365E785982E1f101E93b906', 'もらった鍵'),
  ],
  activeId: 'a',
};
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ accounts: mockState }) }));
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({}),
  useNetwork: () => [{ id: 'ethereum', name: 'Ethereum', chain: { id: 1 }, explorer: 'https://etherscan.io' }, () => {}],
  useTokens: () => [],
  useBalances: () => ({ balances: {} }),
}));
jest.mock('@/components/wallet/NetworkList', () => ({ NetworkList: () => null }));
jest.mock('@/wallet/txActivity', () => ({ useActivity: () => [] }));

it('marks the accounts brought in from outside, and only those; a tap picks one', async () => {
  const onSelect = jest.fn();
  await renderWithTheme(
    <ToastProvider>
      <WalletSheet visible onClose={() => {}} host="chat.example" connected={null} account={mockState.accounts[0]} onSelect={onSelect} onConnect={async () => true} onDisconnect={() => 0} onQuit={() => {}} onOpenLink={() => {}} />
    </ToastProvider>,
  );
  await fireEvent.press(screen.getByLabelText('アカウントを切り替える'));
  for (const how of ['鍵から読み込み', '言葉から読み込み']) {
    expect(StyleSheet.flatten(screen.getByText(new RegExp(`^\\s*${how}$`)).props.style).color).toBe(light.warn);
  }
  expect(screen.getByLabelText(/^貯金。使用中\sアドレス 0x\w{4} ・・ \w{4}$/)).toBeTruthy();
  expect(screen.getByLabelText(/^おこづかい\sアドレス 0x\w{4} ・・ \w{4}$/)).toBeTruthy();
  expect(screen.getByLabelText(/^もらった言葉。言葉から読み込み\s/)).toBeTruthy();
  await fireEvent.press(screen.getByLabelText(/^もらった鍵。鍵から読み込み\s/));
  expect(onSelect.mock.calls).toEqual([['d']]);
});
