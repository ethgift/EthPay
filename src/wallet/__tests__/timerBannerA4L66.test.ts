/**
 * Audit A4-L66 (docs/security/AUDIT_2026-12-23.md): on an iPhone a site's timer came down as a banner with a sound over
 * a request's sheet, the PIN sheet and the lock screen, where the app's own site notices wait (L27, A2-L29, A2-L44);
 * and the answer was only registered once something had been set in this run, so a timer from an earlier run was shown
 * by the library's own answer. Now it is registered as the app's code is loaded, and while site notices are held back,
 * or the wallet is locked, the timer goes to the phone's list only. Android is as before (its channel draws nothing
 * over the screen, D66).
 */
import { Platform } from 'react-native';

import { tellLocked, tellOpened } from '../lockSignal';
import { scheduleSiteTimer } from '../phoneNotice';
import { holdSiteNotices, releaseSiteNotices, resetSiteNotice } from '../siteNotice';

type Handler = { handleNotification: (n: unknown) => Promise<unknown> };
// The list is the mock's own: the handler is set while the imports above are still being loaded.
jest.mock('expo-notifications', () => {
  const handlers: unknown[] = [];
  return {
    AndroidImportance: { DEFAULT: 5, HIGH: 6 },
    SchedulableTriggerInputTypes: { DATE: 'date' },
    setNotificationHandler: (h: unknown) => void handlers.push(h),
    setNotificationChannelAsync: async () => null,
    deleteNotificationChannelAsync: async () => {},
    scheduleNotificationAsync: async () => 'n1',
    handlers,
  };
});
jest.mock('../txActivity', () => ({ checkAll: async () => {}, getActivityStore: () => ({ get: () => [] }), onTxEnded: () => () => {} }));

const mockPhone = jest.requireMock('expo-notifications') as { handlers: Handler[] };
const answer = (data: unknown) => mockPhone.handlers[0].handleNotification({ request: { identifier: 'n1', content: { title: 'bitcoinu.org から', data } } });
const timer = () => answer({ timer: true });
const ALOUD = { shouldShowBanner: true, shouldShowList: true, shouldPlaySound: true, shouldSetBadge: false };
const LIST_ONLY = { shouldShowBanner: false, shouldShowList: true, shouldPlaySound: false, shouldSetBadge: false };
const NOTHING = { shouldShowBanner: false, shouldShowList: false, shouldPlaySound: false, shouldSetBadge: false };

const onPhone = (os: 'ios' | 'android') => jest.replaceProperty(Platform, 'OS', os);

afterEach(() => {
  resetSiteNotice();
  tellOpened();
  jest.restoreAllMocks();
});

describe('A4-L66: a site timer that comes while the app is in view', () => {
  it('is answered from the start of the run, before anything is set or asked; and once only', async () => {
    expect(mockPhone.handlers).toHaveLength(1);
    await scheduleSiteTimer({ at: Date.now() + 3_600_000, title: 't', body: '', site: 'chat.example' });
    expect(mockPhone.handlers).toHaveLength(1);
  });

  it('iPhone: no banner and no sound while a sheet holds site notices back; as before once the last has gone', async () => {
    onPhone('ios');
    expect(await timer()).toEqual(ALOUD);
    holdSiteNotices('request');
    holdSiteNotices('pin');
    expect(await timer()).toEqual(LIST_ONLY);
    releaseSiteNotices('request');
    expect(await timer()).toEqual(LIST_ONLY);
    releaseSiteNotices('pin');
    expect(await timer()).toEqual(ALOUD);
  });

  it('iPhone: none while the wallet is locked', async () => {
    onPhone('ios');
    tellLocked();
    expect(await timer()).toEqual(LIST_ONLY);
    tellOpened();
    expect(await timer()).toEqual(ALOUD);
  });

  it('Android is as before', async () => {
    onPhone('android');
    holdSiteNotices('request');
    tellLocked();
    expect(await timer()).toEqual(ALOUD);
    expect(await answer({ tx: 'tx1' })).toEqual(NOTHING);
  });

  // Made only when the app's own notice was not shown: an iPhone takes the app for the one in view all the same while
  // Face ID or the Control Centre is up, and what was found then was told nowhere.
  it('A4-I201: a transaction’s goes to the iPhone’s list, never with a banner or a sound', async () => {
    onPhone('ios');
    expect(await answer({ tx: 'tx1' })).toEqual(LIST_ONLY);
    holdSiteNotices('request');
    tellLocked();
    expect(await answer({ tx: 'tx1' })).toEqual(LIST_ONLY);
  });
});
