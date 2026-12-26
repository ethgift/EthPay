import type { Address, Hex } from 'viem';

import type { Stamp } from '@/core/guard/stamp';

import { parseHistory, type SendRecord } from '../history';
import { recentTwin, TWIN_WINDOW_MS } from '../twin';

/** A send to the same recipient a moment ago, called out on the send screen (audit M10, the owner's decision). */
const ME = '0x00000000000000000000000000000000000000Aa' as Address;
const TO = '0x00000000000000000000000000000000000000bB' as Address;
/** Another address of the same wallet; another shop, or the same shop's other address. */
const SECOND = '0x00000000000000000000000000000000000000cC' as Address;
const OTHER_SHOP = '0x00000000000000000000000000000000000000dD' as Address;
const NOW: Stamp = { wall: 1_800_000_000_000, boot: 'b1', ms: 50 * 60_000 };
const MIN = 60_000;
let n = 0;
const sent = (agoMs: number, over: Partial<SendRecord> = {}): SendRecord => ({
  hash: `0x${(++n).toString(16).padStart(64, '0')}` as Hex,
  network: 'ethereum',
  tokenId: 'ethereum:native',
  from: ME,
  to: TO,
  amount: '1',
  at: NOW.wall - agoMs,
  stamp: { wall: NOW.wall - agoMs, boot: 'b1', ms: NOW.ms - agoMs },
  status: 'pending',
  ...over,
});
const twin = (list: SendRecord[], to: Address = TO) => recentTwin(list, { to, network: 'ethereum', now: NOW });

it('finds a send to the same recipient on the same network in the last 30 minutes, of any token and amount', () => {
  const s = sent(3 * MIN + 20_000, { tokenId: 'ethereum:0xabc', amount: '999', status: 'confirmed' });
  expect(twin([s])).toEqual({ send: s, minutes: 3 });
  // The address is the same whatever its letters' case.
  expect(twin([s], TO.toLowerCase() as Address)?.send).toBe(s);
});

it('says 1 minute for one under a minute ago, and leaves out one 30 minutes ago or more', () => {
  expect(twin([sent(5_000)])?.minutes).toBe(1);
  expect(twin([sent(TWIN_WINDOW_MS - 1)])?.minutes).toBe(29);
  expect(twin([sent(TWIN_WINDOW_MS)])).toBeNull();
});

it('takes the newest when there are several, and one still unsure counts', () => {
  const older = sent(20 * MIN);
  const newer = sent(4 * MIN, { status: 'unsure' });
  expect(twin([older, newer])?.send).toBe(newer);
});

it('leaves out one that failed or was turned away, and one the app replaced', () => {
  expect(twin([sent(MIN, { status: 'failed' }), sent(2 * MIN, { status: 'replaced' })])).toBeNull();
  const ok = sent(9 * MIN);
  expect(twin([sent(MIN, { status: 'failed' }), ok])?.send).toBe(ok);
});

it('A4-L64: one that the only endpoint turned away counts for 30 minutes, after what is surer', () => {
  const said = sent(5 * MIN, { status: 'failed', oneSaid: true });
  expect(twin([said])).toEqual({ send: said, minutes: 5, refused: true });
  expect(twin([sent(TWIN_WINDOW_MS, { status: 'failed', oneSaid: true })])).toBeNull();
  expect(twin([said], OTHER_SHOP)).toBeNull();
  const out = sent(9 * MIN);
  expect(twin([said, out])).toEqual({ send: out, minutes: 9 });
  // It went through after all: said as any other send.
  expect(twin([{ ...said, status: 'confirmed' }])).not.toHaveProperty('refused');
});

it('leaves out another recipient, another network, and what was not a send', () => {
  expect(
    twin([
      sent(MIN, { to: ME }),
      sent(MIN, { network: 'base' }),
      sent(MIN, { kind: 'allowance' }),
    ]),
  ).toBeNull();
});

it('A4-L72: one from another address of the wallet counts: a switch of the address in use does not hide it', () => {
  const s = sent(3 * MIN, { from: SECOND });
  expect(twin([s])).toEqual({ send: s, minutes: 3 });
});

it('a record without a stamp is aged by the phone\'s clock; a clock set back makes it newer, never older', () => {
  expect(twin([sent(10 * MIN, { stamp: undefined })])?.minutes).toBe(10);
  expect(twin([sent(-60 * MIN, { stamp: undefined })])?.minutes).toBe(1);
});

