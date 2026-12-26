import { decodeTransaction, riskOf, UNLIMITED_FROM, withApproveAmount } from '../decode';

/**
 * Many made-up calls against the reader of site requests (and of an
 * extension's built bytes): whatever the bytes, a call that begins with
 * one of the allowance functions is told as an allowance, read the way a
 * contract reads it, and nothing makes the reader fall over. From a fixed
 * seed.
 */
const RUNS = Number(process.env.FUZZ_RUNS) || 3000;

function rng(seed: number) {
  let a = seed >>> 0;
  const next = () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  return { next, int: (n: number) => Math.floor(next() * n), pick: <T>(xs: readonly T[]): T => xs[Math.floor(next() * xs.length)] };
}

const TO = '0xA0b86991c6218b36c1d19D4a2e9Eb0cE3606eB48';
const GRANTS = { approve: '0x095ea7b3', increaseAllowance: '0x39509351', increaseApproval: '0xd73dd623' };
const SET_ALL = '0xa22cb465';
const OTHER = ['0xa9059cbb', '0x23b872dd', '0x12345678', '0x00000000', '0xffffffff', '0xd505accf'];

describe('reading calls, whatever the bytes', () => {
  it('tells every allowance as one, with the amount and the spender a contract would read', () => {
    const r = rng(31);
    const hex = (n: number) => Array.from({ length: n }, () => r.pick('0123456789abcdefABCDEF'.split(''))).join('');
    for (let i = 0; i < RUNS; i++) {
      const selector = r.pick([...Object.values(GRANTS), SET_ALL]);
      // Anything from no arguments at all to more than two words, an odd number of characters included.
      const tail = hex(r.pick([0, 1, 8, 63, 64, 65, 100, 127, 128, 129, 200]));
      const data = `${r.int(2) ? selector : selector.toUpperCase().replace('0X', '0x')}${tail}`;
      // With coin attached it is read as coin leaving instead (tested where the decoder's own cases are).
      const d = decodeTransaction({ to: TO, data, value: r.pick(['0', '0x0', 0n, undefined]) });
      // (Half a byte at the end is no valid data and no node would take it; it is still read as the allowance it begins as.)
      const word = (n: number) => BigInt(`0x${tail.slice(n * 64, (n + 1) * 64).padEnd(64, '0')}`);
      if (selector === SET_ALL) {
        expect(d).toMatchObject({ kind: 'approve-all', approved: word(1) !== 0n });
        expect(riskOf(d)).toBe(word(1) !== 0n ? 'danger' : 'safe');
      } else {
        expect(d).toMatchObject({ kind: 'approve', amount: word(1), unlimited: word(1) >= UNLIMITED_FROM });
        if (d.kind !== 'approve') throw new Error('unreachable');
        expect(BigInt(d.spender)).toBe(word(0) & (2n ** 160n - 1n));
        // A lowered amount is written out afresh: the same call to the same spender, read back as that amount.
        const cap = BigInt(r.int(1_000_000));
        if (selector === GRANTS.approve) {
          const again = decodeTransaction({ to: TO, data: withApproveAmount(data as `0x${string}`, cap) });
          expect(again).toMatchObject({ kind: 'approve', spender: d.spender, amount: cap, unlimited: false });
          expect(d.increase).toBeUndefined();
        } else {
          expect(d.increase).toBe(true);
          expect(() => withApproveAmount(data as `0x${string}`, cap)).toThrow();
        }
      }
    }
  });

  it('never falls over, and never tells another call as an allowance', () => {
    const r = rng(32);
    for (let i = 0; i < RUNS; i++) {
      const selector = r.pick(OTHER);
      const tail = Array.from({ length: r.int(300) }, () => r.pick('0123456789abcdefxyz '.split(''))).join('');
      // (And any allowance-shaped call with coin attached, which must come out as a call with coin leaving.)
      const d = decodeTransaction({ to: r.pick([TO, TO.toLowerCase(), null, undefined, '']), data: r.pick([`${selector}${tail}`, tail, '0x', undefined, 'not hex']), value: r.pick(['0', '0xzz', '', 5n, undefined]) });
      expect(['approve', 'approve-all']).not.toContain(d.kind);
      expect(['safe', 'caution', 'danger']).toContain(riskOf(d));
    }
  });
});

describe('reading moves, Permit2 and multicalls, whatever the bytes (audit H2)', () => {
  const MOVES = ['0x23b872dd', '0x42842e0e', '0xb88d4fde', '0xf242432a', '0x2eb2c2d6'];
  const PERMIT2_FN = ['0x87517c45', '0xcc53287f', '0x65d9723c', '0x3ff9dcb1', '0x095ea7b3', '0x12345678'];
  const MULTICALL = ['0xac9650d8', '0x5ae401dc', '0x1f0464d1'];
  const PERMIT2 = '0x000000000022D473030F116dDEE9F6B43aC78BA3';

  it('never falls over on move, Permit2 and multicall selectors, and always gives one of the three risks', () => {
    const r = rng(33);
    const hex = (n: number) => Array.from({ length: n }, () => r.pick('0123456789abcdef'.split(''))).join('');
    for (let i = 0; i < RUNS; i++) {
      const selector = r.pick([...MOVES, ...PERMIT2_FN, ...MULTICALL]);
      const tail = r.int(4) === 0 ? `${'0'.repeat(62)}20${'0'.repeat(63)}${r.pick(['1', '2', '3'])}${hex(r.int(400))}` : hex(r.pick([0, 1, 63, 64, 128, 200, 320, 640]));
      const to = r.pick([TO, PERMIT2]);
      const d = decodeTransaction({ to, data: `${selector}${tail}`, value: r.pick(['0', 5n, undefined]) });
      expect(['safe', 'caution', 'danger']).toContain(riskOf(d));
      if (to === PERMIT2) expect(['approve', 'contract-call']).toContain(d.kind);
      // (One of 0 only takes back what was allowed: not red, the owner's decision D38 of 2026-12-09.)
      if (d.kind === 'approve' && to === PERMIT2) expect(riskOf(d)).toBe(d.amount === 0n ? 'caution' : 'danger');
      if (d.kind === 'move') expect(riskOf(d)).toBe('danger');
    }
  });
});
