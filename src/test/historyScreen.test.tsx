import { act, fireEvent, screen, within } from '@testing-library/react-native';
import type { Hex } from 'viem';

import HistoryScreen from '@/app/history';
import { ToastProvider } from '@/components/motion/Toast';
import type { TxRecord } from '@/core/activity/activity';
import { renderWithTheme } from '@/test/render';
import { releaseOwn, reserveOwn } from '@/wallet/reserved';
import { focusTx, resetTxNotice } from '@/wallet/txNotice';

const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const OTHER = '0x00000000000000000000000000000000000000bb';
const hash = (n: number) => `0x${n.toString(16).padStart(64, '0')}` as Hex;

const mockRouter = { push: jest.fn(), back: jest.fn(), canGoBack: () => true, replace: jest.fn() };
let mockParams: { tx?: string } = {};
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, useLocalSearchParams: () => mockParams }));
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({
    accounts: {
      activeId: 'a1',
      accounts: [
        { id: 'a1', name: 'アドレス 1', address: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' },
        { id: 'a2', name: 'おこづかい', address: '0x00000000000000000000000000000000000000bb' },
      ],
    },
  }),
}));
jest.mock('@/core/accounts/accounts', () => ({
  activeAccount: (s: { activeId: string; accounts: { id: string }[] }) => s.accounts.find((a) => a.id === s.activeId),
}));
jest.mock('@/wallet/chainState', () => ({
  useNetwork: () => [{ id: 'ethereum', name: 'Ethereum', chain: { id: 1 }, explorer: 'https://etherscan.io' }, () => {}],
}));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => async () => true }));
let mockList: TxRecord[] = [];
jest.mock('@/wallet/txActivity', () => ({
  useActivity: () => mockList,
  quoteReplacement: async () => null,
  replaceTx: async () => 'ok',
  keptCall: () => null,
  cancelWaiting: () => true,
}));

const at = new Date(2026, 11, 8, 14, 2).getTime();
const tx = (p: Partial<TxRecord> & { id: string }): TxRecord => ({ network: 'ethereum', from: ME, fn: 'approve', site: 'bitcoinu.org', at, state: 'done', hashes: [], ...p });
const view = () => (
  <ToastProvider>
    <HistoryScreen />
  </ToastProvider>
);

