/**
 * 2-2 受け取る, the owner's decisions of 2026-12-24. D14: the address stands there whole, from the start. D13 (audit
 * A4-I119): a token's request with an amount starts with the token's own address, so under the card the owner's words ask
 * for a look at the recipient; ether's starts with the owner's address, and says nothing. Both stay in view: the QR gives
 * way on a low screen, and 「金額を変える」 is not pinned (receiveInView.d13: nothing is, where it would still not fit).
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import ReceiveScreen from '@/app/receive';
import { groupedLines } from '@/core/contacts/lookalike';
import { renderWithTheme } from '@/test/render';

const mockShare = jest.fn();
let mockParams: { token?: string } = {};
let mockWindow = { width: 412, height: 915, scale: 2.6, fontScale: 1 };
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => mockWindow }));
jest.mock('react-native/Libraries/Share/Share', () => ({ __esModule: true, default: { share: (x: unknown) => mockShare(x) } }));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn(), replace: jest.fn() }), useLocalSearchParams: () => mockParams }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
const MINE = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266';
const USDC = '0x5FbDB2315678afecb367f032d93F642f64180aa3';
const mockAccount = { id: 'a1', walletId: 'w1', index: 0, address: MINE, name: 'わたし', icon: 'user', color: 'blue' };
let mockWalletKind = 'mnemonic';
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({ accounts: { wallets: [{ id: 'w1', kind: mockWalletKind, backup: 'paper', createdAt: 1 }], accounts: [mockAccount], activeId: 'a1' }, activeStatus: 'ok' }),
}));
jest.mock('@/wallet/tokenPicture', () => ({ useTokenPicture: () => null }));
jest.mock('@/wallet/chainState', () => ({
  useNetwork: () => [{ id: 'local', name: 'ローカル（開発用）', chain: { id: 31337 } }, jest.fn()],
  useTokens: () => [
    { id: 'local:ETH', network: 'local', symbol: 'ETH', note: '', decimals: 18, address: null, mark: 'Ξ' },
    { id: 'local:USDC', network: 'local', symbol: 'USDC', note: '', decimals: 6, address: '0x5FbDB2315678afecb367f032d93F642f64180aa3', mark: '$' },
  ],
}));
const mockQr = jest.fn();
jest.mock('@/components/wallet/QrCode', () => ({ QrCode: (props: object) => (mockQr(props), null) }));

const WORDS = 'このQRを正しく読めないウォレットもあるため、送り手のウォレットがEthPay以外の場合は、送金先アドレスが上記の通りになっているか確認してもらってください。';
const LINES = ['0xf39F d6e5 1aad 88F6 F4ce', '6aB8 8272 79cf fFb9 2266'];

const press = (el: Parameters<typeof fireEvent.press>[0]) => act(async () => fireEvent.press(el));
async function ask(digit = '5') {
  await press(screen.getByText('金額を決めて請求する'));
  await press(await screen.findByText(digit));
  await press(screen.getByRole('button', { name: 'この金額で請求する' }));
}
const qr = () => mockQr.mock.lastCall[0] as { value: string; size: number };
/** Every text drawn, in the order it stands on the screen. */
const texts = () => screen.getAllByText(/./).map((x) => [x.props.children].flat().join(''));

beforeEach(() => {
  mockParams = {};
  mockWalletKind = 'mnemonic';
  mockWindow = { width: 412, height: 915, scale: 2.6, fontScale: 1 };
  mockQr.mockClear();
  mockShare.mockClear();
});

it('the address is whole from the start, in two lines, and nothing shortens it (D14)', async () => {
  await renderWithTheme(<ReceiveScreen />);
  expect(groupedLines(MINE)).toEqual(LINES);
  for (const line of LINES) expect(screen.getByText(line)).toBeTruthy();
  expect(screen.queryByText(/…/)).toBeNull();
  // Read out as one address, and not a button any more.
  expect(screen.getByLabelText(`アドレス ${MINE}`)).toBeTruthy();
  expect(screen.queryByRole('button', { name: `アドレス ${MINE}` })).toBeNull();
});

it('the share button is still there, beside the name, for a key brought in on its own too', async () => {
  mockWalletKind = 'privateKey';
  await renderWithTheme(<ReceiveScreen />);
  expect(screen.getByText('鍵から読み込み')).toBeTruthy();
  await press(screen.getByRole('button', { name: 'アドレスを共有する' }));
  expect(mockShare).toHaveBeenCalledWith({ message: MINE });
});

it("a token's request: the owner's words, right under the address they speak of (D13)", async () => {
  mockParams = { token: 'local:USDC' };
  await renderWithTheme(<ReceiveScreen />);
  expect(screen.queryByText(WORDS)).toBeNull();
  await ask();
  // What a wallet that does not know the form would take for the recipient.
  expect(qr().value.match(/0x[0-9a-fA-F]{40}/)?.[0]).toBe(USDC);
  const all = texts();
  expect(all.slice(all.indexOf(LINES[0]), all.indexOf(LINES[0]) + 3)).toEqual([...LINES, WORDS]);
});

it("ether's request starts with the owner's own address: no words", async () => {
  await renderWithTheme(<ReceiveScreen />);
  await ask();
  expect(qr().value.match(/0x[0-9a-fA-F]{40}/)?.[0]).toBe(MINE);
  expect(screen.queryByText(WORDS)).toBeNull();
});

it('another currency drops the amount, and the words with it', async () => {
  mockParams = { token: 'local:USDC' };
  await renderWithTheme(<ReceiveScreen />);
  await ask();
  await press(screen.getByRole('button', { name: '前の通貨' }));
  expect(qr().value).toBe(MINE);
  expect(screen.queryByText(WORDS)).toBeNull();
});

it('「金額を変える」 comes last, after what is to be read, and changes the amount', async () => {
  mockParams = { token: 'local:USDC' };
  await renderWithTheme(<ReceiveScreen />);
  await ask('5');
  expect(qr().value).toContain('uint256=5000000');
  const all = texts();
  expect(all.indexOf('金額を変える')).toBeGreaterThan(all.indexOf('ローカル（開発用） で受け取れます'));
  await press(screen.getByRole('button', { name: '金額を変える' }));
  await press(await screen.findByText('7'));
  await press(screen.getByRole('button', { name: 'この金額で請求する' }));
  expect(qr().value).toContain('uint256=7000000');
});

it.each([
  [915, 268, 268],
  // A low screen: the QR gives way, but never so far that another phone cannot read it (receiveQrRead.d14).
  [780, 268, 229],
  // Lower still: the buttons are not pinned any more, and the QR has their room.
  [640, 268, 208],
])('a screen %i high: the QR is %i wide with the address alone, %i with a request', async (height, plain, asked) => {
  mockWindow = { ...mockWindow, height };
  mockParams = { token: 'local:USDC' };
  await renderWithTheme(<ReceiveScreen />);
  expect(qr().size).toBe(plain);
  await ask();
  expect(qr().size).toBe(asked);
});
