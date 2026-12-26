/**
 * Audit L24: a site's leave to notify could only be taken back from that site's own page; a tap on a notice of a
 * site no longer allowed still opened it; what it had shown stayed in the phone's list; plain-http sites could be
 * allowed.
 */
import { act } from '@testing-library/react-native';

import { allowNotify, mayNotifyOrigin, parseNotifySites } from '@/core/provider/siteNotify';

import { dismissSiteTimers } from '../phoneNotice';
import { currentSiteNotices, pushSiteNotice, resetSiteNotice } from '../siteNotice';
import {
  allowSite,
  forbidAllSites,
  forbidSite,
  getNotifySitesStore,
  getSiteTimersStore,
  mayOpenFromNotice,
  resetSiteNotifyState,
  setSiteTimers,
  upgradeSiteTimers,
} from '../siteNotifyState';

jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  let d = memoryDriver();
  // An install already given its default sites (bitcoinu.org, notifyDefaultCoinu.test.ts): the list starts empty.
  return { driverPersists: () => false, appDriver: () => d, __fresh: () => (d = memoryDriver({ 'notifySites.defaults': '1' })) };
});
const mockPhone = { next: 1, set: new Set<string>() };
jest.mock('../phoneNotice', () => ({
  ...jest.requireActual('../phoneNotice'),
  scheduleSiteTimer: async () => {
    const id = `n${mockPhone.next++}`;
    mockPhone.set.add(id);
    return id;
  },
  cancelSiteTimer: async (id: string) => void mockPhone.set.delete(id),
  dismissSiteTimers: jest.fn(async () => {}),
}));
const dismiss = dismissSiteTimers as jest.MockedFunction<typeof dismissSiteTimers>;

const NOW = Date.now();
const MIN = 60_000;
const CHAT = 'https://chat.example';
const SHOP = 'https://shop.example';

beforeEach(async () => {
  jest.requireMock('../appDriver').__fresh();
  resetSiteNotifyState();
  mockPhone.set.clear();
  dismiss.mockClear();
  await act(async () => resetSiteNotice());
});

describe('L24: http sites never notify', () => {
  it('a plain-http site cannot be allowed, and a leave kept from before is dropped', () => {
    expect(mayNotifyOrigin('http://chat.example')).toBe(false);
    expect(mayNotifyOrigin(CHAT)).toBe(true);
    expect(mayNotifyOrigin('https://chat.example:443')).toBe(false);
    expect(allowNotify([], 'http://chat.example', 1)).toEqual([]);
    expect(parseNotifySites(JSON.stringify([{ origin: 'http://chat.example', at: 1 }, { origin: CHAT, at: 2 }]))).toEqual([{ origin: CHAT, at: 2 }]);
    allowSite('http://chat.example');
    expect(getNotifySitesStore().get()).toEqual([]);
  });

  it("at start, an http site's timers kept from before are taken back from the phone", async () => {
    getSiteTimersStore().update(() => [{ id: 'old1', origin: 'http://chat.example', tag: 'default', at: NOW + 60 * MIN, title: 'x', body: '', url: 'http://chat.example/', v: 2 }]);
    mockPhone.set.add('old1');
    await upgradeSiteTimers(NOW);
    expect(mockPhone.set.has('old1')).toBe(false);
    expect(getSiteTimersStore().get()).toEqual([]);
  });
});

describe('L24: stopping a site from outside its page', () => {
  it('forbidSite takes its leave, its timers, its notices on screen, and what it showed in the phone\'s list', async () => {
    allowSite(CHAT, NOW);
    allowSite(SHOP, NOW);
    await setSiteTimers(CHAT, `${CHAT}/room`, 'default', [{ at: NOW + 30 * MIN, title: 'さくら', body: '' }], NOW);
    await setSiteTimers(SHOP, `${SHOP}/`, 'default', [{ at: NOW + 40 * MIN, title: 'セール', body: '' }], NOW);
    const chatIds = getSiteTimersStore().get().filter((t) => t.origin === CHAT).map((t) => t.id);
    const shopIds = getSiteTimersStore().get().filter((t) => t.origin === SHOP).map((t) => t.id);
    await act(async () => void pushSiteNotice({ origin: CHAT, url: `${CHAT}/room`, tab: 't1', title: 'こんにちは', body: '' }, NOW));
    expect(currentSiteNotices()).toHaveLength(1);

    await act(async () => forbidSite(CHAT));
    expect(getNotifySitesStore().get().map((s) => s.origin)).toEqual([SHOP]);
    expect(currentSiteNotices()).toEqual([]);
    expect(chatIds.some((id) => mockPhone.set.has(id))).toBe(false);
    expect(shopIds.every((id) => mockPhone.set.has(id))).toBe(true);
    expect(dismiss).toHaveBeenCalledWith(chatIds, { title: 'chat.example から', keep: shopIds });
  });

  it('another allowed site of the same domain keeps what it showed under that title', async () => {
    allowSite('https://a.chat.example', NOW);
    allowSite(CHAT, NOW);
    await forbidSite('https://a.chat.example');
    expect(dismiss).toHaveBeenCalledWith([], undefined);
  });

  it('forbidAllSites stops every site at once', async () => {
    allowSite(CHAT, NOW);
    allowSite(SHOP, NOW);
    await setSiteTimers(SHOP, `${SHOP}/`, 'default', [{ at: NOW + 40 * MIN, title: 'セール', body: '' }], NOW);
    await forbidAllSites();
    expect(getNotifySitesStore().get()).toEqual([]);
    expect(mockPhone.set.size).toBe(0);
    expect(dismiss).toHaveBeenCalledWith([], { title: null, keep: [] });
  });

  it('a tapped notice opens its page only while the site is still allowed', async () => {
    allowSite(CHAT, NOW);
    expect(mayOpenFromNotice(`${CHAT}/room/3`)).toBe(true);
    await forbidSite(CHAT);
    expect(mayOpenFromNotice(`${CHAT}/room/3`)).toBe(false);
    expect(mayOpenFromNotice('https://user@chat.example/')).toBe(false);
  });
});
