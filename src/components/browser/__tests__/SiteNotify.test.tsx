import { act, fireEvent, screen } from '@testing-library/react-native';
import type { ComponentProps } from 'react';

import { ToastProvider } from '@/components/motion/Toast';
import { NETWORKS } from '@/core/chain/networks';
import { renderWithTheme } from '@/test/render';
import { testClock } from '@/test/testClock';
import { currentSiteNotices, pushSiteNotice, resetSiteNotice, setSiteOpener } from '@/wallet/siteNotice';

import { RequestSheet } from '../RequestSheet';
import { TxNoticeLayer } from '../TxNoticeLayer';
import { WalletSheet } from '../WalletSheet';

// Knows no address (audit M16): a recipient is someone the owner has not sent to.
jest.mock('@/wallet/knownRecipients', () => jest.requireActual('@/test/knownRecipientsMock').noneKnown);
jest.mock('expo-router', () => ({ useRouter: () => ({ back: jest.fn(), canGoBack: () => true, replace: jest.fn() }) }));
jest.mock('expo-clipboard', () => ({ setStringAsync: jest.fn() }));
const mockContacts: never[] = [];
jest.mock('@/wallet/protectedStores', () => ({ getContactsStore: () => ({ get: () => mockContacts, subscribe: () => () => {} }) }));
jest.mock('@/wallet/tokenState', () => ({ allTokens: () => [] }));
jest.mock('@/wallet/WalletProvider', () => ({ useWallet: () => ({ accounts: { accounts: [], wallets: [] } }) }));
jest.mock('@/wallet/chainState', () => ({
  getClient: () => ({}),
  useNetwork: () => [{ id: 'ethereum', name: 'Ethereum', chain: { id: 1 }, explorer: 'https://etherscan.io' }, () => {}],
  useTokens: () => [],
  useBalances: () => ({ balances: {} }),
}));
jest.mock('@/components/wallet/NetworkList', () => ({ NetworkList: () => null }));
jest.mock('@/wallet/txActivity', () => ({ useActivity: () => [] }));

const CHAT = 'https://chat.example';
// The sheet's buttons take a tap only a moment after it is shown (audit L25).
const { later } = testClock();

describe("a site's notices and its leave to notify", () => {
  afterEach(async () => {
    await act(async () => resetSiteNotice());
  });

  it("draws a site's notice with the site's address on it, and a tap brings its page to the front", async () => {
    const show = jest.fn();
    setSiteOpener('root', { busy: () => false, show });
    const closeSheet = jest.fn();
    await renderWithTheme(<TxNoticeLayer closeSheet={closeSheet} />);
    expect(screen.queryByTestId('site-notice-chat.example')).toBeNull();
    await act(async () => void pushSiteNotice({ origin: CHAT, url: `${CHAT}/room/3`, tab: 't2', title: 'さくら', body: 'こんにちは' }));
    const notice = screen.getByTestId('site-notice-chat.example');
    expect(notice.props.accessibilityLabel).toBe('chat.example から。さくら。こんにちは。ページを開く');
    expect(screen.getByText('chat.example')).toBeTruthy();
    expect(screen.getByText('さくら')).toBeTruthy();
    expect(screen.getByText('こんにちは')).toBeTruthy();
    await fireEvent.press(notice);
    expect(closeSheet).toHaveBeenCalled();
    expect(show).toHaveBeenCalledWith({ url: `${CHAT}/room/3`, tab: 't2' });
    expect(currentSiteNotices()).toEqual([]);
  });

  it('asks the owner before a site may notify', async () => {
    const onApprove = jest.fn();
    const onReject = jest.fn();
    await renderWithTheme(<RequestSheet request={{ kind: 'notify', host: 'chat.example' }} network={NETWORKS.ethereum} onApprove={onApprove} onReject={onReject} />);
    expect(screen.getByText(/通知を受け取りますか/)).toBeTruthy();
    expect(screen.getByText('chat.example')).toBeTruthy();
    // What is allowed is said (D67, audit M14): a month ahead at most, the site's words under EthPay's name, its name on top.
    expect(screen.getByText('決めた時刻に、スマホの通知が出る（30日先まで）')).toBeTruthy();
    expect(screen.getByText('このサイトの文が、EthPay の通知として出る')).toBeTruthy();
    expect(screen.getByText('通知の題に、このサイトの名前が付く')).toBeTruthy();
    later();
    await fireEvent.press(screen.getByText('やめる'));
    expect(onReject).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText('受け取る'));
    expect(onApprove).toHaveBeenCalledTimes(1);
  });

  const account = { id: 'a1', name: 'アドレス 1', address: '0x00000000000000000000000000000000000000aa', icon: 'person', color: 'blue' } as unknown as ComponentProps<typeof WalletSheet>['account'];
  const sheet = (over: Partial<ComponentProps<typeof WalletSheet>>) => (
    <ToastProvider>
      <WalletSheet visible onClose={() => {}} host="chat.example" connected={null} account={account} onSelect={() => {}} onConnect={async () => true} onDisconnect={() => 0} onQuit={() => {}} onOpenLink={() => {}} {...over} />
    </ToastProvider>
  );

  it("says in the wallet sheet's page of the site that it may notify, and lets the owner stop it", async () => {
    const onStopNotify = jest.fn();
    await renderWithTheme(sheet({ notify: { timers: 3 }, onStopNotify }));
    await fireEvent.press(screen.getByLabelText(/chat.example と.*変える/));
    expect(screen.getByText('通知を受け取っています')).toBeTruthy();
    expect(screen.getByText('これから出る通知 3件')).toBeTruthy();
    await fireEvent.press(screen.getByLabelText('このサイトの通知を止める'));
    expect(onStopNotify).toHaveBeenCalledTimes(1);
  });

  it('says nothing of notifying for a site that may not', async () => {
    await renderWithTheme(sheet({ notify: null }));
    await fireEvent.press(screen.getByLabelText(/chat.example と.*変える/));
    expect(screen.queryByText('通知を受け取っています')).toBeNull();
  });

  it('shows the way to exact times, and "later" is an answer too', async () => {
    const onApprove = jest.fn();
    const onReject = jest.fn();
    await renderWithTheme(<RequestSheet request={{ kind: 'exact-times', host: 'chat.example' }} network={NETWORKS.ethereum} onApprove={onApprove} onReject={onReject} />);
    expect(screen.getByText(/時刻ちょうどに/)).toBeTruthy();
    later();
    await fireEvent.press(screen.getByText('あとで'));
    expect(onReject).toHaveBeenCalledTimes(1);
    await fireEvent.press(screen.getByText('設定を開く'));
    expect(onApprove).toHaveBeenCalledTimes(1);
  });

  it('says in the wallet sheet when the phone would show the timers late, and leads to its setting', async () => {
    const onExactTimes = jest.fn();
    await renderWithTheme(sheet({ notify: { timers: 3, late: true }, onExactTimes }));
    await fireEvent.press(screen.getByLabelText(/chat.example と.*変える/));
    await fireEvent.press(screen.getByLabelText('通知がおくれることがあります。スマホの設定を開く'));
    expect(onExactTimes).toHaveBeenCalledTimes(1);
    await screen.unmount();
    await renderWithTheme(sheet({ notify: { timers: 3, late: false } }));
    await fireEvent.press(screen.getByLabelText(/chat.example と.*変える/));
    expect(screen.queryByText('通知がおくれることがあります')).toBeNull();
  });
});
