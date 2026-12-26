/**
 * Audit L27: 設定 › 通知を許可したサイト › お知らせの履歴. The notices sites put on the screen, newest first, each
 * as the site speaking (its address first); a row opens its page while the site may still notify; 「すべて消す」
 * asks before anything is forgotten.
 */
import { act, fireEvent, screen } from '@testing-library/react-native';

import NoticeHistoryScreen from '@/app/settings/notice-history';
import NotifySitesScreen from '@/app/settings/notify-sites';
import { ToastProvider } from '@/components/motion/Toast';
import { renderWithTheme } from '@/test/render';
import { resetSiteNotice, setSiteOpener } from '@/wallet/siteNotice';
import { getNoticeLogStore, logSiteNotice, resetNoticeLog } from '@/wallet/siteNoticeLog';
import { allowSite, forbidSite, resetSiteNotifyState } from '@/wallet/siteNotifyState';

jest.mock('@/wallet/appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  let d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d, __fresh: () => (d = memoryDriver()) };
});
jest.mock('@/wallet/phoneNotice', () => ({
  ...jest.requireActual('@/wallet/phoneNotice'),
  cancelSiteTimer: async () => {},
  dismissSiteTimers: async () => {},
}));
const mockRouter = { push: jest.fn(), back: jest.fn() };
jest.mock('expo-router', () => ({ useRouter: () => mockRouter }));

const CHAT = 'https://chat.example';
const SHOP = 'https://shop.example';
const render = (ui: React.ReactElement) => renderWithTheme(<ToastProvider>{ui}</ToastProvider>);

beforeEach(() => {
  jest.requireMock('@/wallet/appDriver').__fresh();
  resetSiteNotifyState();
  resetNoticeLog();
  resetSiteNotice();
  mockRouter.push.mockClear();
});

describe('L27: the history of site notices', () => {
  it('is reached from the list of sites allowed to notify', async () => {
    await render(<NotifySitesScreen />);
    await fireEvent.press(screen.getByRole('button', { name: 'お知らせの履歴' }));
    expect(mockRouter.push).toHaveBeenCalledWith('/settings/notice-history');
  });

  it('says so when there is none', async () => {
    await render(<NoticeHistoryScreen />);
    expect(screen.getByText('お知らせはまだありません')).toBeTruthy();
    expect(screen.queryByText('すべて消す')).toBeNull();
  });

  it('lists them newest first, each under its site’s address, and a row opens its page', async () => {
    const now = Date.now();
    allowSite(CHAT, now);
    allowSite(SHOP, now);
    logSiteNotice({ origin: CHAT, url: `${CHAT}/room/3`, tab: 't2', title: 'さくら', body: 'こんにちは' }, now - 60_000);
    logSiteNotice({ origin: SHOP, url: `${SHOP}/sale`, tab: 't5', title: '入荷しました', body: '' }, now - 1000);
    const show = jest.fn();
    setSiteOpener('root', { busy: () => false, show });
    await render(<NoticeHistoryScreen />);
    const rows = screen.getAllByRole('button').filter((b) => /から。/.test(b.props.accessibilityLabel ?? ''));
    expect(rows.map((r) => r.props.accessibilityLabel.split('。')[0])).toEqual(['shop.example から', 'chat.example から']);
    expect(screen.getByText('さくら')).toBeTruthy();
    expect(screen.getByText('こんにちは')).toBeTruthy();
    await fireEvent.press(rows[1]);
    expect(show).toHaveBeenCalledWith({ url: `${CHAT}/room/3`, tab: 't2' });
  });

  it('a site whose leave was taken back opens nothing from it (audit L24)', async () => {
    const now = Date.now();
    allowSite(CHAT, now);
    logSiteNotice({ origin: CHAT, url: `${CHAT}/room/3`, tab: 't2', title: 'さくら', body: '' }, now - 1000);
    await act(async () => forbidSite(CHAT));
    const show = jest.fn();
    setSiteOpener('root', { busy: () => false, show });
    await render(<NoticeHistoryScreen />);
    const row = screen.getByLabelText(/^chat\.example から。さくら。/);
    expect(row.props.accessibilityLabel).not.toMatch(/ページを開く/);
    await fireEvent.press(row);
    expect(show).not.toHaveBeenCalled();
  });

  it('「すべて消す」 asks first, and forgets them only on 「消す」', async () => {
    const now = Date.now();
    allowSite(CHAT, now);
    logSiteNotice({ origin: CHAT, url: `${CHAT}/room/3`, tab: 't2', title: 'さくら', body: '' }, now - 1000);
    await render(<NoticeHistoryScreen />);
    await fireEvent.press(screen.getByText('すべて消す'));
    expect(screen.getByText('お知らせの履歴をすべて消しますか？')).toBeTruthy();
    await fireEvent.press(screen.getByText('キャンセル'));
    expect(getNoticeLogStore().get()).toHaveLength(1);
    await fireEvent.press(screen.getByText('すべて消す'));
    await fireEvent.press(screen.getByText('消す'));
    expect(getNoticeLogStore().get()).toEqual([]);
    expect(screen.getByText('お知らせはまだありません')).toBeTruthy();
    expect(screen.getByText('履歴を消しました')).toBeTruthy();
  });

  it('on a phone with no room they stay, and it says why (audit A4-J221)', async () => {
    const now = Date.now();
    allowSite(CHAT, now);
    logSiteNotice({ origin: CHAT, url: `${CHAT}/room/3`, tab: 't2', title: 'さくら', body: '' }, now - 1000);
    await render(<NoticeHistoryScreen />);
    await fireEvent.press(screen.getByText('すべて消す'));
    const full = jest.spyOn(getNoticeLogStore(), 'update').mockImplementation(() => {
      throw new Error('Error code 13: database or disk is full');
    });
    await fireEvent.press(screen.getByText('消す'));
    full.mockRestore();
    expect(screen.getByText('空き容量が足りないため、保存できません。スマホの空きを作ってから、もう一度お試しください。')).toBeTruthy();
    expect(screen.queryByText('履歴を消しました')).toBeNull();
    expect(getNoticeLogStore().get()).toHaveLength(1);
  });
});
