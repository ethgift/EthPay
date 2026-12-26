/**
 * D159 (audit A3B-L7): the day's cap on fees the register pays for 「手数料はお店」 sends that brought no money. The
 * arithmetic: what counts, for how long, on which clock, and when the person at the register is asked.
 */
import type { Stamp } from '@/core/guard/stamp';
import { WINDOW_MS } from '@/core/limits/limits';

import { capFromText, LOST_DAY_CAPS, lostDayCap, lostQuestion } from '../feeCap';
import { lostInWindow, MAX_KEPT, parseLost, UNREADABLE_WEI, unreadable, withLost, type LostFee } from '../lostFees';

const H = (n: number) => `0x${n.toString(16).padStart(64, '0')}`;
const at = (ms: number, wall = 1_900_000_000_000 + ms, boot = 'b1'): Stamp => ({ wall, boot, ms });
const FEE = 10n ** 14n;
/** 1 ETH = 3,000 USD, 1 USD = 150 JPY: 0.0001 ETH is 45 円. */
const prices = { ethUsd: 3000n * 10n ** 8n, eurUsd: 11n * 10n ** 7n, jpyUsd: 666_667n };

describe('D159: the fees lost in 24 hours', () => {
  it('adds what was lost in the window, once per transaction', () => {
    let list: LostFee[] = [];
    list = withLost(list, { tx: H(1), wei: FEE }, at(0));
    list = withLost(list, { tx: H(2), wei: 2n * FEE }, at(1000));
    // The same transaction again (its receipt found once more), in other letters' case: not counted twice.
    list = withLost(list, { tx: H(2).toUpperCase().replace('0X', '0x'), wei: 2n * FEE }, at(2000));
    expect(lostInWindow(list, at(3000))).toBe(3n * FEE);
    // Nothing lost is not an entry.
    expect(withLost(list, { tx: H(3), wei: 0n }, at(4000))).toHaveLength(2);
  });

  it('is a rolling 24 hours on the clock nobody can set: the phone’s clock set forward ages nothing', () => {
    const list = withLost([], { tx: H(1), wei: FEE }, at(0));
    expect(lostInWindow(list, at(WINDOW_MS - 1))).toBe(FEE);
    expect(lostInWindow(list, at(WINDOW_MS))).toBe(0n);
    // A minute later on the monotonic clock, the phone's clock set two days ahead: still counted.
    expect(lostInWindow(list, at(60_000, 1_900_000_000_000 + 2 * WINDOW_MS))).toBe(FEE);
  });

  it('across a restart of the phone, by the phone’s clock; one set back still counts it', () => {
    const list = withLost([], { tx: H(1), wei: FEE }, at(5_000_000));
    const wall = list[0].stamp.wall;
    expect(lostInWindow(list, { wall: wall + 1000, boot: 'b2', ms: 10 })).toBe(FEE);
    expect(lostInWindow(list, { wall: wall - WINDOW_MS, boot: 'b2', ms: 10 })).toBe(FEE);
    expect(lostInWindow(list, { wall: wall + WINDOW_MS, boot: 'b2', ms: 10 })).toBe(0n);
  });

  it('drops what has left the window, and past its size adds the two oldest together: never less counted', () => {
    let list = withLost([], { tx: H(100), wei: 7n }, at(0));
    list = withLost(list, { tx: H(101), wei: 1n }, at(WINDOW_MS + 1));
    expect(list.map((e) => e.tx)).toEqual([H(101)]);
    for (let i = 0; i < 3 * MAX_KEPT; i++) list = withLost(list, { tx: H(i), wei: BigInt(i + 1) }, at(WINDOW_MS + 2 + i));
    expect(list.length).toBeLessThanOrEqual(MAX_KEPT);
    const now = at(WINDOW_MS + 3 * MAX_KEPT + 2);
    expect(lostInWindow(list, now)).toBe(1n + BigInt((3 * MAX_KEPT * (3 * MAX_KEPT + 1)) / 2));
    // The newest is still told apart, and kept as its own.
    expect(list[list.length - 1]).toMatchObject({ tx: H(3 * MAX_KEPT - 1), wei: String(3 * MAX_KEPT) });
  });

  it('reads its record back strictly; one that is not one counts as more than any cap', () => {
    const list = withLost(withLost([], { tx: H(1), wei: FEE }, at(0)), { tx: H(2), wei: FEE }, at(1));
    expect(parseLost(JSON.stringify(list))).toEqual(list);
    expect(parseLost(null)).toEqual([]);
    for (const bad of ['', 'nope', '{}', '[1]', JSON.stringify([{ ...list[0], wei: '-1' }]), JSON.stringify([{ ...list[0], wei: 1 }]), JSON.stringify([{ ...list[0], tx: 'x' }]), JSON.stringify([{ ...list[0], stamp: null }]), JSON.stringify(Array(MAX_KEPT + 1).fill(list[0]))]) {
      expect(parseLost(bad)).toBeNull();
    }
    const marked = unreadable(at(0));
    expect(parseLost(JSON.stringify(marked))).toEqual(marked);
    expect(lostInWindow(marked, at(1))).toBe(UNREADABLE_WEI);
    expect(lostInWindow(marked, at(WINDOW_MS))).toBe(0n);
  });
});

describe('D159: the day’s cap, and when the register asks', () => {
  const cap = capFromText('50', 'jpy')!;

  it('is five times the shop’s cap for one payment, in its currency', () => {
    expect(LOST_DAY_CAPS).toBe(5n);
    expect(lostDayCap(cap)).toEqual({ currency: 'jpy', value: '25000000000' });
    expect(lostDayCap(capFromText('0.001', 'eth')!)).toEqual({ currency: 'eth', value: (5n * 10n ** 15n).toString() });
  });

  it('asks before the fees lost and this one together would pass it (five fees of 45 円 lost, the sixth asks)', () => {
    expect(lostQuestion(0n, FEE, cap, prices)).toBeNull();
    expect(lostQuestion(4n * FEE, FEE, cap, prices)).toBeNull();
    const asked = lostQuestion(5n * FEE, FEE, cap, prices);
    expect(asked).toBe('この 24 時間に、お金が届かなかった支払いの手数料が、上限（250 円）をこえます。お店が払って送りますか？');
  });

  it('asks when the record could not be read, when it was not one, or with no price to compare', () => {
    expect(lostQuestion(null, FEE, cap, prices)).toContain('250 円');
    expect(lostQuestion(UNREADABLE_WEI, FEE, cap, prices)).toContain('250 円');
    expect(lostQuestion(0n, FEE, cap, { ethUsd: null, eurUsd: null, jpyUsd: null })).toContain('250 円');
  });

  it('in ETH, by wei', () => {
    const eth = capFromText('0.0001', 'eth')!;
    expect(lostQuestion(4n * FEE, FEE, eth, prices)).toBeNull();
    expect(lostQuestion(4n * FEE + 1n, FEE, eth, prices)).toContain('0.0005 ETH');
  });
});