describe('D155 1: a 「手数料はお店」 signature the shop may still send counts, for its ten minutes', () => {
  /** Signed `agoMs` ago, to be used for `lifeMs` from then: ten minutes, unless the endpoint's block time was ahead. */
  const signed = (agoMs: number, over: Partial<SendRecord> = {}, lifeMs = 10 * MIN) =>
    sent(agoMs, { kind: 'signed', status: 'confirmed', sponsored: { seq: '0', deadline: String(Math.floor((NOW.wall - agoMs + lifeMs) / 1000)) }, ...over });

  it('with how many minutes it may still be used', () => {
    const s = signed(3 * MIN + 20_000);
    expect(twin([s])).toEqual({ send: s, minutes: 3, left: 7 });
    expect(twin([signed(9 * MIN + 59_000)])?.left).toBe(1);
    expect(twin([signed(10 * MIN + 30_000)])?.left).toBe(1);
  });

  it('not once paid (replaced), or past eleven minutes', () => {
    expect(twin([signed(MIN, { status: 'replaced' })])).toBeNull();
    expect(twin([signed(11 * MIN)])).not.toHaveProperty('left');
  });

  it('one marked run out or used up (on one endpoint’s word) still counts for its ten minutes on the phone’s clock', () => {
    expect(twin([signed(MIN, { status: 'failed' })])?.left).toBe(9);
    expect(twin([signed(11 * MIN, { status: 'failed' })])).toBeNull();
  });

  it('A4 C367: one that ran out while nobody else could say that the shop was not paid: as one paid, for 30 minutes after its time', () => {
    const over = (agoMs: number, more: Partial<SendRecord> = {}) => signed(agoMs, { status: 'failed', unsettled: true, ...more });
    const s = over(10 * MIN + 20_000);
    expect(twin([s])).toEqual({ send: s, minutes: 10 });
    expect(twin([over(39 * MIN)])?.minutes).toBe(39);
    expect(twin([over(40 * MIN)])).toBeNull();
    // J64: to another recipient it would be said as 「払いました」, which nobody knows.
    expect(twin([over(12 * MIN, { to: OTHER_SHOP })])).toBeNull();
    expect(twin([over(12 * MIN, { network: 'polygon' })])).toBeNull();
    expect(parseHistory(JSON.stringify([s]))).toEqual([s]);
  });

  it('A4-L140: marked so before its own time is over, it counts as any the shop may still send; the mark never weakens the notice', () => {
    const gone = (agoMs: number, more: Partial<SendRecord> = {}) => signed(agoMs, { status: 'failed', unsettled: true, ...more });
    expect(twin([gone(3 * MIN)])).toMatchObject({ minutes: 3, left: 7 });
    expect(twin([gone(3 * MIN, { to: OTHER_SHOP })])).toMatchObject({ left: 7, other: true });
    expect(twin([gone(10 * MIN + 20_000, { to: OTHER_SHOP })])).toMatchObject({ left: 1, other: true });
    expect(twin([gone(11 * MIN)])).toMatchObject({ minutes: 11 });
    expect(twin([gone(11 * MIN)])).not.toHaveProperty('left');
  });

  it('A4-L140: one whose time is over, and what came of it not known yet: as one paid, for 30 minutes after its time', () => {
    const s = signed(12 * MIN);
    expect(twin([s])).toEqual({ send: s, minutes: 12 });
    expect(twin([signed(40 * MIN)])).toBeNull();
    expect(twin([signed(12 * MIN, { to: OTHER_SHOP })])).toBeNull();
    // Known to have run out unused: nothing.
    expect(twin([signed(12 * MIN, { status: 'failed' })])).toBeNull();
  });

  it('A4-I31: one that lives longer, as its endpoint’s block time was ahead, counts until its own deadline', () => {
    expect(twin([signed(12 * MIN, {}, 60 * MIN)])).toMatchObject({ minutes: 12, left: 48 });
    expect(twin([signed(12 * MIN, { status: 'failed' }, 60 * MIN)])?.left).toBe(48);
    expect(twin([signed(60 * MIN + 30_000, {}, 60 * MIN)])?.left).toBe(1);
    expect(twin([signed(61 * MIN, {}, 60 * MIN)])).not.toHaveProperty('left');
    expect(twin([signed(61 * MIN, { status: 'failed' }, 60 * MIN)])).toBeNull();
    // Never longer than one can live (an hour and ten minutes), nor less than the ten minutes (a phone's fast clock).
    expect(twin([signed(71 * MIN, {}, 600 * MIN)])).not.toHaveProperty('left');
    expect(twin([signed(9 * MIN, {}, 2 * MIN)])?.left).toBe(1);
  });

  describe('A4-L72: whichever QR the shop shows next, and whichever address the customer changed to', () => {
    it.each([
      ['another address of the shop', { to: OTHER_SHOP }],
      ['another network', { network: 'polygon' as const }],
      ['another recipient, signed from another address of the wallet', { to: OTHER_SHOP, from: SECOND }],
    ])('a signature that can still be used counts: %s', (_, over) => {
      const s = signed(3 * MIN, over);
      expect(twin([s])).toEqual({ send: s, minutes: 3, left: 7, other: true });
      expect(twin([signed(11 * MIN, over)])).toBeNull();
    });

    it('the same shop, signed from another address of the wallet: said as for the same shop', () => {
      expect(twin([signed(MIN, { from: SECOND })])).toMatchObject({ left: 9 });
      expect(twin([signed(MIN, { from: SECOND })])).not.toHaveProperty('other');
    });

    it('one the shop has sent already counts for as long, for another recipient', () => {
      const s = signed(3 * MIN, { status: 'replaced' });
      expect(twin([s], OTHER_SHOP)).toEqual({ send: s, minutes: 3, other: true });
      expect(twin([signed(11 * MIN, { status: 'replaced' })], OTHER_SHOP)).toBeNull();
      // For the same one, the payment's own row is said.
      const paid = sent(2 * MIN, { status: 'confirmed' });
      expect(twin([paid, s])).toEqual({ send: paid, minutes: 2 });
    });

    it('a signature is said first (A4 C328), then what went to this very recipient, then a payment that has arrived', () => {
      const here = sent(20 * MIN, { status: 'confirmed' });
      const live = signed(5 * MIN, { to: OTHER_SHOP });
      const paid = signed(MIN, { to: OTHER_SHOP, status: 'replaced' });
      expect(twin([paid, live, here])).toMatchObject({ send: live, next: { send: here } });
      expect(twin([paid, live])?.send).toBe(live);
      expect(twin([paid, here])?.send).toBe(here);
      expect(twin([paid])?.send).toBe(paid);
    });

    it('an ordinary send to someone else says nothing', () => {
      expect(twin([sent(MIN, { to: OTHER_SHOP, status: 'confirmed' })])).toBeNull();
    });
  });
});

