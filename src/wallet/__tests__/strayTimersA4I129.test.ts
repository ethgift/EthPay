/**
 * Audit A4-I129 (docs/security/AUDIT_2026-12-23.md; A2-I18's rest): a site's timers are handed to the phone one by one
 * and written down after the last. When the app ends in between, or the record cannot be written, the phone kept timers
 * the app did not know: neither 「止める」 nor 「すべて止める」 took them back, for up to 30 days. Now they are taken back
 * at the next start and at either of those. The real siteNotifyState and phoneNotice over a stand-in for the phone.
 */
import { allowSite, forbidAllSites, forbidSite, getSiteTimersStore, resetSiteNotifyState, setSiteTimers, upgradeSiteTimers } from '../siteNotifyState';

jest.mock('expo-notifications', () => {
  const phone = { next: 1, scheduled: new Map(), diesAfter: Infinity };
  return {
    phone,
    AndroidImportance: { DEFAULT: 5, HIGH: 6 },
    SchedulableTriggerInputTypes: { DATE: 'date' },
    setNotificationHandler: () => {},
    setNotificationChannelAsync: async () => null,
    deleteNotificationChannelAsync: async () => {},
    getPresentedNotificationsAsync: async () => [],
    scheduleNotificationAsync: async (r: { content: unknown }) => {
      // The app has ended: this call never comes back.
      if (phone.scheduled.size >= phone.diesAfter) return new Promise(() => {});
      const identifier = `n${phone.next++}`;
      phone.scheduled.set(identifier, { identifier, content: r.content });
      return identifier;
    },
    cancelScheduledNotificationAsync: async (id: string) => void phone.scheduled.delete(id),
    getAllScheduledNotificationsAsync: async () => [...phone.scheduled.values()],
  };
});
jest.mock('../txActivity', () => ({ checkAll: async () => {}, getActivityStore: () => ({ get: () => [] }), onTxEnded: () => () => {} }));
jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const fresh = () => memoryDriver({ 'notifySites.defaults': '1' });
  const db = { d: fresh(), full: false, opens: true };
  const driver = {
    get: (k: string) => db.d.get(k),
    delete: (k: string) => db.d.delete(k),
    set: (k: string, v: string) => {
      if (db.full) throw new Error('database or disk is full');
      db.d.set(k, v);
    },
  };
  return { db, fresh, driverPersists: () => db.opens, appDriver: () => driver };
});
const { phone } = jest.requireMock('expo-notifications') as { phone: { next: number; scheduled: Map<string, unknown>; diesAfter: number } };
const { db, fresh } = jest.requireMock('../appDriver') as { db: { d: unknown; full: boolean; opens: boolean }; fresh: () => unknown };

const NOW = Date.now();
const MIN = 60_000;
const CHAT = 'https://chat.example';
const SHOP = 'https://shop.example';
const items = (n: number) => Array.from({ length: n }, (_, i) => ({ at: NOW + (i + 5) * MIN, title: `t${i}`, body: '' }));
const set = (origin: string, n: number, tag = 'default') => setSiteTimers(origin, `${origin}/`, tag, items(n), NOW);
const inPhone = () => [...phone.scheduled.keys()].sort();
const recorded = () => getSiteTimersStore().get().map((t) => t.id).sort();
/** The app ends and is opened again: its memory is gone, its database and the phone's list are not. */
const restart = () => {
  phone.diesAfter = Infinity;
  resetSiteNotifyState();
};
/** CHAT's 12 are being handed over, SHOP's 2 are set, when the app ends after 7. */
const endedHalfWay = async () => {
  await set(SHOP, 2);
  phone.diesAfter = 9;
  void set(CHAT, 12);
  await new Promise((r) => setTimeout(r, 20));
  expect(phone.scheduled.size).toBe(9);
  restart();
};

beforeEach(() => {
  db.d = fresh();
  db.full = false;
  db.opens = true;
  phone.scheduled.clear();
  restart();
  allowSite(CHAT, NOW);
  allowSite(SHOP, NOW);
});

describe('A4-I129: timers the phone has and the app does not know', () => {
  it('are taken back at the next start; those it knows, and what is no site’s timer, stay', async () => {
    phone.scheduled.set('other', { identifier: 'other', content: { data: { tx: '0xabc' } } });
    await endedHalfWay();
    await upgradeSiteTimers(NOW);
    expect(recorded()).toHaveLength(2);
    expect(inPhone()).toEqual([...recorded(), 'other'].sort());
  });

  it('are taken back at 「止める」, of whichever site, with another site’s own left alone', async () => {
    await endedHalfWay();
    await forbidSite(CHAT);
    expect(recorded()).toHaveLength(2);
    expect(inPhone()).toEqual(recorded());
  });

  it('a record that could not be written: gone at 「止める」 and at 「すべて止める」', async () => {
    for (const stop of [() => forbidSite(CHAT), forbidAllSites]) {
      getSiteTimersStore();
      db.full = true;
      await expect(set(CHAT, 12)).rejects.toThrow('full');
      db.full = false;
      expect(phone.scheduled.size).toBe(12);
      await stop();
      expect(phone.scheduled.size).toBe(0);
    }
  });

  it('timers being set meanwhile are not taken for unknown ones: it waits in the same line', async () => {
    const setting = set(CHAT, 12);
    const starting = upgradeSiteTimers(NOW);
    const stopping = forbidSite(SHOP);
    await Promise.all([setting, starting, stopping]);
    expect(recorded()).toHaveLength(12);
    expect(inPhone()).toEqual(recorded());
  });

  it('a database that could not be opened is no empty record: only 「すべて止める」 takes back all', async () => {
    await set(CHAT, 3);
    db.opens = false;
    db.d = fresh();
    restart();
    await upgradeSiteTimers(NOW);
    await forbidSite(SHOP);
    expect(phone.scheduled.size).toBe(3);
    await forbidAllSites();
    expect(phone.scheduled.size).toBe(0);
  });
});
