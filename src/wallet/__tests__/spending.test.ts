/**
 * M3, first half (docs/security/fixes/clock-send.md §3): if the phone's clock was set while the wallet is open and
 * the clock-set notice did not come (some phones), the next send still asks: the window is not trusted from the
 * unlock on. Also a site's transaction is then "large".
 */
import { setClockSource, type ClockSource } from '@/core/guard/clock';

import { needsAuthNow, sentAt, sizeNow } from '../spending';
import { markUnlocked, trustedNow } from '../unlockClock';

let wall = Date.UTC(2026, 11, 9, 12, 0, 0);
let mono = 1_000_000;
const clock: ClockSource = { wall: () => wall, mono: () => ({ boot: 'a1', ms: mono }) };

// A large amount for ETH and no history: only the clock decides.
jest.mock('../protectedStores', () => ({
  getLimitsStore: () => ({ get: () => ({ 'ethereum:ETH': '1000000000000000000000' }) }),
  getContactsStore: () => ({ get: () => [] }),
}));
jest.mock('../chainState', () => ({ getHistoryStore: () => ({ get: () => [] }) }));
jest.mock('../tokenState', () => ({ allTokens: () => [] }));

const TO = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const small = { tokenId: 'ethereum:ETH', to: TO, amount: 1n };

beforeAll(() => setClockSource(clock));
afterAll(() => setClockSource(null));
beforeEach(() => markUnlocked({ wall, boot: 'a1', ms: mono }));

describe('the 24-hour check trusts the window only while the clock was not set since the unlock', () => {
  it('a small send within the amount goes with the swipe', () => {
    mono += 10 * 60_000;
    wall += 10 * 60_000;
    expect(needsAuthNow(small)).toBe(false);
    expect(sizeNow({ kind: 'send-native', to: TO, value: 1n }, 'ethereum').large).toBe(false);
  });

  it('the clock set 25 h forward since the unlock (no notice came): it asks, and a site\'s send is large', () => {
    wall += 25 * 3_600_000;
    mono += 60_000;
    expect(trustedNow()).toBeNull();
    expect(needsAuthNow(small)).toBe(true);
    expect(sizeNow({ kind: 'send-native', to: TO, value: 1n }, 'ethereum').large).toBe(true);
  });

  it('locked (no unlock moment): it asks', () => {
    markUnlocked(null);
    expect(needsAuthNow(small)).toBe(true);
  });

  it('a send is recorded with its stamp', () => {
    expect(sentAt()).toEqual({ at: wall, stamp: { wall, boot: 'a1', ms: mono } });
  });
});
