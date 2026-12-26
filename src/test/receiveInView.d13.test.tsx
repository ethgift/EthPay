/**
 * 2-2 受け取る on low phones, the owner's decisions D13 and D14 of 2026-12-24: whoever holds the phone up to be read does not
 * scroll, so the whole address, and the words under a token's request, are in view as the screen opens. The QR gives way
 * for them; where that is not enough, the buttons do not stay pinned over them but come after them (found 2026-12-24: on an
 * iPhone SE the address itself lay under the buttons). The heights are added up as in test/heights.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import ReceiveScreen from '@/app/receive';
import { hidden, PHONES, pinnedHeight, type Phone } from '@/test/heights';
import { renderWithTheme } from '@/test/render';

const LAST_LINE = '6aB8 8272 79cf fFb9 2266';
const WORDS = 'このQRを正しく読めないウォレットもあるため、送り手のウォレットがEthPay以外の場合は、送金先アドレスが上記の通りになっているか確認してもらってください。';

let mockPhone: Phone;
jest.mock('react-native/Libraries/Utilities/useWindowDimensions', () => ({ __esModule: true, default: () => ({ ...mockPhone, scale: 2 }) }));
jest.mock('react-native-safe-area-context', () => ({
  ...jest.requireActual('react-native-safe-area-context/jest/mock').default,
  useSafeAreaInsets: () => ({ top: mockPhone.top, bottom: mockPhone.bottom, left: 0, right: 0 }),
}));
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), push: jest.fn(), replace: jest.fn() }), useLocalSearchParams: () => ({}) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
jest.mock('@/wallet/WalletProvider', () => ({
  useWallet: () => ({
    accounts: {
      wallets: [{ id: 'w1', kind: 'mnemonic', backup: 'paper', createdAt: 1 }],
      accounts: [{ id: 'a1', walletId: 'w1', index: 0, address: '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266', name: 'わたし', icon: 'user', color: 'blue' }],
      activeId: 'a1',
    },
    activeStatus: 'ok',
  }),
}));
jest.mock('@/wallet/chainState', () => ({
  useNetwork: () => [{ id: 'ethereum', name: 'Ethereum', chain: { id: 1 } }, jest.fn()],
  useTokens: () => [{ id: 'ethereum:JPYC', network: 'ethereum', symbol: 'JPYC', note: '', decimals: 18, address: '0xE7C3D8C9a439feDe00D2600032D5dB0Be71C3c29', mark: '¥' }],
}));

async function open(phone: Phone, asking?: 'asking for an amount') {
  mockPhone = phone;
  await renderWithTheme(<ReceiveScreen />);
  if (!asking) return;
  await act(async () => fireEvent.press(screen.getByText('金額を決めて請求する')));
  await act(async () => fireEvent.press(await screen.findByText('5')));
  await act(async () => fireEvent.press(screen.getByRole('button', { name: 'この金額で請求する' })));
}
/** Every text drawn, in the order it stands on the screen. */
const texts = () => screen.getAllByText(/./).map((x) => [x.props.children].flat().join(''));

// The lowest phones here, with the three buttons and the SE, are the ones it did not fit on.
const HIGH_ENOUGH = ['iPhone 17 (402 x 874)', 'iPhone 16 (393 x 852)', 'iPhone 14 (390 x 844)', 'iPhone SE (375 x 667)', 'Android, 412 x 915', 'Android, 360 x 780 with the three buttons'] as const;

it.each(HIGH_ENOUGH)('%s: the whole address is in view, with no amount and with one', async (name) => {
  await open(PHONES[name]);
  expect(hidden(LAST_LINE, PHONES[name])).toBe(0);
  await act(async () => screen.unmount());
  await open(PHONES[name], 'asking for an amount');
  expect(hidden(LAST_LINE, PHONES[name])).toBe(0);
});

it.each(HIGH_ENOUGH)("%s: the owner's words under a token's request are in view", async (name) => {
  await open(PHONES[name], 'asking for an amount');
  expect(hidden(WORDS, PHONES[name])).toBe(0);
});

it.each([
  // As ever, where all of it fits: the buttons stay at the bottom of the screen.
  ['iPhone 16 (393 x 852)', undefined, true],
  ['iPhone 16 (393 x 852)', 'asking for an amount', true],
  ['iPhone SE (375 x 667)', undefined, false],
  ['iPhone SE (375 x 667)', 'asking for an amount', false],
  ['Android, 360 x 780 with the three buttons', undefined, true],
  ['Android, 360 x 780 with the three buttons', 'asking for an amount', false],
] as const)('%s, %s: the copy button is pinned: %s', async (name, asking, pinned) => {
  await open(PHONES[name], asking);
  expect(pinnedHeight(PHONES[name]) > 0).toBe(pinned);
  // Pinned or not, each button is there once, and the copy button before the other.
  const all = texts();
  const second = asking ? '金額を変える' : '金額を決めて請求する';
  for (const label of ['アドレスをコピー', second]) expect(all.filter((x) => x === label)).toHaveLength(1);
  const last = all.indexOf('Ethereum で受け取れます');
  if (!pinned) expect(all.slice(last, last + 3)).toEqual(['Ethereum で受け取れます', 'アドレスをコピー', second]);
});

// React Native's own number for one of the iPhone's larger text sizes (React/Base/RCTUtils.mm, RCTFontSizeMultiplier).
it('large text: nothing is pinned, so that both buttons can be scrolled to', async () => {
  const phone = { ...PHONES['iPhone 16 (393 x 852)'], fontScale: 2.143 };
  await open(phone);
  expect(pinnedHeight(phone)).toBe(0);
  expect(screen.getByRole('button', { name: 'アドレスをコピー' })).toBeTruthy();
  expect(screen.getByRole('button', { name: '金額を決めて請求する' })).toBeTruthy();
});
