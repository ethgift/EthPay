/**
 * A2-L6 (docs/security/AUDIT_2026-12-11.md): a site whose own domain reads as the wallet's name (eth-pay-official.com,
 * or ethpay.web.app, which the browser itself marks as imitating ethpay.dev) could be allowed to notify, and its
 * notifications were titled "<that domain> から" (D63), as if EthPay wrote them. From the PoC
 * (docs/security/poc/2026-12-11/tests/F12-01-code/notifyDomain.test.ts), the expectations turned: such a site gets
 * 4200, as a plain-http site does; no leave is kept, nothing is handed to the phone, and what it had is taken back.
 */
import { KNOWN_SITES, siteWarnings, WALLET_SITES } from '@/core/provider/phishing';
import { ERR } from '@/core/provider/router';
import { mayNotifyOrigin, parseNotifySites } from '@/core/provider/siteNotify';

import { parseNoticeLog } from '../siteNoticeLog';
import { answerSiteNotify, resetSiteNotifyFlow, settleNotify, type NotifyQuestion } from '../siteNotifyFlow';
import { allowSite, getNotifySitesStore, getSiteTimersStore, resetSiteNotifyState, upgradeSiteTimers } from '../siteNotifyState';

// The browser's check as it is, counted: it is slow next to the rest of mayNotifyOrigin (A2-L6 review).
jest.mock('@/core/provider/phishing', () => {
  const actual = jest.requireActual('@/core/provider/phishing');
  return { ...actual, siteWarnings: jest.fn(actual.siteWarnings) };
});
jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  let d = memoryDriver();
  // An install already given its default sites (bitcoinu.org, notifyDefaultCoinu.test.ts): the list starts empty.
  return { driverPersists: () => false, appDriver: () => d, __fresh: () => (d = memoryDriver({ 'notifySites.defaults': '1' })) };
});
const mockPhone = { asked: 0, set: [] as { site: string }[], cancelled: [] as string[] };
jest.mock('../phoneNotice', () => ({
  ...jest.requireActual('../phoneNotice'),
  phoneCanNotify: () => true,
  allowedByPhone: async (ask: boolean) => {
    if (ask) mockPhone.asked++;
    return true;
  },
  scheduleSiteTimer: async (t: { site: string }) => {
    mockPhone.set.push(t);
    return `n${mockPhone.set.length}`;
  },
  cancelSiteTimer: async (id: string) => void mockPhone.cancelled.push(id),
}));

const NOW = Date.now();
const MIN = 60_000;
const CHAT = 'https://chat.example';
const q = (origin: string, call: NotifyQuestion['call'], param?: unknown): NotifyQuestion => ({ origin, page: `${origin}/notice`, tab: 't1', call, param, inFront: true, appActive: true, now: NOW });

beforeEach(() => {
  jest.requireMock('../appDriver').__fresh();
  resetSiteNotifyState();
  resetSiteNotifyFlow();
  mockPhone.asked = 0;
  mockPhone.set = [];
  mockPhone.cancelled = [];
});

