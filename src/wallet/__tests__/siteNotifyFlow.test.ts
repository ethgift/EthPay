import { MAX_TIMERS_PER_SITE } from '@/core/provider/siteNotify';

import { currentSiteNotices, resetSiteNotice } from '../siteNotice';
import { answerSiteNotify, resetSiteNotifyFlow, settleNotify, type NotifyQuestion } from '../siteNotifyFlow';
import { allowSite, forbidSite, getSiteTimersStore, pruneSiteTimers, rescheduleSiteTimers, resetSiteNotifyState, siteTimers, TAP_WINDOW } from '../siteNotifyState';

jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  let d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d, __fresh: () => (d = memoryDriver()) };
});

// The phone: what it was asked to show and when, and whether it lets the app notify.
const mockPhone = { can: true, allowed: true, asked: 0, next: 1, set: new Map<string, { at: number; title: string; body: string; site: string }>() };
jest.mock('../phoneNotice', () => ({
  phoneCanNotify: () => mockPhone.can,
  allowedByPhone: async (ask: boolean) => {
    if (ask) mockPhone.asked += 1;
    return mockPhone.allowed;
  },
  scheduleSiteTimer: async (t: { at: number; title: string; body: string; site: string }) => {
    const id = `n${mockPhone.next++}`;
    mockPhone.set.set(id, t);
    return id;
  },
  cancelSiteTimer: async (id: string) => void mockPhone.set.delete(id),
  dismissSiteTimers: async () => {},
  siteTimerTitle: (site: string) => `${site} から`,
}));

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const A = 'https://chat.example';
const q = (call: NotifyQuestion['call'], param?: unknown, over: Partial<NotifyQuestion> = {}): NotifyQuestion => ({
  origin: A,
  page: `${A}/room/3`,
  tab: 't1',
  call,
  param,
  inFront: true,
  appActive: true,
  now: NOW,
  ...over,
});
/** What COINU would send when a time to come back is set: 30 and 10 minutes before, and at the time. */
const back = (at: number) => ({
  tag: 'return',
  timers: [
    { at: at - 30 * MIN, title: '30分後に復帰の予定です' },
    { at: at - 10 * MIN, title: '10分後に復帰の予定です' },
    { at, title: '復帰の時刻です', body: 'ルーム 3' },
  ],
});

