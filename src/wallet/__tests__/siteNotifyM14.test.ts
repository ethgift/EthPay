/**
 * M14 (docs/security/AUDIT_2026-12-09.md): a site's timer was shown with the site's own title under EthPay's
 * name, up to a year ahead, on the loudest channel; and a tap opened whatever address the notification carried
 * (I2). From the PoC, with the expectations turned.
 */
import { MAX_AHEAD, MIN_GAP, MIN_LEAD, mayNotifyOrigin, parseNoticeRequest, parseTimerRequest, speaksAsWallet } from '@/core/provider/siteNotify';

import { siteTimerBody, siteTimerTitle } from '../phoneNotice';
import { answerSiteNotify, resetSiteNotifyFlow, type NotifyQuestion } from '../siteNotifyFlow';
import { allowSite, forbidSite, getSiteTimersStore, notifyName, resetSiteNotifyState, TAP_WINDOW, timerTapUrl, upgradeSiteTimers } from '../siteNotifyState';

jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  let d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d, __fresh: () => (d = memoryDriver()) };
});
const mockPhone = { next: 1, set: new Map<string, { at: number; title: string; body: string; site: string }>() };
jest.mock('../phoneNotice', () => ({
  ...jest.requireActual('../phoneNotice'),
  phoneCanNotify: () => true,
  allowedByPhone: async () => true,
  scheduleSiteTimer: async (t: { at: number; title: string; body: string; site: string }) => {
    const id = `n${mockPhone.next++}`;
    mockPhone.set.set(id, t);
    return id;
  },
  cancelSiteTimer: async (id: string) => void mockPhone.set.delete(id),
}));

const NOW = 1_800_000_000_000;
const MIN = 60_000;
const DAY = 24 * 60 * MIN;
// The browser warns of this one (another site's whole name inside it): since D122 it may not notify at all. Its title,
// had it been allowed, is still its real domain (D63).
const TRICK = 'https://ethpay.dev.account-check.xyz';
// A site the browser does not warn of, titled by the same domain: the one the flows below are tried with.
const EVIL = 'https://app.account-check.xyz';
const one = (title: string, body = '', at = NOW + 10 * MIN) => parseTimerRequest({ timers: [{ at, title, body }] }, NOW);
const q = (call: NotifyQuestion['call'], param: unknown, over: Partial<NotifyQuestion> = {}): NotifyQuestion => ({
  origin: EVIL,
  page: `${EVIL}/x`,
  tab: 't1',
  call,
  param,
  inFront: true,
  appActive: true,
  now: NOW,
  ...over,
});

beforeEach(() => {
  jest.requireMock('../appDriver').__fresh();
  resetSiteNotifyState();
  resetSiteNotifyFlow();
  mockPhone.set.clear();
});

describe('M14: what a site may write', () => {
  it('EthPay writes the title: which site; the site\'s words are quoted in the body (D63)', () => {
    expect(notifyName(TRICK)).toBe('account-check.xyz');
    expect(siteTimerTitle(notifyName(TRICK))).toBe('account-check.xyz から');
    expect(mayNotifyOrigin(TRICK)).toBe(false);
    expect(notifyName(EVIL)).toBe('account-check.xyz');
    expect(siteTimerBody('approve 失敗', 'Ethereum')).toBe('「approve 失敗」 Ethereum');
    // A real transaction's notification has title "approve 失敗" and body "<host>・Ethereum": never the same.
    expect(siteTimerTitle(notifyName(EVIL))).not.toBe('approve 失敗');
  });

  it('refuses words that speak as the wallet, however they are written (D64)', () => {
    for (const w of ['EthPay：ひみつの言葉の確認が必要です', 'ＥｔｈＰａｙ', 'E t h P a y', 'Eth-Pay', 'Eth​Pay', 'EthРay', '秘密鍵を入力', 'EthPay-update.apk', 'EthP' + String.fromCharCode(0xe1) + 'y', 'EthPa' + String.fromCharCode(0x301) + 'y','ｲｰｻﾍﾟｲ', 'シード フレーズ', 'リカバリーの手続き', '12 語を入れてください', 'アップデートが必要です', 'インストールしてください']) {
      expect(speaksAsWallet(w)).toBe(true);
      expect(one(w)).toBeNull();
      expect(one('お知らせ', w)).toBeNull();
      expect(parseNoticeRequest({ title: w })).toBeNull();
    }
    // What COINU and an ordinary chat say passes.
    for (const w of ['30分後に復帰の予定です', '復帰の時刻です', 'ルーム 3', 'ウォレットをつないでください', '財布']) expect(speaksAsWallet(w)).toBe(false);
  });

  it('a month ahead at most (D65); less than a minute ahead, or a minute after the one before, is left out', () => {
    expect(MAX_AHEAD).toBe(30 * DAY);
    expect(one('x', '', NOW + 31 * DAY)).toBeNull();
    expect(one('x', '', NOW + 30 * DAY)?.items).toHaveLength(1);
    expect(one('x', '', NOW + MIN_LEAD - 1000)?.items).toEqual([]);
    const r = parseTimerRequest({ timers: [NOW + 5 * MIN, NOW + 5 * MIN + 30_000, NOW + 5 * MIN + MIN_GAP, NOW + 7 * MIN].map((at) => ({ at, title: 't' })) }, NOW);
    expect(r?.items.map((x) => x.at)).toEqual([NOW + 5 * MIN, NOW + 5 * MIN + MIN_GAP, NOW + 7 * MIN]);
  });
});