describe('A2-L6: a site whose domain reads as the wallet may not notify', () => {
  it.each([
    // The wallet's name once hyphens and dots are taken out: the browser shows no warning for these.
    'https://eth-pay-official.com',
    'https://eth-pay-wallet.com',
    'https://eth-pay-support.pages.dev',
    'https://app.eth-pay-official.com',
    // Names the browser itself marks as imitating ethpay.dev.
    'https://ethpay.web.app',
    'https://ethpay.pages.dev',
    'https://ethpay.vercel.app',
    'https://ethpay.github.io',
    'https://ethpey.com',
    // The same with a hyphen in it.
    'https://eth-pey.com',
  ])('%s: no sheet, no leave kept, nothing handed to the phone', async (origin) => {
    expect(mayNotifyOrigin(origin)).toBe(false);
    // The site asks: the answer a plain-http site gets, and so no sheet (web.tsx shows one only on { ask }).
    expect(await answerSiteNotify(q(origin, 'ask'))).toEqual({ error: ERR.unsupported });
    expect(await answerSiteNotify(q(origin, 'set-timers', { tag: 'x', timers: [{ at: NOW + 10 * MIN, title: '安全確認', body: '確認をお願いします' }] }))).toEqual({ error: ERR.unsupported });
    // 受け取る (web.tsx approve: allowSite, then settleNotify) keeps nothing, sets nothing, and does not ask the phone.
    allowSite(origin, NOW);
    expect(getNotifySitesStore().get()).toEqual([]);
    expect(await settleNotify(origin, `${origin}/notice`, null, NOW)).toEqual({ error: ERR.unsupported });
    expect(await settleNotify(origin, `${origin}/notice`, { tag: 'x', items: [{ at: NOW + 10 * MIN, title: '安全確認', body: '' }] }, NOW)).toEqual({ error: ERR.unsupported });
    expect(mockPhone.set).toEqual([]);
    expect(mockPhone.asked).toBe(0);
    // A leave given before is not read back.
    expect(parseNotifySites(JSON.stringify([{ origin, at: 1 }]))).toEqual([]);
  });

  it('at start, a leave given to such a site before is dropped and its waiting timers are taken back from the phone', async () => {
    const origin = 'https://eth-pay-official.com';
    const timer = (id: string, o: string) => ({ id, origin: o, tag: 'default', at: NOW + 60 * MIN, title: '復帰の時刻です', body: '', url: `${o}/notice`, v: 2 });
    const driver = jest.requireMock('../appDriver').appDriver();
    driver.set('notifySites.v1', JSON.stringify([{ origin, at: 1 }, { origin: CHAT, at: 2 }]));
    driver.set('siteTimers.v1', JSON.stringify([timer('old1', origin), timer('chat1', CHAT)]));
    resetSiteNotifyState();
    await upgradeSiteTimers(NOW);
    expect(getNotifySitesStore().get()).toEqual([{ origin: CHAT, at: 2 }]);
    expect(mockPhone.cancelled).toEqual(['old1']);
    expect(getSiteTimersStore().get().map((t) => t.id)).toEqual(['chat1']);
  });

  it('a notice such a site put on the screen before is not read back into the history', () => {
    const logged = (id: string, origin: string) => ({ id, origin, url: `${origin}/room`, tab: 't1', title: '新着', body: '', at: NOW - 1000 });
    const raw = JSON.stringify([logged('a', 'https://eth-pay-official.com'), logged('b', CHAT), logged('c', 'https://ethpay.web.app')]);
    expect(parseNoticeLog(raw, NOW).map((n) => n.id)).toEqual(['b']);
  });

  it("the wallet's own site and ordinary sites still may; a subdomain trick the browser warns of may not since D122", async () => {
    for (const o of ['https://ethpay.dev', 'https://app.ethpay.dev', 'https://ethgift.cc', CHAT, 'https://bitcoinu.org', 'https://seed.example']) {
      expect(mayNotifyOrigin(o)).toBe(true);
    }
    expect(mayNotifyOrigin('https://ethpay.dev.account-check.xyz')).toBe(false);
    // This machine's test page, in a dev build.
    for (const o of ['http://localhost:8090', 'http://127.0.0.1:8090']) expect(mayNotifyOrigin(o)).toBe(__DEV__);
    expect(await answerSiteNotify(q(CHAT, 'ask'))).toEqual({ ask: null });
    allowSite(CHAT, NOW);
    expect(await answerSiteNotify(q(CHAT, 'set-timers', { tag: 'x', timers: [{ at: NOW + 10 * MIN, title: '復帰の時刻です' }] }))).toEqual({ result: { set: 1 } });
    expect(mockPhone.set).toEqual([expect.objectContaining({ site: 'chat.example' })]);
  });

  it("the wallet's own domains are known to the browser too, so it warns of none of them", () => {
    for (const d of WALLET_SITES) {
      expect(KNOWN_SITES).toContain(d);
      expect(siteWarnings(`https://${d}`)).toEqual([]);
      expect(mayNotifyOrigin(`https://${d}`)).toBe(true);
    }
  });
});

describe('A2-L6 review: the check costs no new wait', () => {
  const check = jest.mocked(siteWarnings);

  it("runs the browser's check once for a domain, however many notices and calls come from it", async () => {
    check.mockClear();
    // The history reads back up to 200 notices at once, on the JS thread: here 200 from two hosts of one domain.
    const raw = JSON.stringify(
      Array.from({ length: 200 }, (_, i) => {
        const origin = i % 2 ? 'https://talk.example' : 'https://room.talk.example';
        return { id: `n${i}`, origin, url: `${origin}/room`, tab: 't1', title: '新着', body: '', at: NOW - i * 1000 };
      }),
    );
    expect(parseNoticeLog(raw, NOW)).toHaveLength(200);
    // Once for the domain (A2-L6), and once for each of the two sites (D122).
    expect(check).toHaveBeenCalledTimes(3);
    // A page repeating a call that is not counted.
    for (let i = 0; i < 50; i++) expect(await answerSiteNotify(q('https://talk.example', 'get-timers'))).toEqual({ result: [] });
    expect(check).toHaveBeenCalledTimes(3);
    // A refusal is kept as well. (Since D124 the browser itself warns of eth-pey.net as written: one call.)
    check.mockClear();
    for (let i = 0; i < 50; i++) expect(mayNotifyOrigin('https://eth-pey.net')).toBe(false);
    expect(check).toHaveBeenCalledTimes(1);
    check.mockClear();
    // The domain as written and without its hyphen (A2-L6), then the site (D122): three, once.
    for (let i = 0; i < 50; i++) expect(mayNotifyOrigin('https://uniswap-claim.com')).toBe(false);
    expect(check).toHaveBeenCalledTimes(3);
  });

  it('keeps no more than 256 answers, and they stay right when they are let go', () => {
    for (let i = 0; i < 300; i++) expect(mayNotifyOrigin(`https://shop${i}.example`)).toBe(true);
    expect(mayNotifyOrigin('https://ethpey.org')).toBe(false);
    expect(mayNotifyOrigin('https://eth-pay-official.com')).toBe(false);
    expect(mayNotifyOrigin('https://ethpay.dev')).toBe(true);
    // The first of the 300 was let go: it is checked again, with the same answer (the domain, then the site).
    check.mockClear();
    expect(mayNotifyOrigin('https://shop0.example')).toBe(true);
    expect(check).toHaveBeenCalledTimes(2);
  });
});
