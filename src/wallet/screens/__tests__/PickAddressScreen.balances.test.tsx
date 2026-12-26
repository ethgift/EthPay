/**
 * 6-5 使うアドレスを選ぶ, after the words were read in: which addresses are ticked for the owner, and what the screen
 * says of the balances it looked at (C291, C292, C293, C301). The balances are made up, address by address.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import { renderWithTheme } from '@/test/render';

import PickAddressScreen from '../PickAddressScreen';

jest.mock('expo-router', () => ({ useRouter: () => ({ push: jest.fn(), dismissTo: jest.fn() }) }));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: jest.fn() }) }));
jest.mock('@/wallet/AuthProvider', () => ({ useAuthorize: () => jest.fn(async () => true) }));
const mockStartImport = jest.fn();
const mockWallet = { status: 'new', setupRound: 0, accounts: { accounts: [] as { address: string }[] }, unverified: [], startImport: mockStartImport };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('@/wallet/importDraft', () => ({ importDraft: { get: () => 'stand-in', cloud: () => null, clear: jest.fn() } }));
/** The address of number n, for reading only. */
const mockAt = (n: number) => `0x${String(n).padStart(40, '0')}`;
jest.mock('@/core/wallet/derive', () => ({
  seedFromMnemonic: () => new Uint8Array(64),
  deriveAddresses: (_seed: Uint8Array, from: number, n: number) => Array.from({ length: n }, (_, i) => ({ index: from + i, address: mockAt(from + i + 1) })),
}));
/** By number; not named: read as nothing. */
let mockHeld: Record<number, { eth?: bigint; jpyc?: bigint } | 'no answer'> = {};
const mockFetch = jest.fn(async (_c: unknown, address: string) => {
  const h = mockHeld[Number(address.slice(2))] ?? { eth: 0n, jpyc: 0n };
  if (h === 'no answer') throw new Error('No answer.');
  return h;
});
jest.mock('@/core/tokens/balances', () => ({ fetchBalances: (c: unknown, a: string) => mockFetch(c, a) }));
jest.mock('@/wallet/chainState', () => ({ getClient: () => ({}), useNetwork: () => [{ id: 'ethereum', name: 'Ethereum' }] }));
jest.mock('@/wallet/tokenState', () => ({ shownTokens: () => [{ id: 'eth' }, { id: 'jpyc' }] }));

const settle = () => act(async () => void (await new Promise((r) => setTimeout(r, 60))));
const press = (text: string) =>
  act(async () => {
    fireEvent.press(screen.getByText(text));
  });
const ticked = () =>
  screen
    .getAllByRole('checkbox')
    .map((r, i) => (r.props['aria-checked'] || r.props.accessibilityState?.checked ? i + 1 : 0))
    .filter(Boolean);
async function open() {
  await renderWithTheme(<PickAddressScreen />);
  await settle();
}

beforeEach(() => {
  jest.clearAllMocks();
  mockHeld = {};
  mockWallet.accounts.accounts = [];
});

it('「もっと表示する」 finding another address with a balance leaves the first one, which has one too, ticked (C291)', async () => {
  mockHeld = { 1: { eth: 5n, jpyc: 0n }, 6: { eth: 0n, jpyc: 7n } };
  await open();
  expect(ticked()).toEqual([1]);
  await press('もっと表示する');
  await settle();
  expect(ticked()).toEqual([1, 6]);
  await press('2 つを追加する');
  expect(mockStartImport.mock.calls[0][0].picks.map((p: { index: number }) => p.index)).toEqual([0, 5]);
});

it('the first one gives way only when it was read as empty; not read is not empty (C291, C292)', async () => {
  mockHeld = { 3: { eth: 1n } };
  await open();
  expect(ticked()).toEqual([3]);
  await screen.unmount();
  // One of its currencies had no answer.
  mockHeld = { 1: { eth: 0n }, 3: { eth: 1n } };
  await open();
  expect(ticked()).toEqual([1, 3]);
});

it('picked by hand, nothing is ticked or taken away any more', async () => {
  await open();
  await act(async () => {
    fireEvent.press(screen.getAllByRole('checkbox')[1]);
  });
  mockHeld = { 6: { eth: 1n } };
  await press('もっと表示する');
  await settle();
  expect(ticked()).toEqual([1, 2]);
});

it('says which network it looks at, that it is reading, and that it could not read; asked again, only what was not read (C292, C301)', async () => {
  mockHeld = { 2: 'no answer', 4: { eth: 1n } };
  let go = () => {};
  mockFetch.mockImplementationOnce(() => new Promise((r) => (go = () => r({ eth: 0n, jpyc: 0n }))));
  await open();
  expect(screen.getByTestId('pick-network')).toHaveTextContent('ここに出る残高は、Ethereum のものだけです。');
  expect(screen.getByText('残高を読んでいます…')).toBeTruthy();
  await act(async () => go());
  expect(screen.queryByText('残高を読んでいます…')).toBeNull();
  expect(mockFetch).toHaveBeenCalledTimes(5);
  mockHeld = { 2: { eth: 2n } };
  await press('残高を読めませんでした　もう一度');
  expect(mockFetch).toHaveBeenCalledTimes(6);
  expect(screen.getByText('2番目　残高あり')).toBeTruthy();
  expect(screen.queryByText('残高を読めませんでした　もう一度')).toBeNull();
  expect(ticked()).toEqual([2, 4]);
});

it('an address in the wallet already says so and cannot be picked (C293)', async () => {
  mockWallet.accounts.accounts = [{ address: mockAt(1) }];
  mockHeld = { 1: { eth: 5n } };
  await open();
  expect(screen.getByText('1番目　追加済み')).toBeTruthy();
  expect(ticked()).toEqual([]);
  await act(async () => {
    fireEvent.press(screen.getAllByRole('checkbox')[0]);
  });
  expect(ticked()).toEqual([]);
  await act(async () => {
    fireEvent.press(screen.getAllByRole('checkbox')[1]);
  });
  await press('1 つを追加する');
  expect(mockStartImport.mock.calls[0][0].picks.map((p: { index: number }) => p.index)).toEqual([1]);
});

it.each([['new', true], ['unlocked', false]])('wallet %s: what does not come back is said at the first run only (C294)', async (status, said) => {
  mockWallet.status = status;
  await open();
  expect(!!screen.queryByText('戻るのは、アドレスとお金だけです。アドレス帳や送金の記録、設定は戻りません。')).toBe(said);
  mockWallet.status = 'new';
});
