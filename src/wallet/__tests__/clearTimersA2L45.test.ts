/**
 * A2-L45 (docs/security/AUDIT_2026-12-11.md): ethpay_clearTimers was answered for any https page, allowed to notify
 * or not, with no limit, and every call wrote the whole list of timers (every site's, up to about 105 KiB) to the
 * settings table on the JS thread and woke the browser screen to draw again; an allowed site's empty ethpay_setTimers
 * did the same. From the PoC (docs/security/poc/2026-12-11/tests/F12-05-code/clearTimersCost.test.tsx), the
 * expectations turned: a call that takes nothing away writes nothing and wakes nothing, and the page gets the same
 * answers as before.
 */
import { act, renderHook } from '@testing-library/react-native';

import { ERR, route } from '@/core/provider/router';
import { MAX_TIMERS } from '@/core/provider/siteNotify';
import { useJsonStore } from '@/store/jsonStore';

import { answerSiteNotify, resetSiteNotifyFlow, type NotifyQuestion } from '../siteNotifyFlow';
import { allowSite, forbidAllSites, forbidSite, getNotifySitesStore, getSiteTimersStore, resetSiteNotifyState, TAP_WINDOW } from '../siteNotifyState';

// The settings table, with the writes of the timer list counted (on the phone each is a db.runSync on the JS thread).
const mockWrites = { timers: 0 };
jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  let d = memoryDriver();
  return {
    driverPersists: () => false,
    appDriver: () => ({
      get: (k: string) => d.get(k),
      set: (k: string, v: string) => {
        if (k === 'siteTimers.v1') mockWrites.timers += 1;
        d.set(k, v);
      },
      delete: (k: string) => d.delete(k),
    }),
    // An install already given its default sites (bitcoinu.org, notifyDefaultCoinu.test.ts): the list starts empty.
    __fresh: (initial?: Record<string, string>) => (d = memoryDriver({ 'notifySites.defaults': '1', ...initial })),
  };
});
// The phone lets the app notify, and keeps what it was handed: each only once `asked` or `taking` is over, when set.
const mockPhone = { next: 1, set: new Set<string>(), asked: null as Promise<void> | null, taking: null as Promise<void> | null };
jest.mock('../phoneNotice', () => ({
  ...jest.requireActual('../phoneNotice'),
  phoneCanNotify: () => true,
  allowedByPhone: async () => {
    await mockPhone.asked;
    return true;
  },
  scheduleSiteTimer: async () => {
    await mockPhone.taking;
    const id = `n${mockPhone.next++}`;
    mockPhone.set.add(id);
    return id;
  },
  cancelSiteTimer: async (id: string) => void mockPhone.set.delete(id),
  dismissSiteTimers: async () => {},
}));

const NOW = Date.now();
const MIN = 60_000;
const CHAT = 'https://chat.example';
const SHOP = 'https://shop.example';
const EVIL = 'https://evil.example';
/** A page of the site in a tab at the back, with nobody looking at the app (the PoC's case). */
const q = (origin: string, call: NotifyQuestion['call'], param?: unknown): NotifyQuestion => ({
  origin,
  page: `${origin}/`,
  tab: 'back-tab',
  call,
  param,
  inFront: false,
  appActive: false,
  now: NOW,
});
const one = (tag: string, title: string, at = NOW + 60 * MIN) => ({ tag, timers: [{ at, title }] });
/** A timer of CHAT as the list keeps it. */
const timer = (id: string, at: number) => ({ id, origin: CHAT, tag: 'default', at, title: 'もどる', body: '', url: `${CHAT}/room`, v: 2 as const });

/**
 * The phone waits: to answer, as when its own question is on the screen (`asked`, phoneNotice.allowedByPhone), or
 * to take a timer (`taking`). The function returned ends the wait.
 */
function slowPhone(step: 'asked' | 'taking'): () => void {
  let end = () => {};
  mockPhone[step] = new Promise<void>((r) => {
    end = () => r();
  });
  return () => end();
}

/** How often the timer list has woken those who listen to it (the browser screen, web.tsx), from now on. */
function wakes(): () => number {
  let n = 0;
  getSiteTimersStore().subscribe(() => void (n += 1));
  return () => n;
}

/** Every place taken, as in the PoC: 48 timers waiting (12 for each of 4 allowed sites), and 96 shown within TAP_WINDOW. */
function full(): string {
  const title = 'あ'.repeat(59) + '…';
  const body = 'い'.repeat(139) + '…';
  const list = [];
  for (let i = 0; i < MAX_TIMERS; i++) {
    const origin = `https://site${i % 4}.example`;
    list.push({ id: `p${i}`, origin, tag: 'default', at: NOW + 60 * MIN + i * MIN, title, body, url: `${origin}/room/${i}`, v: 2 });
  }
  for (let i = 0; i < 96; i++) {
    const origin = `https://site${i % 4}.example`;
    list.push({ id: `s${i}`, origin, tag: 'default', at: NOW - MIN - i * MIN, title, body, url: `${origin}/room/${i}`, v: 2 });
  }
  return JSON.stringify(list);
}

