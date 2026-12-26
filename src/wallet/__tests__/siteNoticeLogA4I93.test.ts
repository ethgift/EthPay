/**
 * A4-I93 (docs/security/AUDIT_2026-12-23.md): an iPhone hands the app a page's whole address with what the page sends.
 * A notice from a page with an address of more than 2,048 characters came on the screen and was not kept in the
 * history (お知らせの履歴), where the owner looks back on what a site said. It is kept now, with the site's front page
 * in place of the address.
 */
import { currentSiteNotices, resetSiteNotice } from '../siteNotice';
import { getNoticeLogStore, logSiteNotice, resetNoticeLog } from '../siteNoticeLog';
import { answerSiteNotify, resetSiteNotifyFlow } from '../siteNotifyFlow';
import { allowSite, resetSiteNotifyState } from '../siteNotifyState';

jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  let d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d, __fresh: () => (d = memoryDriver()) };
});
jest.mock('../phoneNotice', () => ({
  phoneCanNotify: () => true,
  allowedByPhone: async () => true,
  scheduleSiteTimer: async () => 'n1',
  cancelSiteTimer: async () => {},
  dismissSiteTimers: async () => {},
  siteTimerTitle: (site: string) => `${site} から`,
}));

const NOW = 1_800_000_000_000;
const CHAT = 'https://chat.example';
const notify = (page: string) =>
  answerSiteNotify({ origin: CHAT, page, tab: 't1', call: 'notice', param: { title: '至急ご確認ください', body: 'ここを押してください' }, inFront: false, appActive: true, now: NOW });

beforeEach(() => {
  jest.useFakeTimers();
  jest.setSystemTime(NOW);
  jest.requireMock('../appDriver').__fresh();
  resetSiteNotice();
  resetSiteNotifyState();
  resetSiteNotifyFlow();
  resetNoticeLog();
  allowSite(CHAT);
});
afterEach(() => {
  jest.useRealTimers();
});

it.each([
  ['after "#"', `${CHAT}/room/3#${'a'.repeat(3000)}`],
  ['after "?"', `${CHAT}/room/3?x=${'a'.repeat(3000)}`],
  ['in its path', `${CHAT}/${'a'.repeat(3000)}`],
])('a notice of a page with a long address (%s) is in the history as it was on the screen', async (_where, page) => {
  expect(await notify(page)).toEqual({ result: { shown: true } });
  expect(currentSiteNotices()).toHaveLength(1);
  expect(getNoticeLogStore().get()).toMatchObject([{ origin: CHAT, url: `${CHAT}/`, title: '至急ご確認ください', body: 'ここを押してください' }]);
  // It is still there after the app was closed.
  resetNoticeLog();
  expect(getNoticeLogStore().get()).toHaveLength(1);
});

it('an address of the usual length is kept as it is', async () => {
  await notify(`${CHAT}/room/3?with=2#last`);
  expect(getNoticeLogStore().get()).toMatchObject([{ url: `${CHAT}/room/3?with=2#last` }]);
});

it('a page of another site is not made this one’s: it is not kept, as before', () => {
  logSiteNotice({ origin: CHAT, url: `https://other.example/#${'a'.repeat(3000)}`, tab: 't1', title: 'こんにちは', body: '' }, NOW);
  expect(getNoticeLogStore().get()).toEqual([]);
});
