/** Audit L25: a site whose ask to notify the owner turned down could ask again at once, as often as it liked. */
import { testClock } from '@/test/testClock';

import { answerSiteNotify, notifyTurnedDown, resetSiteNotifyFlow, turnDownNotify, type NotifyQuestion } from '../siteNotifyFlow';
import { resetSiteNotifyState } from '../siteNotifyState';

jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d };
});
jest.mock('../phoneNotice', () => ({ phoneCanNotify: () => true, allowedByPhone: async () => true }));

const { later } = testClock();
const DAY = 24 * 60 * 60_000;
const CHAT = 'https://chat.example';
const q = (origin = CHAT): NotifyQuestion => ({ origin, page: `${origin}/`, tab: 't1', call: 'ask', param: undefined, inFront: true, appActive: true });

beforeEach(() => {
  resetSiteNotifyState();
  resetSiteNotifyFlow();
});

describe('L25: a no holds for a day', () => {
  it('after a no, the site is told no without the owner being asked; other sites are not touched; a day later it may ask', async () => {
    expect(await answerSiteNotify(q())).toEqual({ ask: null });
    turnDownNotify(CHAT);
    expect(await answerSiteNotify(q())).toEqual({ error: { code: 4001, message: expect.any(String) } });
    expect(await answerSiteNotify(q('https://other.example'))).toEqual({ ask: null });
    later(DAY - 1);
    expect(notifyTurnedDown(CHAT)).toBe(true);
    later(1);
    expect(notifyTurnedDown(CHAT)).toBe(false);
    expect(await answerSiteNotify(q())).toEqual({ ask: null });
  });
});

describe('A2-L14: the no holds for the name the screen gives the site', () => {
  it('a no to r1.chat.example holds for r2.chat.example and chat.example; another site is asked', async () => {
    turnDownNotify('https://r1.chat.example');
    expect(notifyTurnedDown('https://r2.chat.example')).toBe(true);
    expect(await answerSiteNotify(q('https://r2.chat.example'))).toEqual({ error: { code: 4001, message: expect.any(String) } });
    expect(await answerSiteNotify(q(CHAT))).toEqual({ error: { code: 4001, message: expect.any(String) } });
    expect(await answerSiteNotify(q('https://other.example'))).toEqual({ ask: null });
    later(DAY);
    expect(await answerSiteNotify(q('https://r2.chat.example'))).toEqual({ ask: null });
  });
});