beforeEach(() => {
  jest.requireMock('../appDriver').__fresh();
  resetSiteNotifyState();
  resetSiteNotifyFlow();
  mockWrites.timers = 0;
  mockPhone.set.clear();
  mockPhone.asked = null;
  mockPhone.taking = null;
});

describe('A2-L45: a site never allowed to notify', () => {
  it('ethpay_clearTimers still reaches the wallet without a connection and is answered null, but writes and wakes nothing', async () => {
    // Any page reaches it, connected or not (unchanged).
    expect(route('ethpay_clearTimers', [], { chainId: 1, connected: null })).toEqual({ type: 'site-notify', call: 'clear-timers', param: undefined });
    allowSite(CHAT, NOW);
    expect(await answerSiteNotify(q(CHAT, 'set-timers', one('return', '復帰の時刻です')))).toEqual({ result: { set: 1 } });
    const before = getSiteTimersStore().get();
    mockWrites.timers = 0;
    const woke = wakes();
    for (let i = 0; i < 50; i++) expect(await answerSiteNotify(q(EVIL, 'clear-timers', i % 2 ? { tag: 'return' } : undefined))).toEqual({ result: null });
    expect(mockWrites.timers).toBe(0);
    expect(woke()).toBe(0);
    // The same list, not a copy: those who draw it have nothing new to draw. The other site's timer stays, in the phone too.
    expect(getSiteTimersStore().get()).toBe(before);
    expect(before).toEqual([expect.objectContaining({ origin: CHAT, tag: 'return' })]);
    expect(mockPhone.set.size).toBe(1);
  });

  it('with every place taken (48 waiting, 96 shown), 500 calls from a tab at the back write none of it', async () => {
    jest.requireMock('../appDriver').__fresh({ 'siteTimers.v1': full() });
    resetSiteNotifyState();
    for (let i = 0; i < 4; i++) allowSite(`https://site${i}.example`, NOW);
    const before = getSiteTimersStore().get();
    expect(before).toHaveLength(MAX_TIMERS + 96);
    const woke = wakes();
    for (let i = 0; i < 500; i++) expect(await answerSiteNotify(q(EVIL, 'clear-timers', undefined))).toEqual({ result: null });
    expect(mockWrites.timers).toBe(0);
    expect(woke()).toBe(0);
    expect(getSiteTimersStore().get()).toBe(before);
  });

  it('is not even run: what another site was shown longer ago than TAP_WINDOW is not forgotten by it (the guard alone)', async () => {
    // A clear that is run forgets those old timers of any site, and writes the list for it; so here the `if (allowed)`
    // of siteNotifyFlow is what writes nothing, not clearSiteTimers' rule of no write for no change (A2-L45 review).
    allowSite(CHAT, NOW);
    getSiteTimersStore().update(() => [timer('old', Date.now() - TAP_WINDOW - MIN), timer('soon', NOW + 60 * MIN)]);
    const before = getSiteTimersStore().get();
    mockWrites.timers = 0;
    const woke = wakes();
    for (const p of [undefined, { tag: 'default' }]) expect(await answerSiteNotify(q(EVIL, 'clear-timers', p))).toEqual({ result: null });
    expect(mockWrites.timers).toBe(0);
    expect(woke()).toBe(0);
    expect(getSiteTimersStore().get()).toBe(before);
  });

  it('a malformed call is refused as before (-32602), and writes nothing', async () => {
    for (const p of [{ tag: 'nope!' }, { tag: 'a'.repeat(41) }, 'return', 7]) {
      expect(await answerSiteNotify(q(EVIL, 'clear-timers', p))).toMatchObject({ error: { code: -32602 } });
    }
    expect(mockWrites.timers).toBe(0);
  });
});

