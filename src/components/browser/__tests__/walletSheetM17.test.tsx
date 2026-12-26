/** Audit M17: the wallet sheet says when the owner blocked the site, and takes the block back. */
import { fireEvent, screen } from '@testing-library/react-native';
import type { ComponentProps } from 'react';

import { ToastProvider } from '@/components/motion/Toast';
import { renderWithTheme } from '@/test/render';

import { WalletSheet } from '../WalletSheet';

jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
const mockContacts: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }) }));
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [] }));
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ accounts: { wallets: [], accounts: [], activeId: null } }) }));
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({}),
  useNetwork: () => [{ id: 'ethereum', name: 'Ethereum', chain: { id: 1 }, explorer: 'https://etherscan.io' }, () => {}],
  useTokens: () => [],
  useBalances: () => ({ balances: {} }),
}));
jest.mock('@/components/wallet/NetworkList', () => ({ NetworkList: () => null }));
jest.mock('@/wallet/txActivity', () => ({ useActivity: () => [] }));

const account = { id: 'a1', name: 'アドレス 1', address: '0x00000000000000000000000000000000000000aa', icon: 'person', color: 'blue' } as unknown as ComponentProps<typeof WalletSheet>['account'];
const sheet = (over: Partial<ComponentProps<typeof WalletSheet>>) => (
  <ToastProvider>
    <WalletSheet visible onClose={() => {}} host="chat.example" connected={null} account={account} onSelect={() => {}} onConnect={async () => true} onDisconnect={() => 0} onQuit={() => {}} onOpenLink={() => {}} {...over} />
  </ToastProvider>
);

describe('M17: a blocked site in the wallet sheet', () => {
  it('says it is blocked until the app is closed, and ブロックをやめる takes it back', async () => {
    const onUnblock = jest.fn();
    await renderWithTheme(sheet({ blocked: true, onUnblock }));
    await fireEvent.press(screen.getByLabelText(/chat.example と.*変える/));
    expect(screen.getByText('このサイトをブロックしています')).toBeTruthy();
    expect(screen.getByText('アプリを閉じるまで、依頼はすべて断ります')).toBeTruthy();
    await fireEvent.press(screen.getByText('ブロックをやめる'));
    expect(onUnblock).toHaveBeenCalledTimes(1);
  });

  it('says nothing of it for a site that is not blocked', async () => {
    await renderWithTheme(sheet({ blocked: false }));
    await fireEvent.press(screen.getByLabelText(/chat.example と.*変える/));
    expect(screen.queryByText('このサイトをブロックしています')).toBeNull();
  });
});
