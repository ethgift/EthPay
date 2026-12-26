/**
 * M3 (docs/security/AUDIT_2026-12-09.md, PoC lock/m3-window): the 24-hour window was measured on the phone's clock,
 * so setting it 25 hours forward (in split screen, beside the settings app) emptied it and the next send went with
 * the swipe alone. A send now carries a stamp on the clock nobody can set, and its age is measured on that.
 */
import type { Stamp } from '@/core/guard/stamp';
import type { SendRecord } from '@/core/history/history';

import { ageOf, sendNeedsAuth, usedInWindow, WINDOW_MS } from '../limits';

const T0 = Date.UTC(2026, 11, 9, 12, 0, 0);
// A public development address (Hardhat), no real funds.
const TO = '0x3C44CdDdB6a900fa2b585dd299e03d12FA4293BC';
const MIN = 60_000;
const HOUR = 60 * MIN;
const limits = { jpyc: '10000' };

const at = (wall: number, ms: number, boot = 'a7'): Stamp => ({ wall, boot, ms });
const sent = (stamp: Stamp | undefined, wall = stamp?.wall ?? T0): SendRecord => ({
  hash: '0x01',
  network: 'polygon',
  tokenId: 'jpyc',
  from: TO,
  to: TO,
  amount: '10000',
  at: wall,
  ...(stamp ? { stamp } : null),
  status: 'confirmed',
});
const asks = (history: SendRecord[], now: Stamp) => sendNeedsAuth({ limits, history, contacts: [], tokenId: 'jpyc', to: TO, amount: 1n, now });

describe('M3: the 24-hour window on the clock nobody can set', () => {
  const first = at(T0, 5_000_000);

  it('the clock set 25 h forward a minute later: the first send still counts, the next asks', () => {
    const now = at(T0 + MIN + 25 * HOUR, first.ms + MIN);
    expect(usedInWindow([sent(first)], [], 'jpyc', now)).toBe(10000n);
    expect(asks([sent(first)], now)).toBe(true);
  });

  it('24 h and a minute that really went by: no longer counted', () => {
    const now = at(T0 + 24 * HOUR + MIN, first.ms + 24 * HOUR + MIN);
    expect(usedInWindow([sent(first)], [], 'jpyc', now)).toBe(0n);
    expect(asks([sent(first)], now)).toBe(false);
  });

  it('the clock set back: still counted (the age is never negative)', () => {
    const now = at(T0 - 48 * HOUR, first.ms + HOUR);
    expect(ageOf(sent(first), now)).toBe(HOUR);
    expect(usedInWindow([sent(first)], [], 'jpyc', now)).toBe(10000n);
  });

  it('an older record without a stamp: by the phone\'s clock; one dated ahead of now counts', () => {
    expect(ageOf(sent(undefined, T0 + HOUR), at(T0, 1))).toBe(0);
    expect(usedInWindow([sent(undefined, T0 + HOUR)], [], 'jpyc', at(T0, 1))).toBe(10000n);
    expect(usedInWindow([sent(undefined, T0)], [], 'jpyc', at(T0 + WINDOW_MS, 1))).toBe(0n);
  });

  it('after the phone was started again: by the phone\'s clock (D88)', () => {
    const later = at(T0 + 2 * HOUR, 30 * MIN, 'a8');
    expect(ageOf(sent(first), later)).toBe(2 * HOUR);
    // Its count went back on the same id (the id could not be read): also a new start.
    expect(ageOf(sent(first), at(T0 + 3 * HOUR, 10, 'a7'))).toBe(3 * HOUR);
  });
});
