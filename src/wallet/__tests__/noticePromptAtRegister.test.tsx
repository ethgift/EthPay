/**
 * Question 3 of the 2026-12-14 emulator check (the register missed payments), found on 2026-12-15: the register's own
 * send of a 「手数料はお店」 payment was the app's first transaction, so the phone's question 「通知の送信を許可しますか？」
 * came up at the counter. It puts the app in the background; left up longer than the auto lock (1 minute), the app
 * locked itself as it came back, which closes the register, and the customer's payment was never shown. The question
 * is now not put while the register is open; it comes once it is closed, if something is still on its way.
 */
import { act } from '@testing-library/react-native';

import type { Shop } from '@/core/shop/shop';
import { renderWithTheme } from '@/test/render';
import { shopSession } from '@/wallet/shopState';
import { TxNoticeHost } from '@/wallet/TxNoticeHost';

jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d };
});
const mockOut: { state: string }[] = [];
jest.mock('@/wallet/txActivity', () => ({
  useActivity: () => mockOut,
  getActivityStore: () => ({ get: () => [] }),
  onTxEnded: () => () => {},
  checkAll: async () => {},
}));
const mockAsk = jest.fn();
jest.mock('@/wallet/phoneNotice', () => ({
  ...jest.requireActual('@/wallet/phoneNotice'),
  askToNotify: () => mockAsk(),
  watchInBackground: () => {},
  onPhoneNoticeTapped: () => () => {},
}));
jest.mock('@/wallet/sponsoredWatch', () => ({ resumeSponsoredWatches: () => {} }));
jest.mock('@/wallet/siteNotifyState', () => ({ ...jest.requireActual('@/wallet/siteNotifyState'), upgradeSiteTimers: async () => {} }));
const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true, dismissTo: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter, router: mockRouter }));
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ status: 'unlocked' }) }));

const SHOP = { locked: false } as Shop;

afterEach(() => {
  mockOut.length = 0;
  mockAsk.mockClear();
  shopSession.close();
});

describe('the phone’s question to allow notifications', () => {
  it('is put when the first transaction is on its way, as before', async () => {
    mockOut.push({ state: 'sent' });
    await renderWithTheme(<TxNoticeHost />);
    expect(mockAsk).toHaveBeenCalledTimes(1);
  });

  it('is not put while the register is open (its own send, a customer’s payment on its way), and comes once it is closed', async () => {
    shopSession.open('cafe', SHOP);
    mockOut.push({ state: 'sent' });
    await renderWithTheme(<TxNoticeHost />);
    expect(mockAsk).not.toHaveBeenCalled();
    await act(async () => shopSession.close());
    expect(mockAsk).toHaveBeenCalledTimes(1);
  });
});