describe('siteNotifyFlow', () => {
  beforeEach(() => {
    jest.requireMock('../appDriver').__fresh();
    resetSiteNotifyState();
    resetSiteNotifyFlow();
    resetSiteNotice();
    Object.assign(mockPhone, { can: true, allowed: true, asked: 0, next: 1 });
    mockPhone.set.clear();
  });

  it('says a site is not allowed until the owner says yes', async () => {
    expect(await answerSiteNotify(q('state'))).toEqual({ result: { allowed: false, phone: false } });
    expect(await answerSiteNotify(q('get-timers'))).toEqual({ result: [] });
    expect(await answerSiteNotify(q('notice', { title: 'hi' }, { inFront: false }))).toMatchObject({ error: { code: 4100 } });
    allowSite(A, NOW);
    expect(await answerSiteNotify(q('state'))).toEqual({ result: { allowed: true, phone: true } });
    expect(mockPhone.asked).toBe(0);
  });

  it('has the owner asked by the page in front only, and brings the timers along', async () => {
    const a = await answerSiteNotify(q('set-timers', back(NOW + 60 * MIN)));
    expect(a).toMatchObject({ ask: { tag: 'return', items: [{ title: '30分後に復帰の予定です' }, {}, {}] } });
    expect(mockPhone.set.size).toBe(0);
    expect(await answerSiteNotify(q('ask'))).toEqual({ ask: null });
    expect(await answerSiteNotify(q('ask', undefined, { inFront: false }))).toMatchObject({ error: { code: 4001 } });
    expect(await answerSiteNotify(q('set-timers', back(NOW + 60 * MIN), { inFront: false }))).toMatchObject({ error: { code: 4001 } });
    // Nothing to set is nothing to ask for.
    expect(await answerSiteNotify(q('set-timers', { tag: 'return', timers: [] }))).toEqual({ result: { set: 0 } });
    expect(await answerSiteNotify(q('set-timers', { timers: 'x' }))).toMatchObject({ error: { code: -32602 } });
  });

  it('after the yes: asks the phone, sets the timers with the site\'s name on them (no address: a tap is known by id)', async () => {
    const a = await answerSiteNotify(q('set-timers', back(NOW + 60 * MIN)));
    allowSite(A, NOW);
    expect(await settleNotify(A, `${A}/room/3`, 'ask' in a ? a.ask : null, NOW)).toEqual({ result: { set: 3 } });
    expect(mockPhone.asked).toBe(1);
    expect([...mockPhone.set.values()]).toEqual([
      { at: NOW + 30 * MIN, title: '30分後に復帰の予定です', body: '', site: 'chat.example' },
      { at: NOW + 50 * MIN, title: '10分後に復帰の予定です', body: '', site: 'chat.example' },
      { at: NOW + 60 * MIN, title: '復帰の時刻です', body: 'ルーム 3', site: 'chat.example' },
    ]);
    expect(await answerSiteNotify(q('get-timers'))).toEqual({
      result: [
        { tag: 'return', at: NOW + 30 * MIN, title: '30分後に復帰の予定です', body: '' },
        { tag: 'return', at: NOW + 50 * MIN, title: '10分後に復帰の予定です', body: '' },
        { tag: 'return', at: NOW + 60 * MIN, title: '復帰の時刻です', body: 'ルーム 3' },
      ],
    });
    expect(await settleNotify(A, `${A}/`, null, NOW)).toEqual({ result: { allowed: true, phone: true } });
  });

  it('replaces a tag\'s timers when the time is changed, leaves another tag\'s, and clears', async () => {
    allowSite(A, NOW);
    await answerSiteNotify(q('set-timers', back(NOW + 60 * MIN)));
    await answerSiteNotify(q('set-timers', { tag: 'join', timers: [{ at: NOW + 5 * MIN, title: '参加の時刻です' }] }));
    // A new time, 20 minutes away: "30 minutes before" is already past and is left out.
    expect(await answerSiteNotify(q('set-timers', back(NOW + 20 * MIN)))).toEqual({ result: { set: 2 } });
    expect([...mockPhone.set.values()].map((t) => `${(t.at - NOW) / MIN}:${t.title}`).sort()).toEqual(['10:10分後に復帰の予定です', '20:復帰の時刻です', '5:参加の時刻です']);
    expect(siteTimers(A, NOW).map((t) => t.tag)).toEqual(['join', 'return', 'return']);
    // The time is taken away: an empty list, or ethpay_clearTimers.
    expect(await answerSiteNotify(q('set-timers', { tag: 'return', timers: [] }))).toEqual({ result: { set: 0 } });
    expect([...mockPhone.set.values()].map((t) => t.title)).toEqual(['参加の時刻です']);
    expect(await answerSiteNotify(q('clear-timers', { tag: 'nope!' }))).toMatchObject({ error: { code: -32602 } });
    expect(await answerSiteNotify(q('clear-timers'))).toEqual({ result: null });
    expect(mockPhone.set.size).toBe(0);
    expect(getSiteTimersStore().get()).toEqual([]);
  });

  it('refuses more than a site may keep, and changes nothing then', async () => {
    allowSite(A, NOW);
    const many = (tag: string, n: number) => ({ tag, timers: Array.from({ length: n }, (_, i) => ({ at: NOW + (i + 1) * MIN, title: `t${i}` })) });
    expect(await answerSiteNotify(q('set-timers', many('a', MAX_TIMERS_PER_SITE - 1)))).toEqual({ result: { set: MAX_TIMERS_PER_SITE - 1 } });
    expect(await answerSiteNotify(q('set-timers', many('b', 2)))).toMatchObject({ error: { code: -32005 } });
    expect(mockPhone.set.size).toBe(MAX_TIMERS_PER_SITE - 1);
  });

  it('says so when the phone will not notify', async () => {
    allowSite(A, NOW);
    mockPhone.allowed = false;
    expect(await answerSiteNotify(q('set-timers', back(NOW + 60 * MIN)))).toMatchObject({ error: { code: 4100, message: expect.stringContaining('phone') } });
    expect(await answerSiteNotify(q('state'))).toEqual({ result: { allowed: true, phone: false } });
    mockPhone.can = false;
    expect(await answerSiteNotify(q('set-timers', back(NOW + 60 * MIN)))).toMatchObject({ error: { code: 4200 } });
  });

  it('shows a notice only while the page is not the one in front, and somebody is looking', async () => {
    allowSite(A, NOW);
    expect(await answerSiteNotify(q('notice', { title: 'さくら', body: 'こんにちは' }))).toEqual({ result: { shown: false } });
    expect(await answerSiteNotify(q('notice', { title: 'さくら' }, { inFront: false, appActive: false }))).toEqual({ result: { shown: false } });
    expect(currentSiteNotices()).toEqual([]);
    expect(await answerSiteNotify(q('notice', { title: 'さくら', body: 'こんにちは' }, { inFront: false }))).toEqual({ result: { shown: true } });
    expect(currentSiteNotices()).toMatchObject([{ origin: A, url: `${A}/room/3`, tab: 't1', title: 'さくら', body: 'こんにちは' }]);
    // The fourth in a minute is refused (audit M14 / L26).
    expect(await answerSiteNotify(q('notice', { title: 'もも' }, { inFront: false, now: NOW + 10 }))).toMatchObject({ error: { code: -32005 } });
    expect(await answerSiteNotify(q('notice', {}, { inFront: false }))).toMatchObject({ error: { code: -32602 } });
    resetSiteNotice();
  });

  it('takes the timers away with the leave, and forgets the shown ones after a while (kept to know a tap on them)', async () => {
    allowSite(A, NOW);
    await answerSiteNotify(q('set-timers', back(NOW + 60 * MIN)));
    pruneSiteTimers(NOW + 31 * MIN);
    expect(getSiteTimersStore().get()).toHaveLength(3);
    pruneSiteTimers(NOW + 31 * MIN + TAP_WINDOW);
    expect(getSiteTimersStore().get().map((t) => t.title).sort()).toEqual(['10分後に復帰の予定です', '復帰の時刻です'].sort());
    await forbidSite(A);
    expect(mockPhone.set.size).toBe(1); // the one shown and forgotten is the phone's to forget
    expect(getSiteTimersStore().get()).toEqual([]);
    expect(await answerSiteNotify(q('state'))).toEqual({ result: { allowed: false, phone: false } });
  });

  it('hands the waiting timers to the phone again (after it was allowed to be exact)', async () => {
    allowSite(A, NOW);
    await answerSiteNotify(q('set-timers', back(NOW + 60 * MIN)));
    const before = [...mockPhone.set.keys()];
    await rescheduleSiteTimers(NOW + 31 * MIN);
    // The one whose time has passed is not set again (it is kept, to know a tap on it); the other two are, under new names.
    expect([...mockPhone.set.keys()].filter((id) => !before.includes(id))).toHaveLength(2);
    expect(getSiteTimersStore().get().map((t) => t.title)).toEqual(['30分後に復帰の予定です', '10分後に復帰の予定です', '復帰の時刻です']);
    expect(getSiteTimersStore().get().every((t) => mockPhone.set.has(t.id))).toBe(true);
  });

  it('on a phone with no room for the record, the timers set before still come, and no others (audit A4-J221)', async () => {
    allowSite(A, NOW);
    await answerSiteNotify(q('set-timers', back(NOW + 60 * MIN)));
    const before = [...mockPhone.set.keys()].sort();
    const full = jest.spyOn(getSiteTimersStore(), 'update').mockImplementation(() => {
      throw new Error('Error code 13: database or disk is full');
    });
    await expect(rescheduleSiteTimers(NOW)).rejects.toThrow('full');
    full.mockRestore();
    expect([...mockPhone.set.keys()].sort()).toEqual(before);
    expect(getSiteTimersStore().get().map((t) => t.id).sort()).toEqual(before);
  });
});