describe('A2-L45: a call that takes nothing away', () => {
  it('the browser screen, which listens to the timer list (web.tsx), is not drawn again', async () => {
    allowSite(CHAT, NOW);
    let renders = 0;
    await renderHook(() => {
      renders += 1;
      return useJsonStore(getSiteTimersStore());
    });
    const start = renders;
    for (let i = 0; i < 50; i++) {
      await act(async () => {
        await answerSiteNotify(q(EVIL, 'clear-timers', { tag: 'x' }));
        await answerSiteNotify(q(CHAT, 'clear-timers', { tag: 'x' }));
      });
    }
    expect(renders - start).toBe(0);
  });

  it('an allowed site: clears and empty sets with nothing set write nothing; a clear that takes a timer away writes once', async () => {
    allowSite(CHAT, NOW);
    for (let i = 0; i < 20; i++) {
      expect(await answerSiteNotify(q(CHAT, 'clear-timers', i % 2 ? { tag: 'return' } : undefined))).toEqual({ result: null });
      expect(await answerSiteNotify(q(CHAT, 'set-timers', { tag: 'return', timers: [] }))).toEqual({ result: { set: 0 } });
    }
    expect(mockWrites.timers).toBe(0);
    // A time is set and taken back: the list is written once for each.
    expect(await answerSiteNotify(q(CHAT, 'set-timers', one('return', '復帰の時刻です')))).toEqual({ result: { set: 1 } });
    expect(mockWrites.timers).toBe(1);
    expect(await answerSiteNotify(q(CHAT, 'clear-timers', { tag: 'return' }))).toEqual({ result: null });
    expect(mockWrites.timers).toBe(2);
    expect(getSiteTimersStore().get()).toEqual([]);
    expect(mockPhone.set.size).toBe(0);
    for (let i = 0; i < 20; i++) expect(await answerSiteNotify(q(CHAT, 'clear-timers', undefined))).toEqual({ result: null });
    expect(mockWrites.timers).toBe(2);
    // An empty list still takes a tag's set time back (docs/SITE_NOTIFY.md: `timers: []`).
    expect(await answerSiteNotify(q(CHAT, 'set-timers', one('join', '参加の時刻です', NOW + 30 * MIN)))).toEqual({ result: { set: 1 } });
    expect(await answerSiteNotify(q(CHAT, 'set-timers', { tag: 'join', timers: [] }))).toEqual({ result: { set: 0 } });
    expect(mockWrites.timers).toBe(4);
    expect(getSiteTimersStore().get()).toEqual([]);
    expect(mockPhone.set.size).toBe(0);
  });

  it('a clear still forgets the timers shown longer ago than TAP_WINDOW, written once', async () => {
    allowSite(CHAT, NOW);
    getSiteTimersStore().update(() => [timer('old', Date.now() - TAP_WINDOW - MIN), timer('soon', NOW + 60 * MIN)]);
    mockWrites.timers = 0;
    expect(await answerSiteNotify(q(CHAT, 'clear-timers', { tag: 'other' }))).toEqual({ result: null });
    expect(mockWrites.timers).toBe(1);
    expect(getSiteTimersStore().get().map((t) => t.id)).toEqual(['soon']);
    expect(await answerSiteNotify(q(CHAT, 'clear-timers', { tag: 'other' }))).toEqual({ result: null });
    expect(mockWrites.timers).toBe(1);
  });

  it('taking back the leave of a site with nothing waiting writes nothing to the timer list; of a site with timers, takes them as before', async () => {
    allowSite(CHAT, NOW);
    allowSite(SHOP, NOW);
    expect(await answerSiteNotify(q(SHOP, 'set-timers', one('default', 'セール', NOW + 40 * MIN)))).toEqual({ result: { set: 1 } });
    mockWrites.timers = 0;
    await forbidSite(CHAT);
    expect(getNotifySitesStore().get().map((s) => s.origin)).toEqual([SHOP]);
    expect(mockWrites.timers).toBe(0);
    expect(mockPhone.set.size).toBe(1);
    await forbidSite(SHOP);
    expect(getNotifySitesStore().get()).toEqual([]);
    expect(mockWrites.timers).toBe(1);
    expect(getSiteTimersStore().get()).toEqual([]);
    expect(mockPhone.set.size).toBe(0);
  });
});

describe('A2-L45 review: a leave taken back while timers are being set', () => {
  it('before the phone answers: nothing is set, and the site is told it is not allowed; with the leave kept, a late answer sets as before', async () => {
    allowSite(CHAT, NOW);
    let phoneAnswers = slowPhone('asked');
    const kept = answerSiteNotify(q(CHAT, 'set-timers', one('return', '復帰の時刻です')));
    phoneAnswers();
    expect(await kept).toEqual({ result: { set: 1 } });
    // The owner takes the leave back (止める) before the phone answers: before, the timer was set all the same, and
    // stayed until the next start (upgradeSiteTimers), as the page's own clear no longer takes it.
    phoneAnswers = slowPhone('asked');
    const asking = answerSiteNotify(q(CHAT, 'set-timers', one('join', '参加の時刻です', NOW + 30 * MIN)));
    await forbidSite(CHAT);
    phoneAnswers();
    expect(await asking).toEqual({ error: ERR.notAllowed });
    expect(getSiteTimersStore().get()).toEqual([]);
    expect(mockPhone.set.size).toBe(0);
  });

  it.each([
    ['the site alone (止める)', () => forbidSite(CHAT)],
    ['every site (すべて止める)', () => forbidAllSites()],
  ])('after that check, while the phone takes them, the leave of %s taken back: they are set, and taken back right after them in line', async (_, takeBack) => {
    allowSite(CHAT, NOW);
    const phoneTakes = slowPhone('taking');
    const asking = answerSiteNotify(q(CHAT, 'set-timers', one('join', '参加の時刻です', NOW + 30 * MIN)));
    // Past the check (the answer below says so): the timer is being handed to the phone.
    await new Promise((r) => setTimeout(r, 0));
    const forbidding = takeBack();
    phoneTakes();
    expect(await asking).toEqual({ result: { set: 1 } });
    await forbidding;
    expect(getSiteTimersStore().get()).toEqual([]);
    expect(mockPhone.set.size).toBe(0);
  });
});
