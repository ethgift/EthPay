/**
 * D122 (audit A2-L6, the owner's decision of 2026-12-13): a site the browser shows a red warning for cannot ask for
 * notifications. Not only a name that reads as EthPay's (the A2-L6 fix), but another known site's lookalike, alike
 * letters (punycode, a Japanese domain among them), a long address and an unusual port: no sheet (4200, as for plain
 * http), no leave kept, nothing handed to the phone; a leave and timers kept from before are taken back at start, and
 * its notices are not read back into the history. COINU and ethpay.dev are as before. The title of a site's
 * notification (D63) is not changed.
 */
import { siteWarnings } from '@/core/provider/phishing';
import { ERR } from '@/core/provider/router';
import { mayNotifyOrigin, parseNotifySites } from '@/core/provider/siteNotify';

import { parseNoticeLog } from '../siteNoticeLog';
import { answerSiteNotify, resetSiteNotifyFlow, settleNotify, type NotifyQuestion } from '../siteNotifyFlow';
import { allowSite, getNotifySitesStore, getSiteTimersStore, resetSiteNotifyState, upgradeSiteTimers } from '../siteNotifyState';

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

const WARNED = [
  // Another known site's lookalike (A2-L6's example), and the shapes of D124.
  ['https://uniswap-claim.com', 'lookalike'],
  ['https://app.uniswap.secure-session-verify.com', 'lookalike'],
  ['https://jpyc-airdrop.com', 'lookalike'],
  ['https://open-sea.io', 'lookalike'],
  // A real project's page the browser warns of too (D9): refused as well, as the decision says.
  ['https://jpyc.notion.site', 'lookalike'],
  // Alike letters, a Japanese domain among them.
  ['https://xn--uniswp-9za.org', 'punycode'],
  ['https://xn--eckwd4c7c.xn--zckzah', 'punycode'],
  // A long address, and an unusual port.
  ['https://a.b.c.d.example.com', 'long'],
  ['https://chat.example:8443', 'port'],
] as const;

describe('D122: a site the browser warns of may not ask for notifications', () => {
  it.each(WARNED)('%s (%s): no sheet, no leave kept, nothing handed to the phone', async (origin, kind) => {
    expect(siteWarnings(origin).map((w) => w.kind)).toContain(kind);
    expect(mayNotifyOrigin(origin)).toBe(false);
    expect(await answerSiteNotify(q(origin, 'ask'))).toEqual({ error: ERR.unsupported });
    expect(await answerSiteNotify(q(origin, 'set-timers', { tag: 'x', timers: [{ at: NOW + 10 * MIN, title: '復帰の時刻です' }] }))).toEqual({ error: ERR.unsupported });
    allowSite(origin, NOW);
    expect(getNotifySitesStore().get()).toEqual([]);
    expect(await settleNotify(origin, `${origin}/notice`, { tag: 'x', items: [{ at: NOW + 10 * MIN, title: '復帰の時刻です', body: '' }] }, NOW)).toEqual({ error: ERR.unsupported });
    expect(mockPhone.set).toEqual([]);
    expect(mockPhone.asked).toBe(0);
    expect(parseNotifySites(JSON.stringify([{ origin, at: 1 }]))).toEqual([]);
  });

  it('at start, a leave given before to such a site is dropped and its waiting timers are taken back from the phone', async () => {
    const origin = 'https://uniswap-claim.com';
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

  it('its notices are not read back into the history', () => {
    const logged = (id: string, origin: string) => ({ id, origin, url: `${origin}/room`, tab: 't1', title: '新着', body: '', at: NOW - 1000 });
    const raw = JSON.stringify([logged('a', 'https://uniswap-claim.com'), logged('b', CHAT), logged('c', 'https://chat.example:8443')]);
    expect(parseNoticeLog(raw, NOW).map((n) => n.id)).toEqual(['b']);
  });

  it('COINU, ethpay.dev and ordinary sites are as before', async () => {
    for (const o of ['https://bitcoinu.org', 'https://app.bitcoinu.org', 'https://ethpay.dev', 'https://app.ethpay.dev', CHAT, 'https://jpyc.co.jp']) {
      expect(siteWarnings(o)).toEqual([]);
      expect(mayNotifyOrigin(o)).toBe(true);
    }
    expect(await answerSiteNotify(q(CHAT, 'ask'))).toEqual({ ask: null });
  });
});