describe('M14: how, and how often', () => {
  // One tag: each set replaces the last, so the site's own limit on waiting timers is not what stops it.
  const set = (k: number, now = NOW) => answerSiteNotify(q('set-timers', { tag: 'return', timers: [{ at: now + 10 * MIN, title: `t${k}` }] }, { now }));

  it('three sets a minute and twenty a day; clearing is free (L26)', async () => {
    allowSite(EVIL, NOW);
    for (let k = 0; k < 3; k++) expect(await set(k)).toEqual({ result: { set: 1 } });
    expect(await set(3)).toMatchObject({ error: { code: -32005 } });
    expect(await answerSiteNotify(q('set-timers', { tag: 'return', timers: [] }))).toEqual({ result: { set: 0 } });
    let ok = 3;
    for (let m = 1; m <= 10; m++) for (let k = 0; k < 3; k++) if ('result' in (await set(100 + m * 3 + k, NOW + m * MIN + k))) ok += 1;
    expect(ok).toBe(20);
    expect(await set(999, NOW + DAY + 1)).toEqual({ result: { set: 1 } });
  });

  it('only sites on https (a dev build: this machine too)', async () => {
    expect(await answerSiteNotify(q('state', undefined, { origin: 'http://chat.example' }))).toMatchObject({ error: { code: 4200 } });
    expect(await answerSiteNotify(q('state', undefined, { origin: 'http://localhost:8090' }))).toEqual({ result: { allowed: false, phone: false } });
  });
});

describe('M14 / I2: a tap opens only a timer this app set, of a site still allowed', () => {
  it('known by the phone\'s id, never by an address in the notification', async () => {
    allowSite(EVIL, NOW);
    await answerSiteNotify(q('set-timers', { timers: [{ at: NOW + 10 * MIN, title: 'もどる' }] }));
    const [t] = getSiteTimersStore().get();
    expect(t.v).toBe(2);
    expect(timerTapUrl('someone-else', NOW + 11 * MIN)).toBeNull();
    expect(timerTapUrl(t.id, NOW + 11 * MIN)).toBe(`${EVIL}/x`);
    expect(timerTapUrl(t.id, NOW + 10 * MIN + TAP_WINDOW)).toBeNull();
    await forbidSite(EVIL);
    expect(timerTapUrl(t.id, NOW + 11 * MIN)).toBeNull();
  });

  it('timers set before are set again in the new form; those more than a month ahead are taken back (D65)', async () => {
    const old = (id: string, at: number) => ({ id, origin: EVIL, tag: 'r', at, title: 'もどる', body: '', url: `${EVIL}/x` });
    allowSite(EVIL, NOW);
    getSiteTimersStore().update(() => [old('o1', NOW + 10 * MIN), old('o2', NOW + 200 * DAY)]);
    mockPhone.set.set('o1', { at: NOW + 10 * MIN, title: 'もどる', body: '', site: 'x' });
    mockPhone.set.set('o2', { at: NOW + 200 * DAY, title: 'もどる', body: '', site: 'x' });
    await upgradeSiteTimers(NOW);
    expect(getSiteTimersStore().get()).toEqual([expect.objectContaining({ at: NOW + 10 * MIN, v: 2 })]);
    expect([...mockPhone.set.values()]).toEqual([{ at: NOW + 10 * MIN, title: 'もどる', body: '', site: 'account-check.xyz' }]);
    const before = [...mockPhone.set.keys()];
    await upgradeSiteTimers(NOW);
    expect([...mockPhone.set.keys()]).toEqual(before); // once only
  });
});
