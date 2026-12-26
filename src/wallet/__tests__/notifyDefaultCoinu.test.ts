/**
 * The owner, 2026-12-17: bitcoinu.org (COINU) is allowed to notify from the start, as if the owner had said yes to it.
 * Once per install: a new install has it, an install from before gets it once, and one the owner takes out stays out.
 * By its exact origin only, with the same limits as any site allowed by a yes (docs/SITE_NOTIFY.md).
 */
import { DEFAULT_FAVORITES } from '@/core/browser/bookmarks';
import {
  DEFAULT_NOTIFY_SITES,
  isNotifyAllowed,
  MAX_TIMERS_PER_SITE,
  NOTIFY_DEFAULTS_VERSION,
  withDefaultNotifySites,
} from '@/core/provider/siteNotify';
import { originOf } from '@/core/provider/sites';

import { appDriver } from '../appDriver';
import { answerSiteNotify, resetSiteNotifyFlow, type NotifyQuestion } from '../siteNotifyFlow';
import { forbidAllSites, forbidSite, getNotifySitesStore, mayOpenFromNotice, resetSiteNotifyState, setSiteTimers } from '../siteNotifyState';

jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  let d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d, __fresh: () => (d = memoryDriver()) };
});
const mockPhone = { allowed: true, asked: 0, next: 1 };
jest.mock('../phoneNotice', () => ({
  phoneCanNotify: () => true,
  allowedByPhone: async (ask: boolean) => {
    if (ask) mockPhone.asked += 1;
    return mockPhone.allowed;
  },
  scheduleSiteTimer: async () => `n${mockPhone.next++}`,
  cancelSiteTimer: async () => {},
  cancelUnknownTimers: async () => {},
  dismissSiteTimers: async () => {},
  siteTimerTitle: (site: string) => `${site} から`,
}));

const COINU = 'https://bitcoinu.org';
const CHAT = 'https://chat.example';
const NOW = 1_800_000_000_000;
const MIN = 60_000;

/** The app started again: what is in memory is gone, what was written stays. */
const restart = () => {
  resetSiteNotifyState();
  resetSiteNotifyFlow();
};
const origins = () => getNotifySitesStore().get().map((s) => s.origin);

beforeEach(() => {
  jest.requireMock('../appDriver').__fresh();
  restart();
  Object.assign(mockPhone, { allowed: true, asked: 0, next: 1 });
});

describe('bitcoinu.org allowed to notify by default', () => {
  it('a new install has it, as a yes would give it, and keeps that it was given', () => {
    expect(origins()).toEqual([COINU]);
    expect(isNotifyAllowed(getNotifySitesStore().get(), COINU)).toBe(true);
    // Written, as a yes is: still there after a restart.
    expect(JSON.parse(appDriver().get('notifySites.v1') ?? '[]')).toEqual([{ origin: COINU, at: expect.any(Number) }]);
    expect(appDriver().get('notifySites.defaults')).toBe(String(NOTIFY_DEFAULTS_VERSION));
    restart();
    expect(origins()).toEqual([COINU]);
  });

  it('an install from before gets it once, its own sites kept as they were', () => {
    appDriver().set('notifySites.v1', JSON.stringify([{ origin: CHAT, at: 5 }]));
    expect(getNotifySitesStore().get()).toEqual([
      { origin: COINU, at: expect.any(Number) },
      { origin: CHAT, at: 5 },
    ]);
    restart();
    restart();
    expect(origins()).toEqual([COINU, CHAT]);
  });

  it('an install that already allowed it keeps its own yes', () => {
    appDriver().set('notifySites.v1', JSON.stringify([{ origin: COINU, at: 7 }]));
    expect(getNotifySitesStore().get()).toEqual([{ origin: COINU, at: 7 }]);
  });

  it('once taken out with 止める, it is not put back at the next start', async () => {
    expect(origins()).toEqual([COINU]);
    await forbidSite(COINU);
    expect(origins()).toEqual([]);
    restart();
    expect(origins()).toEqual([]);
    restart();
    expect(origins()).toEqual([]);
  });

  it('once taken out with すべて止める, it is not put back at the next start', async () => {
    getNotifySitesStore();
    await forbidAllSites();
    restart();
    expect(origins()).toEqual([]);
  });

  it('a later set of defaults does not bring back one of an earlier set', () => {
    // An install that was given set 1 gets nothing of it again, whatever comes after.
    expect(withDefaultNotifySites([], NOTIFY_DEFAULTS_VERSION, NOW)).toEqual([]);
    expect(withDefaultNotifySites([], 0, NOW)).toEqual([{ origin: COINU, at: NOW }]);
  });

  it('is the same site as the browser home\'s COINU bookmark', () => {
    expect(DEFAULT_NOTIFY_SITES).toEqual([COINU]);
    const coinu = DEFAULT_FAVORITES.find((f) => f.title === 'COINU');
    expect(coinu && originOf(coinu.url)).toBe(COINU);
  });

  it('a look-alike, a subdomain, http or another port does not get it', async () => {
    const list = getNotifySitesStore().get();
    const others = [
      'https://www.bitcoinu.org',
      'https://verify.bitcoinu.org',
      'https://bitcoinu.org.evil.example',
      'https://bitcoinu-org.com',
      'https://bitcoinuu.org',
      'https://bitcoin-u.org',
      'https://bitcoinu.com',
      'https://xn--bitcinu-6ve.org',
      'http://bitcoinu.org',
      'https://bitcoinu.org:8443',
    ];
    for (const o of others) {
      expect(isNotifyAllowed(list, o)).toBe(false);
      expect(mayOpenFromNotice(`${o}/mypage`)).toBe(false);
      const a = await answerSiteNotify({ origin: o, page: `${o}/`, tab: 't1', call: 'state', param: undefined, inFront: true, appActive: true, now: NOW });
      expect(a).not.toEqual({ result: { allowed: true, phone: true } });
    }
    expect(mayOpenFromNotice(`${COINU}/mypage`)).toBe(true);
  });

  it('has the same limits as a site allowed by a yes, and the phone is still asked', async () => {
    const q = (call: NotifyQuestion['call'], param?: unknown): NotifyQuestion => ({ origin: COINU, page: `${COINU}/`, tab: 't1', call, param, inFront: true, appActive: true, now: NOW });
    // No sheet: COINU is allowed. The phone's own leave is still asked for (Android 13+, iOS).
    expect(await answerSiteNotify(q('ask'))).toEqual({ result: { allowed: true, phone: true } });
    expect(mockPhone.asked).toBe(1);
    mockPhone.allowed = false;
    expect(await answerSiteNotify(q('set-timers', { tag: 'a', timers: [{ at: NOW + 10 * MIN, title: 'x' }] }))).toMatchObject({ error: { code: 4100 } });
    mockPhone.allowed = true;
    // No more timers than any site may have.
    const items = Array.from({ length: MAX_TIMERS_PER_SITE + 1 }, (_, i) => ({ at: NOW + (i + 2) * 2 * MIN, title: 't', body: '' }));
    expect(await setSiteTimers(COINU, `${COINU}/`, 'a', items, NOW)).toBe('full');
    expect(await setSiteTimers(COINU, `${COINU}/`, 'a', items.slice(0, MAX_TIMERS_PER_SITE), NOW)).toBe(MAX_TIMERS_PER_SITE);
  });
});
