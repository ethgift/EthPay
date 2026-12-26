/**
 * Audit A4-L81: a notice pressed at a register with 「画面をロックする」 opened the history over the payment screen; the
 * register closed it again, but went back to its menu, and the payment screen with its watch was gone: the customer's
 * payment was never shown. A notice opens nothing there now, and what is closed goes back to the payment screen.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import RegisterLayout from '@/app/register/_layout';
import type { TxRecord } from '@/core/activity/activity';
import type { Shop } from '@/core/shop/shop';
import { renderWithTheme } from '@/test/render';
import { shopSession } from '@/wallet/shopState';
import { pushSiteNotice, resetSiteNotice } from '@/wallet/siteNotice';
import { TxNoticeHost } from '@/wallet/TxNoticeHost';
import { pushNotice, resetTxNotice } from '@/wallet/txNotice';

jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d };
});
const RECORD = { id: 't1', fn: '送金', state: 'done' } as unknown as TxRecord;
jest.mock('@/wallet/txActivity', () => ({
  useActivity: () => [],
  getActivityStore: () => ({ get: () => [{ id: 't1', fn: '送金', state: 'done' }] }),
  onTxEnded: () => () => {},
  checkAll: async () => {},
}));
let mockTapped: ((tap: { tx: string }) => void) | null = null;
jest.mock('@/wallet/phoneNotice', () => ({
  ...jest.requireActual('@/wallet/phoneNotice'),
  askToNotify: () => {},
  watchInBackground: () => {},
  onPhoneNoticeTapped: (cb: (tap: { tx: string }) => void) => {
    mockTapped = cb;
    return () => {};
  },
}));
jest.mock('@/wallet/sponsoredWatch', () => ({ resumeSponsoredWatches: () => {} }));
jest.mock('@/wallet/siteNotifyState', () => ({ ...jest.requireActual('@/wallet/siteNotifyState'), upgradeSiteTimers: async () => {}, mayOpenFromNotice: () => true }));
const mockRouter = { push: jest.fn(), back: jest.fn(), replace: jest.fn(), canGoBack: () => true, dismissTo: jest.fn() };
let mockSegments: string[] = ['register', 'pay'];
let mockParams: Record<string, string> = {};
jest.mock('expo-router', () => ({
  useRouter: () => mockRouter,
  router: mockRouter,
  Stack: () => null,
  useSegments: () => mockSegments,
  useGlobalSearchParams: () => mockParams,
  usePreventRemove: () => {},
}));
jest.mock('@/components/motion/Toast', () => ({ useToast: () => ({ show: () => {} }) }));
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ status: 'unlocked' }) }));

const HELD = { locked: true } as Shop;
const SITE = { origin: 'https://chat.example', url: 'https://chat.example/room', tab: '1', title: 'Hi', body: '' };

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
});
afterEach(async () => {
  await act(async () => {
    shopSession.payScreen(null);
    shopSession.close();
    resetTxNotice();
    resetSiteNotice();
  });
  jest.useRealTimers();
});

const press = async (id: string) => act(async () => void fireEvent.press(screen.getByTestId(id)));

describe('a notice pressed', () => {
  it('opens the history, or the site, as before while no register is held', async () => {
    shopSession.open('cafe', { locked: false } as Shop);
    await renderWithTheme(<TxNoticeHost />);
    await act(async () => pushNotice(RECORD));
    await press('notice-t1');
    expect(mockRouter.push).toHaveBeenCalledWith({ pathname: '/history', params: { tx: 't1' } });
    await act(async () => void mockTapped!({ tx: 't1' }));
    await act(async () => void jest.advanceTimersByTime(1000));
    expect(mockRouter.push).toHaveBeenCalledTimes(2);
  });

  it('opens nothing at a held register: a transaction’s, a site’s, and the phone’s own', async () => {
    shopSession.open('cafe', HELD);
    await renderWithTheme(<TxNoticeHost />);
    await act(async () => {
      pushNotice(RECORD);
      pushSiteNotice(SITE);
    });
    await press('notice-t1');
    // It is put away all the same.
    expect(screen.queryByTestId('notice-t1')).toBeNull();
    await act(async () => void fireEvent.press(screen.getByText('Hi')));
    await act(async () => void mockTapped!({ tx: 't1' }));
    await act(async () => void jest.advanceTimersByTime(1000));
    expect(mockRouter.push).not.toHaveBeenCalled();
    // Nor later, once the register is closed.
    await act(async () => shopSession.close());
    await act(async () => void jest.advanceTimersByTime(5000));
    expect(mockRouter.push).not.toHaveBeenCalled();
  });
});

describe('a screen from outside over a held register is closed', () => {
  it('back to the payment screen while that is up', async () => {
    shopSession.open('cafe', HELD);
    const pay = { id: 'cafe', amount: '450' };
    shopSession.payScreen(pay);
    mockSegments = ['history'];
    mockParams = {};
    await renderWithTheme(<RegisterLayout />);
    expect(mockRouter.dismissTo).toHaveBeenCalledWith({ pathname: '/register/pay', params: pay });
  });

  it('back to the menu when there is no payment screen, or it is not this register’s', async () => {
    shopSession.open('cafe', HELD);
    shopSession.payScreen({ id: 'other', amount: '450' });
    mockSegments = ['history'];
    mockParams = {};
    await renderWithTheme(<RegisterLayout />);
    expect(mockRouter.dismissTo).toHaveBeenCalledWith({ pathname: '/register', params: { id: 'cafe' } });
  });
});
