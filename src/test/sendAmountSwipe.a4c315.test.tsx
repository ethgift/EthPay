/**
 * Audit A4, C315: while 「つぎへ」 is grey (the balance, or the gas the recipient needs, not read yet), a swipe to the
 * left over the number keys went on all the same: a token said 「手数料の ETH が足りません」 for an ETH balance not read
 * yet, and ETH went to the confirm screen. The real AmountScreen; the swipe's wrapper hands its onNext out.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import AmountScreen from '@/app/send/amount';
import { getSettingsStore } from '@/store/settings';
import { renderWithTheme } from '@/test/render';
import { sendDraft } from '@/wallet/sendDraft';

const mockPush = jest.fn();
jest.mock('expo-router', () => ({ useIsFocused: () => true, useRouter: () => ({ push: mockPush, back: jest.fn(), replace: jest.fn(), dismissTo: jest.fn() }) }));
jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const driver = memoryDriver();
  return { driverPersists: () => false, appDriver: () => driver };
});
// Public development addresses (Hardhat/Foundry), no real funds.
const TO = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC' as const;
const mockWallet = { accounts: { wallets: [], accounts: [{ id: 'a1', name: 'メイン', address: '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' }], activeId: 'a1' } };
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => mockWallet }));
jest.mock('@/wallet/useCloseSend', () => ({ useCloseSend: () => jest.fn(), useEndSend: () => jest.fn() }));
const mockSwipe: { onNext?: () => void } = {};
jest.mock('@/components/motion/SwipeNext', () => ({
  SwipeNext: ({ onNext, children }: { onNext?: () => void; children: unknown }) => {
    mockSwipe.onNext = onNext;
    return children;
  },
}));
const mockRead: { balances: Record<string, bigint> | null; gas: Promise<bigint> } = { balances: null, gas: Promise.resolve(21_000n) };
jest.mock('@/wallet/feeQuote', () => ({ plainSendGas: () => mockRead.gas, tokenSendGas: async () => 60_000n }));
jest.mock('@/wallet/chainState', () => ({ ...jest.requireActual('@/wallet/chainState'), useBalances: () => ({ balances: mockRead.balances, status: mockRead.balances ? 'ok' : 'loading' }), useMaxFeePerGas: () => 1n }));

/** The screen with `amount` in it: whether the button takes a press, then a swipe over the keys. */
async function swipe(tokenId: string, amount: bigint | null) {
  sendDraft.reset();
  sendDraft.set({ to: TO, tokenId, amount });
  await renderWithTheme(<AmountScreen />);
  await act(async () => {});
  await act(async () => fireEvent.press(screen.getByText('つぎへ')));
  const pressed = mockPush.mock.calls.length > 0;
  mockPush.mockClear();
  await act(async () => mockSwipe.onNext?.());
  return { pressed, swiped: mockPush.mock.calls.length > 0 };
}

beforeEach(() => {
  mockPush.mockClear();
  getSettingsStore().set('network', 'ethereum');
  mockRead.balances = { 'ethereum:JPYC': 10n ** 22n, 'ethereum:COINU': 0n, 'ethereum:ETH': 10n ** 18n };
  mockRead.gas = Promise.resolve(21_000n);
});

it('the balance not read yet: neither goes on, and nothing is said to be short', async () => {
  mockRead.balances = null;
  expect(await swipe('ethereum:JPYC', 10n ** 18n)).toEqual({ pressed: false, swiped: false });
  expect(screen.queryByText('手数料の ETH が足りません')).toBeNull();
});

it('the gas the recipient needs not known yet: neither goes on', async () => {
  mockRead.gas = new Promise(() => undefined);
  expect(await swipe('ethereum:ETH', 10n ** 17n)).toEqual({ pressed: false, swiped: false });
});

it('no amount: neither; everything there: both', async () => {
  expect(await swipe('ethereum:ETH', null)).toEqual({ pressed: false, swiped: false });
  await screen.unmount();
  expect(await swipe('ethereum:ETH', 10n ** 17n)).toEqual({ pressed: true, swiped: true });
});