describe('2-5 履歴', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockParams = {};
    mockList = [];
  });
  afterEach(async () => {
    await act(async () => resetTxNotice());
  });

  it('lists the account in use on the network in use: what is in progress, then what is finished', async () => {
    mockList = [
      tx({ id: 'w', state: 'waiting', fn: 'claim', at: at + 2000 }),
      tx({ id: 's', state: 'sent', nonce: 8, hashes: [hash(3)], at: at + 1000 }),
      tx({ id: 'd', nonce: 7, hashes: [hash(2)], mined: hash(2) }),
      tx({ id: 'poly', network: 'polygon', nonce: 1, hashes: [hash(9)], mined: hash(9) }),
      tx({ id: 'theirs', from: OTHER, nonce: 1, hashes: [hash(8)], mined: hash(8) }),
    ];
    await renderWithTheme(view());
    expect(screen.getByRole('header', { name: '履歴' })).toBeTruthy();
    expect(screen.getByText('アドレス 1・Ethereum')).toBeTruthy();
    expect(screen.getByText('進行中 2')).toBeTruthy();
    expect(screen.getAllByTestId(/^tx-/).map((r) => r.props.testID)).toEqual(['tx-s', 'tx-w', 'tx-d']);
    // One in progress can be tapped for what can be done about it; a finished one cannot.
    expect(screen.getByTestId('tx-w').props.accessibilityRole).toBe('button');
    expect(screen.getByTestId('tx-d').props.accessibilityRole).not.toBe('button');
  });

  it('J16: an own send whose number is still asked for is no button, and nothing comes up by itself once it is out', async () => {
    reserveOwn({ id: 'own', fn: '送金', row: { hash: '0x', network: 'ethereum', tokenId: 'ethereum:native', from: ME, to: OTHER, amount: '1', at, status: 'pending' } });
    await renderWithTheme(view());
    const row = screen.getByTestId('tx-own');
    expect(row.props.accessibilityRole).not.toBe('button');
    await fireEvent.press(row);
    mockList = [tx({ id: 'own', state: 'sent', nonce: 7, hashes: [hash(3)], fee: { gas: '21000', maxFeePerGas: '1', maxPriorityFeePerGas: '1' } })];
    await act(async () => releaseOwn('own'));
    expect(screen.queryByText('オンチェーンキャンセル')).toBeNull();
    // Now it can be tapped.
    await fireEvent.press(screen.getByTestId('tx-own'));
    expect(screen.getByText('オンチェーンキャンセル')).toBeTruthy();
  });

  it("opens a transaction's page on the explorer in the app's own browser", async () => {
    mockList = [tx({ id: 'd', nonce: 7, hashes: [hash(2)], mined: hash(2) })];
    await renderWithTheme(view());
    await fireEvent.press(within(screen.getByTestId('tx-d')).getByRole('link'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/web', params: { url: `https://etherscan.io/tx/${hash(2)}`, open: expect.any(String) } });
  });

  it('A4-I86: a 「手数料はお店」 payment: the shop where a site would be, whose fee it was, and no number', async () => {
    const shop = '0x00000000000000000000000000000000000000cc';
    mockList = [
      tx({ id: 'named', fn: 'お店への支払い', site: null, hashes: [hash(2)], mined: hash(2), shop: { to: shop, name: 'ことり珈琲' } }),
      tx({ id: 'plain', fn: 'お店への支払い', site: null, hashes: [hash(3)], mined: hash(3), shop: { to: shop } }),
    ];
    await renderWithTheme(view());
    const named = within(screen.getByTestId('tx-named'));
    for (const text of ['お店への支払い', 'ことり珈琲', '完了', '手数料はお店']) expect(named.getByText(text)).toBeTruthy();
    expect(named.queryByText(/^#|EthPay/)).toBeNull();
    expect(screen.getByTestId('tx-named').props.accessibilityLabel).toBe('お店への支払い 手数料はお店、ことり珈琲、14:02、完了');
    expect(within(screen.getByTestId('tx-plain')).getByText('0x00000000…000000cc')).toBeTruthy();
    await fireEvent.press(named.getByRole('link'));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/web', params: { url: `https://etherscan.io/tx/${hash(2)}`, open: expect.any(String) } });
  });

  it("opens the address's own page on the explorer, for what came in, also with nothing in the list (the owner, 2026-12-27)", async () => {
    await renderWithTheme(view());
    await fireEvent.press(screen.getByRole('link', { name: '受け取りも含めて、etherscan.io で全部見る' }));
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/web', params: { url: `https://etherscan.io/address/${ME}`, open: expect.any(String) } });
  });

  it('says so when there is nothing yet', async () => {
    await renderWithTheme(view());
    expect(screen.getByText('終わったトランザクションは、まだありません')).toBeTruthy();
  });

  it("shows the account and network of the transaction a notice led to, and lights that transaction's row", async () => {
    mockList = [tx({ id: 'theirs', from: OTHER, network: 'polygon', nonce: 1, hashes: [hash(8)], mined: hash(8) }), tx({ id: 'mine', nonce: 7, hashes: [hash(2)], mined: hash(2) })];
    mockParams = { tx: 'theirs' };
    await act(async () => focusTx('theirs'));
    await renderWithTheme(view());
    expect(screen.getByText('おこづかい・Polygon')).toBeTruthy();
    expect(screen.getAllByTestId(/^tx-/).map((r) => r.props.testID)).toEqual(['tx-theirs']);
    expect(within(screen.getByTestId('tx-theirs')).getByTestId('lit-ring')).toBeTruthy();
  });
});