describe('a send by signature given to a site (EIP-3009; audit A4-L60, A4 C278)', () => {
  const given = (agoMs: number, lifeMs?: number, over: Partial<SendRecord> = {}) =>
    sent(agoMs, { kind: 'signed', status: 'confirmed', ...(lifeMs === undefined ? null : { until: String((NOW.wall - agoMs + lifeMs) / 1000) }), ...over });

  it('counts as a send does, for 30 minutes at least', () => {
    const s = given(3 * MIN);
    expect(twin([s])).toEqual({ send: s, minutes: 3 });
    expect(twin([given(29 * MIN, 5 * MIN)])?.minutes).toBe(29);
    expect(twin([given(TWIN_WINDOW_MS)])).toBeNull();
    expect(twin([given(3 * MIN, 60 * MIN)], OTHER_SHOP)).toBeNull();
  });

  it('for as long as the site may use it, a day at most', () => {
    expect(twin([given(49 * MIN, 60 * MIN)])?.minutes).toBe(49);
    expect(twin([given(49 * MIN, 45 * MIN)])).toBeNull();
    const old = (h: number) => given(h * 60 * MIN, undefined, { until: '9'.repeat(78), stamp: undefined });
    expect(twin([old(23)])?.minutes).toBe(23 * 60);
    expect(twin([old(24)])).toBeNull();
  });

  it('is said before a send made after it', () => {
    const s = given(20 * MIN, 60 * MIN);
    expect(twin([sent(MIN), s])).toEqual({ send: s, minutes: 20 });
  });
});

describe('A4 C328: a signature the shop may still send is not hidden by a later trifle', () => {
  const signed = (agoMs: number, over: Partial<SendRecord> = {}) =>
    sent(agoMs, { kind: 'signed', status: 'confirmed', sponsored: { seq: '0', deadline: String(Math.floor((NOW.wall - agoMs + 10 * MIN) / 1000)) }, ...over });

  it.each([
    ['this shop', {}],
    ['another address of it', { to: OTHER_SHOP }],
  ])('%s: said first, and the send to this recipient after it', (_, over) => {
    const s = signed(3 * MIN, over);
    const trifle = sent(MIN);
    expect(twin([trifle, s])).toMatchObject({ send: s, left: 7, next: { send: trifle, minutes: 1 } });
  });

  it('this shop before another; several recipients of one request are looked at together', () => {
    const here = signed(5 * MIN);
    const other = signed(MIN, { to: OTHER_SHOP });
    expect(twin([other, here])).toMatchObject({ send: here });
    expect(twin([other, here])).not.toHaveProperty('next');
    const all = recentTwin([other, here], { to: [SECOND, OTHER_SHOP, TO], network: 'ethereum', now: NOW });
    expect(all?.send).toBe(other);
    expect(all).not.toHaveProperty('other');
  });
});

it('A4 C326: a send that is still out counts however long ago it was; the 30 minutes are for one that is over', () => {
  const s = sent(45 * MIN);
  const out = (list: SendRecord[]) => recentTwin(list, { to: TO, network: 'ethereum', now: NOW, out: (x) => x === s || x.status === 'failed' });
  expect(out([s])).toEqual({ send: s, minutes: 45 });
  expect(twin([s])).toBeNull();
  expect(out([sent(45 * MIN, { status: 'failed' })])).toBeNull();
});
