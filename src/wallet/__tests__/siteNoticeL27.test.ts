/**
 * Audit L27: a site's notice could be drawn over the wallet's own sheets (a request, the PIN), dressed as part of
 * them, and once gone it could not be looked back on. Now nothing of a site is shown while such a sheet is up (each
 * site's newest waits for it to close), and the notices shown are kept on this phone, checked again when read.
 */
import { act } from '@testing-library/react-native';

import { currentSiteNotices, dropSiteNoticesOf, holdSiteNotices, pushSiteNotice, releaseSiteNotices, resetSiteNotice, SITE_NOTICE_EVERY, SITE_NOTICE_STAYS } from '../siteNotice';
import { LOG_DAYS, LOG_MAX, clearNoticeLog, getNoticeLogStore, logSiteNotice, parseNoticeLog, resetNoticeLog, withNotice, type LoggedNotice } from '../siteNoticeLog';
import { answerSiteNotify, resetSiteNotifyFlow, type NotifyQuestion } from '../siteNotifyFlow';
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
const DAY = 86_400_000;
const CHAT = 'https://chat.example';
const SHOP = 'https://shop.example';
const GAME = 'https://game.example';
const notice = (origin: string, title: string) => ({ origin, url: `${origin}/room`, tab: 't1', title, body: '' });
const titles = () => currentSiteNotices().map((n) => n.title);

beforeEach(() => {
  jest.useFakeTimers();
  jest.requireMock('../appDriver').__fresh();
  resetSiteNotice();
  resetSiteNotifyState();
  resetSiteNotifyFlow();
  resetNoticeLog();
});
afterEach(() => {
  jest.useRealTimers();
});

describe('L27: no site notice over a request or the PIN sheet', () => {
  it('holds what comes while a sheet is up, and shows each site’s newest once it has gone', () => {
    holdSiteNotices('pin');
    expect(pushSiteNotice(notice(CHAT, '1通目'), NOW)).toBe(true);
    expect(pushSiteNotice(notice(CHAT, '2通目'), NOW + SITE_NOTICE_EVERY)).toBe(true);
    expect(pushSiteNotice(notice(SHOP, '入荷'), NOW + SITE_NOTICE_EVERY)).toBe(true);
    expect(currentSiteNotices()).toEqual([]);
    releaseSiteNotices('pin');
    expect(titles()).toEqual(['2通目', '入荷']);
    // Shown for the usual time from now, not from when they came.
    jest.advanceTimersByTime(SITE_NOTICE_STAYS - 1);
    expect(titles()).toHaveLength(2);
    jest.advanceTimersByTime(1);
    expect(currentSiteNotices()).toEqual([]);
  });

  it('puts away a notice already on screen when a sheet opens, and brings it back after', () => {
    pushSiteNotice(notice(CHAT, 'こんにちは'), NOW);
    expect(titles()).toEqual(['こんにちは']);
    holdSiteNotices('request');
    expect(currentSiteNotices()).toEqual([]);
    // Its time does not run out under the sheet.
    jest.advanceTimersByTime(SITE_NOTICE_STAYS * 2);
    releaseSiteNotices('request');
    expect(titles()).toEqual(['こんにちは']);
  });

  it('waits for the last of two sheets, and keeps no more than two sites', () => {
    holdSiteNotices('request');
    holdSiteNotices('pin');
    pushSiteNotice(notice(CHAT, 'a'), NOW);
    pushSiteNotice(notice(SHOP, 'b'), NOW);
    pushSiteNotice(notice(GAME, 'c'), NOW);
    releaseSiteNotices('pin');
    expect(currentSiteNotices()).toEqual([]);
    releaseSiteNotices('request');
    expect(titles()).toEqual(['b', 'c']);
  });

  it('a site whose leave is taken back meanwhile shows nothing later', () => {
    holdSiteNotices('pin');
    pushSiteNotice(notice(CHAT, 'a'), NOW);
    dropSiteNoticesOf(CHAT);
    releaseSiteNotices('pin');
    expect(currentSiteNotices()).toEqual([]);
  });
});

describe('L27: the notices kept to look back on', () => {
  const entry = (over: Partial<LoggedNotice> = {}): LoggedNotice => ({ id: 'x1', origin: CHAT, url: `${CHAT}/room`, tab: 't1', title: 'さくら', body: 'こんにちは', at: NOW, ...over });
  const read = (list: unknown[]) => parseNoticeLog(JSON.stringify(list), NOW);

  it('keeps those shown, newest first, and not those the page showed itself', async () => {
    allowSite(CHAT, NOW);
    const q = (title: string, over: Partial<NotifyQuestion>): NotifyQuestion => ({
      origin: CHAT,
      page: `${CHAT}/room/3`,
      tab: 't2',
      call: 'notice',
      param: { title, body: '本文' },
      inFront: false,
      appActive: true,
      now: NOW,
      ...over,
    });
    await act(async () => void (await answerSiteNotify(q('見えている', { inFront: true }))));
    await act(async () => void (await answerSiteNotify(q('1つ目', {}))));
    await act(async () => void (await answerSiteNotify(q('2つ目', { now: NOW + 2000 }))));
    expect(getNoticeLogStore().get().map((n) => [n.title, n.body, n.url, n.tab])).toEqual([
      ['2つ目', '本文', `${CHAT}/room/3`, 't2'],
      ['1つ目', '本文', `${CHAT}/room/3`, 't2'],
    ]);
    clearNoticeLog();
    expect(getNoticeLogStore().get()).toEqual([]);
  });

  it(`keeps at most ${LOG_MAX}, and none older than ${LOG_DAYS} days`, () => {
    let list: LoggedNotice[] = [];
    for (let i = 0; i < LOG_MAX + 5; i++) list = withNotice(list, entry({ id: `n${i}`, at: NOW + i }), NOW + i);
    expect(list).toHaveLength(LOG_MAX);
    expect(list[0].id).toBe(`n${LOG_MAX + 4}`);
    expect(read([entry({ at: NOW - LOG_DAYS * DAY - 1 }), entry({ id: 'new', at: NOW - DAY })]).map((n) => n.id)).toEqual(['new']);
  });

  it('what is read back is checked again: plain text, cut short, of the site it names, never in the wallet’s voice', () => {
    expect(read([entry({ title: 'a‮b\n'.repeat(30) })])[0].title.length).toBeLessThanOrEqual(40);
    expect(read([entry({ body: 'x'.repeat(500) })])[0].body.length).toBeLessThanOrEqual(80);
    expect(read([entry({ url: 'https://other.example/room' })])).toEqual([]);
    expect(read([entry({ origin: 'http://chat.example', url: 'http://chat.example/room' })])).toEqual([]);
    expect(read([entry({ origin: 'javascript:alert(1)' })])).toEqual([]);
    expect(read([entry({ title: '' })])).toEqual([]);
    expect(read([entry({ title: 'EthPay：送金が完了しました' })])).toEqual([]);
    expect(read([entry({ at: Number.NaN })])).toEqual([]);
    expect(parseNoticeLog('{"not":"a list"}', NOW)).toEqual([]);
    expect(parseNoticeLog('garbage', NOW)).toEqual([]);
  });

  it('logging something malformed keeps nothing and does not throw', () => {
    expect(() => logSiteNotice({ origin: CHAT, url: 'https://evil.example/', tab: '', title: 'x', body: '' }, NOW)).not.toThrow();
    expect(getNoticeLogStore().get()).toEqual([]);
  });
});
