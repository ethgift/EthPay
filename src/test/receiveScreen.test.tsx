import { act, fireEvent, screen, within } from '@testing-library/react-native';

import ReceiveScreen from '@/app/receive';
import { renderWithTheme } from '@/test/render';

/**
 * Audit L31: the receive screen shows an address to be paid to (QR, copy, share) only once the wallet has derived
 * it again from the vault since the unlock. Before that it says it is checking; an address the vault does not give
 * is never shown, and the owner is sent to the wallets screen.
 */
let mockParams: { token?: string } = {};
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn(), replace: jest.fn() }), useLocalSearchParams: () => mockParams }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
const MINE = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
let mockWallet: { accounts: unknown; activeStatus: string } = { accounts: null, activeStatus: 'none' };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('@/wallet/tokenPicture', () => ({ useTokenPicture: () => null }));
const mockTokens = [
  { id: 'local:ETH', network: 'local', symbol: 'ETH', note: '', decimals: 18, address: null, mark: 'Ξ' },
  { id: 'local:USDC', network: 'local', symbol: 'USDC', note: '', decimals: 6, address: '0x5FbDB2315678afecb367f032d93F642f64180aa3', mark: '$' },
];
jest.mock('@/wallet/chainState', () => ({ useNetwork: () => [{ id: 'local', name: 'ローカル（開発用）', chain: { id: 31337 } }, jest.fn()], useTokens: () => mockTokens }));

const account = { id: 'a1', walletId: 'w1', index: 0, address: MINE, name: 'わたし', icon: 'user', color: 'blue' };
const listWith = (activeId: string | null) => ({ wallets: [{ id: 'w1', kind: 'mnemonic', backup: 'paper', createdAt: 1 }], accounts: activeId ? [account] : [], activeId });

describe('the receive screen', () => {
  it('while the address is being checked: no QR, no copy, no share', async () => {
    mockWallet = { accounts: listWith('a1'), activeStatus: 'checking' };
    await renderWithTheme(<ReceiveScreen />);
    expect(screen.getByText('アドレスを確かめています…')).toBeTruthy();
    expect(screen.queryByText('アドレスをコピー')).toBeNull();
    expect(screen.queryByRole('button', { name: 'アドレスを共有する' })).toBeNull();
    expect(screen.queryByText('わたし')).toBeNull();
  });

  // C254: the phone did not hand the secret out, also when asked again. Nothing was changed, and nothing says so.
  it('an address that could not be checked: not given, not called changed', async () => {
    mockWallet = { accounts: listWith('a1'), activeStatus: 'unread' };
    await renderWithTheme(<ReceiveScreen />);
    expect(screen.getByText('確かめられませんでした。アプリを閉じて、もう一度開いてください。')).toBeTruthy();
    expect(screen.queryByText('アドレスをコピー')).toBeNull();
    expect(screen.queryByText('ウォレットの画面へ')).toBeNull();
  });

  it('an address the vault does not give: said in red, nothing to pay to', async () => {
    mockWallet = { accounts: listWith(null), activeStatus: 'bad' };
    await renderWithTheme(<ReceiveScreen />);
    expect(screen.getByText('このアドレスは確かめられませんでした。ウォレットの画面を開いてください。')).toBeTruthy();
    expect(screen.getByText('ウォレットの画面へ')).toBeTruthy();
    expect(screen.queryByText('アドレスをコピー')).toBeNull();
  });

  it('checked: the address, its copy and share buttons', async () => {
    mockWallet = { accounts: listWith('a1'), activeStatus: 'ok' };
    await renderWithTheme(<ReceiveScreen />);
    expect(screen.getByText('アドレスをコピー')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'アドレスを共有する' })).toBeTruthy();
    expect(screen.getByText('わたし')).toBeTruthy();
  });

  it("asking for an amount: the button carries the currency's sign, not the app's gem", async () => {
    mockWallet = { accounts: listWith('a1'), activeStatus: 'ok' };
    await renderWithTheme(<ReceiveScreen />);
    const press = async (el: Parameters<typeof fireEvent.press>[0]) => {
      await act(async () => {
        fireEvent.press(el);
      });
    };
    await press(screen.getByText('金額を決めて請求する'));
    await press(await screen.findByText('5'));
    // The request is for one currency (SCREENS.md: no gem on what belongs to a currency).
    const ask = screen.getByRole('button', { name: 'この金額で請求する' });
    expect(within(ask).getByTestId('button-coin', { includeHiddenElements: true })).toBeTruthy();
    expect(within(ask).queryByTestId('button-gem', { includeHiddenElements: true })).toBeNull();
  });

  it("opens on the currency it was asked for (Home's card showing), else on the first", async () => {
    mockWallet = { accounts: listWith('a1'), activeStatus: 'ok' };
    mockParams = { token: 'local:USDC' };
    await renderWithTheme(<ReceiveScreen />);
    expect(screen.getByText('USDC')).toBeTruthy();
    expect(screen.queryByText('ETH')).toBeNull();
    screen.unmount();
    mockParams = { token: 'local:GONE' };
    await renderWithTheme(<ReceiveScreen />);
    expect(screen.getByText('ETH')).toBeTruthy();
    mockParams = {};
  });
});
