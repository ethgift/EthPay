/**
 * The register through the app's lock, for 「手数料はお店」 (found on Sepolia, 2026-12-16): the payment screen opened
 * again after the unlock goes on as the same order, so the answer the customer signed for it before the lock is still
 * taken; its QR counts as up from before the lock (the chain's time then), not from the unlock. Another order, or a
 * register closed meanwhile, starts afresh, as before.
 */
import { act, renderHook } from '@testing-library/react-native';
import type { Address, Hex } from 'viem';

import type { Network } from '@/core/chain/networks';
import { executeData, paymentBatch, type Order } from '@/core/sponsored/payment';
import type { SponsoredAnswer } from '@/core/sponsored/qr';
import type { Shop } from '@/core/shop/shop';
import type { TxState } from '@/core/activity/activity';

import { getActivityStore } from '../activityStore';
import { tellLocked, tellOpened } from '../lockSignal';
import { registerOrder } from '../registerOrder';
import { shopSession } from '../shopState';
import { answersRead, useSponsoredSend } from '../sponsoredSend';
import type { TxResult } from '../shopTx';
import type { WatchState } from '@/core/shop/watch';
import { monotonicNow } from '@/core/guard/clock';

const SHOP = '0xddDD2228d250A8928Aa397339EC081f66cb79aC6' as Address;
const CUSTOMER = '0x5626fb8F40340dA3D1747752f6468a46bC475278' as Address;
const TOKEN = '0x7476134e296435782E095EAB8F1eC868c91Fb622' as Address;

jest.mock('../extensionState', () => ({ networkOfChain: () => null }));
jest.mock('../tokenState', () => ({ allTokens: () => [] }));
jest.mock('../protectedStores', () => ({ getShopsStore: jest.fn() }));
jest.mock('@/store/settings', () => ({ useSetting: () => [true, jest.fn()] }));
jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d };
});

/** The chain's time, moved by hand. */
const mockChain = { time: 1_000n };
const mockNoReceipt = async () => {
  throw Object.assign(new Error('Transaction receipt could not be found'), { name: 'TransactionReceiptNotFoundError' });
};
jest.mock('../chainState', () => ({ getClient: () => ({ getBlock: async () => ({ timestamp: mockChain.time }), getTransactionReceipt: mockNoReceipt }) }));
jest.mock('../opinions', () => ({ opinions: () => [], publicOpinions: () => [] }));
jest.mock('../prices', () => ({ pricesNow: async () => ({}) }));
jest.mock('../lostFees', () => ({ lostToday: async () => 0n, recordLost: async () => undefined }));
// The scanner hands the customer's answer to the screen that is up.
const mockScanned: { take: ((r: { answer: SponsoredAnswer }) => void) | null } = { take: null };
jest.mock('../shopChain', () => ({
  useScanned: (_kind: string, take: (r: { answer: SponsoredAnswer }) => void) => {
    mockScanned.take = take;
  },
}));
const mockRun = jest.fn();
jest.mock('../shopTx', () => ({ useShopTx: () => ({ run: (...a: unknown[]) => mockRun(...a) }) }));
// What the register checks of the answer: here only when it counts the order's QR as up from.
const mockPrepare = jest.fn();
jest.mock('@/core/sponsored/submit', () => ({ ...jest.requireActual('@/core/sponsored/submit'), prepareSponsored: (...a: unknown[]) => mockPrepare(...a) }));

const network = { id: 'sepolia', name: 'Sepolia', chain: { id: 11155111 } } as unknown as Network;
const account = { id: 'a1', address: SHOP };
const cap = { currency: 'jpy' as const, value: '1000000000' };
const order = (amount = 615n): Order => ({ chainId: 11155111, token: TOKEN, amount, shop: SHOP });
const shop: Shop = { version: 1, name: 'みせ', chainId: 11155111, token: TOKEN, items: [], locked: true };
let n = 0;
/** One customer's answer: each of its own (a register tells them apart by sender, nonce and deadline). */
const answer = (): SponsoredAnswer => ({ chainId: 11155111, from: CUSTOMER, nonce: 0n, deadline: 2_000n + BigInt(++n), signature: `0x${n.toString(16).padStart(130, '0')}`, cleanup: { keys: [], spenders: [], resetEntryPoint: false } });

const tick = async () => {
  await act(async () => {
    await jest.advanceTimersByTimeAsync(0);
  });
};

/** The payment screen's 「手数料はお店」 order, its QR up; the screen says where it is, as the real one does. */
const screen = async (o = order()) => {
  shopSession.payScreen({ id: 's1', amount: String(o.amount) });
  const hook = await renderHook((p: { o: Order }) => useSponsoredSend(network, account, p.o, cap, true), { initialProps: { o } });
  await tick();
  return hook;
};

/** What the register sends `a` with on this screen: the time its QR counts as up from, or 'mismatch'. */
const sendWith = async (hook: Awaited<ReturnType<typeof screen>>, a: SponsoredAnswer) => {
  mockPrepare.mockClear();
  await act(async () => {
    mockScanned.take?.({ answer: a });
    await jest.advanceTimersByTimeAsync(0);
  });
  const phase = hook.result.current.phase;
  if (phase.kind === 'refused' && phase.reason === 'mismatch') return 'mismatch';
  if (!mockPrepare.mock.calls.length) return `no call: ${JSON.stringify(phase)}`;
  return (mockPrepare.mock.calls[0][4] as { shownAt: bigint }).shownAt;
};

/** The app's lock drops the payment screen while its register is open. */
const lock = async (hook: Awaited<ReturnType<typeof screen>>) => {
  tellLocked();
  await leave(hook);
};
/** The payment screen goes. */
const leave = async (hook: Awaited<ReturnType<typeof screen>>) => {
  shopSession.payScreen(null);
  await act(async () => {
    hook.unmount();
  });
};
const unlock = () => {
  tellOpened();
  shopSession.comeBack();
};

beforeEach(() => {
  jest.useFakeTimers();
  mockChain.time = 1_000n;
  mockPrepare.mockReset();
  // Turned back there, after the check this file is about.
  mockPrepare.mockResolvedValue({ ok: false, reason: 'expired' });
  answersRead.clear();
  shopSession.close();
  tellOpened();
  shopSession.open('s1', shop);
});
afterEach(() => {
  shopSession.close();
  tellOpened();
  jest.useRealTimers();
});

test('the order goes on through the lock: its QR counts from before the lock, and an answer read for it before is still its own', async () => {
  const before = await screen();
  // The customer signed at once; the register read it once before the lock (a send that did not go, say).
  const a = answer();
  expect(await sendWith(before, a)).toBe(1_000n);
  mockChain.time = 1_200n;
  await lock(before);
  unlock();
  const after = await screen();
  expect(await sendWith(after, a)).toBe(1_000n);
  // A new answer for the same order is taken too, from the same time.
  expect(await sendWith(after, answer())).toBe(1_000n);
});

test('after 「つぎの会計へ」 the next screen of the same amount is another order', async () => {
  const before = await screen();
  await lock(before);
  unlock();
  const after = await screen();
  const a = answer();
  expect(await sendWith(after, a)).toBe(1_000n);
  // The next customer, the same amount: a new order, its QR up from now; the earlier answer is not its own.
  mockChain.time = 1_500n;
  shopSession.nextOrder();
  await leave(after);
  const next = await screen();
  expect(await sendWith(next, answer())).toBe(1_500n);
  expect(await sendWith(next, a)).toBe('mismatch');
});

test('another order after the unlock starts afresh', async () => {
  const before = await screen(order(615n));
  const a = answer();
  expect(await sendWith(before, a)).toBe(1_000n);
  await lock(before);
  unlock();
  mockChain.time = 1_300n;
  const other = await screen(order(100n));
  expect(await sendWith(other, answer())).toBe(1_300n);
  expect(await sendWith(other, a)).toBe('mismatch');
});

test('locked twice before the unlock, the order goes on on its own screen (audit A4-L1)', async () => {
  const before = await screen();
  const a = answer();
  expect(await sendWith(before, a)).toBe(1_000n);
  mockChain.time = 1_200n;
  await lock(before);
  tellLocked();
  tellOpened();
  expect(shopSession.comeBack()).toBe('s1');
  expect(shopSession.takePayAgain('s1')).toEqual({ id: 's1', amount: '615' });
  const after = await screen();
  expect(await sendWith(after, a)).toBe(1_000n);
});

test('an order whose screen was opened again and left before it was known, then given up, is not taken up by the next one (audit A4-L1)', async () => {
  const before = await screen();
  const a = answer();
  expect(await sendWith(before, a)).toBe(1_000n);
  await lock(before);
  unlock();
  // Left while 「アドレスを確かめています…」, 「会計をやり直す」, then the next customer pays the same amount.
  shopSession.payScreen({ id: 's1', amount: '615' });
  shopSession.payScreen(null);
  shopSession.clearCart();
  mockChain.time = 1_600n;
  const next = await screen();
  expect(await sendWith(next, a)).toBe('mismatch');
  expect(await sendWith(next, answer())).toBe(1_600n);
});

test('a register closed after the lock forgets the order', async () => {
  const before = await screen();
  const a = answer();
  expect(await sendWith(before, a)).toBe(1_000n);
  await lock(before);
  shopSession.close();
  tellOpened();
  shopSession.open('s1', shop);
  mockChain.time = 1_400n;
  const after = await screen();
  expect(await sendWith(after, answer())).toBe(1_400n);
  expect(await sendWith(after, a)).toBe('mismatch');
});

test('a payment screen left with 「戻る」 and put up again goes on as the same order (audit A4 C252)', async () => {
  const before = await screen();
  const a = answer();
  expect(await sendWith(before, a)).toBe(1_000n);
  await leave(before);
  mockChain.time = 1_100n;
  const after = await screen();
  expect(await sendWith(after, answer())).toBe(1_000n);
  expect(await sendWith(after, a)).toBe(1_000n);
});

describe('what was sent for the order (audit A4 C275, C286)', () => {
  const HASH = `0x${'c'.repeat(64)}` as Hex;
  const prepared = { ok: true, prepared: { tx: { from: SHOP, to: CUSTOMER, value: 0n, data: '0x34fcd5be' }, batch: {}, digest: '0x', sendBy: { boot: 'another', ms: 0 } } };
  /** Where the list of transactions has it. */
  const listed = (state: TxState) =>
    getActivityStore().update(() => [{ id: 'r1', network: 'sepolia', from: SHOP, fn: 'お店', site: null, at: 1, state, nonce: 1, hashes: [HASH], kind: 'shop' }]);
  type Signed = (record: string, hash: Hex) => void;
  /** Signed and written down, as the real one does before it goes, with this outcome. */
  const sends = (result: TxResult) =>
    mockRun.mockImplementation(async (_tx: unknown, _ask: unknown, _on: unknown, _proof: unknown, signed: Signed) => {
      signed('r1', HASH);
      listed('sent');
      return result;
    });
  const read = async (hook: Awaited<ReturnType<typeof screen>>, a: SponsoredAnswer) => {
    await act(async () => {
      mockScanned.take?.({ answer: a });
      await jest.advanceTimersByTimeAsync(0);
    });
    return hook.result.current.phase;
  };
  const SLOW: TxResult = { ok: false, reason: 'slow', hash: HASH };

  beforeEach(() => {
    getActivityStore().update(() => []);
    mockRun.mockReset();
    mockPrepare.mockResolvedValue(prepared);
  });

  it('is still said to be on its way after the lock and after 「戻る」', async () => {
    sends(SLOW);
    const before = await screen();
    expect(await read(before, answer())).toEqual({ kind: 'slow', hash: HASH });
    await lock(before);
    unlock();
    const after = await screen();
    expect(after.result.current).toMatchObject({ phase: { kind: 'slow' }, arriving: true });
    await leave(after);
    expect((await screen()).result.current.phase.kind).toBe('slow');
  });

  it('the lock comes while it is being sent: what came of it is shown after the unlock', async () => {
    let done: (r: TxResult) => void = () => {};
    mockRun.mockImplementation((_t: unknown, _a: unknown, _o: unknown, _p: unknown, signed: Signed) => {
      signed('r1', HASH);
      listed('sent');
      return new Promise((ok) => (done = ok));
    });
    const before = await screen();
    expect((await read(before, answer())).kind).toBe('sending');
    await lock(before);
    unlock();
    const after = await screen();
    expect(after.result.current.phase.kind).toBe('sending');
    await act(async () => done(SLOW));
    expect(after.result.current.phase).toEqual({ kind: 'slow', hash: HASH });
  });

  it('the same answer read again goes on with the same transaction, without being checked anew', async () => {
    sends(SLOW);
    const hook = await screen();
    const a = answer();
    await read(hook, a);
    // An RPC that counts what waits would say now that it does not go through.
    mockPrepare.mockClear();
    mockPrepare.mockResolvedValue({ ok: false, reason: 'refused' });
    expect(await read(hook, a)).toEqual({ kind: 'slow', hash: HASH });
    expect(mockPrepare).not.toHaveBeenCalled();
    expect(mockRun).toHaveBeenCalledTimes(2);
    expect(mockRun.mock.calls[1][0]).toBe(mockRun.mock.calls[0][0]);
  });

  it.each<[string, TxResult]>([
    ['the fee of now turned down', { ok: false, reason: 'cancelled' }],
    ['no fee could be worked out', { ok: false, reason: 'fee' }],
    ['not sent', { ok: false, reason: 'send' }],
    ['busy', { ok: false, reason: 'busy' }],
  ])('%s while the first may still arrive: nobody is told to pay another way', async (_, result) => {
    sends(SLOW);
    const hook = await screen();
    const a = answer();
    await read(hook, a);
    mockRun.mockResolvedValue(result);
    expect(await read(hook, a)).toEqual({ kind: 'earlier' });
  });

  it('another answer while one is out is not sent, and not used up; once the first can arrive no more, it is taken', async () => {
    sends(SLOW);
    const hook = await screen();
    await read(hook, answer());
    const b = answer();
    expect(await read(hook, b)).toEqual({ kind: 'earlier' });
    expect(mockRun).toHaveBeenCalledTimes(1);
    // Turned back in its block, as the list says.
    listed('failed');
    expect(await read(hook, b)).toMatchObject({ kind: 'slow' });
    expect(mockRun).toHaveBeenCalledTimes(2);
  });

  describe('the money has come another way (audit A4 J24)', () => {
    const HAVE = { start: 1n, scanned: 1n, candidates: [], refused: [], confirmations: null, gone: false, others: [], found: null } as WatchState;
    const CONFIRMING: WatchState = { ...HAVE, confirmations: { have: 1, need: 2 } };
    const FOUND: WatchState = { ...HAVE, found: { hash: `0x${'d'.repeat(64)}`, payer: CUSTOMER, block: 1n, amount: 615n } };
    const sees = (state: WatchState) => registerOrder.update(registerOrder.get()!.id, { watch: { state, misses: 0, noCoin: false, single: false } });

    it.each([
      ['is being confirmed', CONFIRMING],
      ['was found while the scanner was up', FOUND],
    ])('it %s: the answer is let go, without a word', async (_, state) => {
      const hook = await screen();
      await act(async () => sees(state));
      mockPrepare.mockClear();
      expect(await read(hook, answer())).toEqual({ kind: 'idle' });
      expect(mockPrepare).not.toHaveBeenCalled();
      expect(mockRun).not.toHaveBeenCalled();
    });

    it('it comes while the answer is being checked: nothing is sent', async () => {
      const hook = await screen();
      mockPrepare.mockImplementation(async () => (sees(CONFIRMING), prepared));
      expect(await read(hook, answer())).toEqual({ kind: 'idle' });
      expect(mockRun).not.toHaveBeenCalled();
    });

    it('it comes while the fee is asked about: told so right before signing, and nothing is said to have failed', async () => {
      const hook = await screen();
      mockRun.mockImplementation(async (...a: unknown[]) => {
        const go = a[5] as () => boolean;
        expect(go()).toBe(true);
        sees(CONFIRMING);
        expect(go()).toBe(false);
        return { ok: false, reason: 'cancelled' };
      });
      expect(await read(hook, answer())).toEqual({ kind: 'idle' });
    });

    it('the order was given up while its answer was being checked: it is not sent for it any more', async () => {
      const hook = await screen();
      mockPrepare.mockImplementation(async () => (shopSession.clearCart(), prepared));
      await read(hook, answer());
      expect(mockRun).not.toHaveBeenCalled();
    });
  });

  describe('the customer’s signature runs out while the register is asked about the fee (audit A4 C363)', () => {
    /** Prepared with a minute more to be signed in. */
    const forAMinute = async () => ({ ok: true, prepared: { ...prepared.prepared, sendBy: { ...monotonicNow(), ms: monotonicNow().ms + 60_000 } } });
    /** The question is answered with yes after `s` seconds. */
    const answeredAfter = (s: number) => async (...a: unknown[]) => {
      await jest.advanceTimersByTimeAsync(s * 1000);
      return (a[5] as () => boolean)() ? SLOW : { ok: false, reason: 'cancelled' };
    };

    it.each<[number, object]>([
      [59, { kind: 'slow', hash: HASH }],
      [61, { kind: 'refused', reason: 'expired' }],
    ])('answered after %s seconds', async (s, phase) => {
      const hook = await screen();
      mockPrepare.mockImplementation(forAMinute);
      mockRun.mockImplementation(answeredAfter(s));
      expect(await read(hook, answer())).toEqual(phase);
    });

    it('turned down after that: said as turned down', async () => {
      const hook = await screen();
      mockPrepare.mockImplementation(forAMinute);
      mockRun.mockImplementation(async () => (await jest.advanceTimersByTimeAsync(61_000), { ok: false, reason: 'cancelled' }));
      expect(await read(hook, answer())).toEqual({ kind: 'failed', reason: 'cancelled' });
    });

    it('for the answer that is out already, it is waited for: nothing says that it ran out', async () => {
      sends(SLOW);
      const hook = await screen();
      mockPrepare.mockImplementation(forAMinute);
      const a = answer();
      await read(hook, a);
      mockRun.mockImplementation(answeredAfter(61));
      expect(await read(hook, a)).toEqual({ kind: 'earlier' });
    });
  });

  describe('on a new order, the same customer again (audit A4 J23)', () => {
    const OTHER = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
    /** CUSTOMER's payment of 615 is out; then the clerk made another order of it. */
    const outBefore = async () => {
      sends(SLOW);
      const first = await screen();
      const a = answer();
      await read(first, a);
      const call = { to: CUSTOMER, value: '0', data: executeData(paymentBatch({ account: CUSTOMER, order: { ...order(), chainId: 1 }, seq: 0n, deadline: 1n }), `0x${'ab'.repeat(65)}`) };
      getActivityStore().update((l) => l.map((r) => ({ ...r, at: Date.now(), call })));
      mockRun.mockClear();
      await leave(first);
      return a;
    };

    it.each<[string, () => Promise<Awaited<ReturnType<typeof screen>>>]>([
      ['another amount', () => screen(order(1215n))],
      ['the same amount made anew', async () => (shopSession.clearCart(), shopSession.payScreen(null), screen())],
      ['the register closed and opened', async () => (shopSession.close(), shopSession.open('s1', shop), screen())],
    ])('%s: nothing is sent, and nobody is told to pay again, until the first is settled', async (_, next) => {
      const a = await outBefore();
      const hook = await next();
      expect(hook.result.current.phase).toEqual({ kind: 'idle' });
      const b = answer();
      expect(await read(hook, b)).toEqual({ kind: 'earlier', payer: CUSTOMER });
      // The first answer too, still on the customer's phone: not 「この会計の署名ではありません」, which has them sign anew.
      expect(await read(hook, a)).toEqual({ kind: 'earlier', payer: CUSTOMER });
      expect(mockRun).not.toHaveBeenCalled();
      // Turned back: it can come no more. The answer was not used up.
      listed('failed');
      sends(SLOW);
      expect((await read(hook, b)).kind).toBe('slow');
    });

    it('once the first has come, the answer is taken', async () => {
      await outBefore();
      const hook = await screen(order(1215n));
      const b = answer();
      await read(hook, b);
      listed('done');
      sends(SLOW);
      expect((await read(hook, b)).kind).toBe('slow');
    });

    it('another customer is not kept waiting, and hears the true reason', async () => {
      await outBefore();
      const hook = await screen(order(1215n));
      mockPrepare.mockResolvedValueOnce({ ok: false, reason: 'refused' });
      const b = { ...answer(), from: OTHER };
      expect(await read(hook, b)).toEqual({ kind: 'refused', reason: 'refused' });
      expect((await read(hook, b)).kind).toBe('slow');
      expect(mockRun).toHaveBeenCalledTimes(1);
    });
  });

  it('once the customer’s signature has run out, the usual words are back, but only when the chain was read since (audit A4 J25)', async () => {
    /** The watch's look, as shopState writes it: `at`, when the chain last answered. */
    const looked = (at: number, misses: number) =>
      act(async () => registerOrder.update(registerOrder.get()!.id, { watch: { state: null, misses, noCoin: false, single: false, read: at } }));
    sends(SLOW);
    const hook = await screen();
    await looked(monotonicNow().ms, 0);
    const lastRead = monotonicNow().ms;
    await read(hook, answer());
    await act(async () => {
      await jest.advanceTimersByTimeAsync(721_000);
    });
    await looked(lastRead, 180);
    expect(hook.result.current).toMatchObject({ phase: { kind: 'slow' }, arriving: true });
    await looked(monotonicNow().ms, 0);
    expect(hook.result.current).toMatchObject({ phase: { kind: 'refused', reason: 'expired' }, arriving: false });
  });

  it('turned back, or gone through without the money: said, as nothing can arrive any more', async () => {
    sends({ ok: false, reason: 'reverted', hash: HASH });
    const hook = await screen();
    expect(await read(hook, answer())).toEqual({ kind: 'failed', reason: 'reverted' });
    sends({ ok: true, hash: HASH, logs: [], blockNumber: 1n });
    expect(await read(hook, answer())).toEqual({ kind: 'no-money', hash: HASH });
    expect(hook.result.current.arriving).toBe(false);
  });

  it('no answer to the sending is not a failure: it may be out (C286)', async () => {
    sends({ ok: false, reason: 'unknown', hash: HASH });
    const hook = await screen();
    expect(await read(hook, answer())).toEqual({ kind: 'unknown', hash: HASH });
  });

  it('nothing sent: what is wrong is said as before, with the ordinary QR as the way out', async () => {
    mockPrepare.mockResolvedValue({ ok: false, reason: 'refused' });
    const hook = await screen();
    expect(await read(hook, answer())).toEqual({ kind: 'refused', reason: 'refused' });
    expect(hook.result.current.arriving).toBe(false);
  });

  it('another send is still being signed, and nothing of this order is out: said, never dropped without a word (audit A4 J50)', async () => {
    mockRun.mockResolvedValue({ ok: false, reason: 'busy' });
    const hook = await screen();
    const a = answer();
    expect(await read(hook, a)).toEqual({ kind: 'failed', reason: 'send' });
    // Read again, it goes.
    sends(SLOW);
    expect((await read(hook, a)).kind).toBe('slow');
  });

  it('before the watch for the money has begun nothing is sent, and the answer is not used up (audit A4 J17)', async () => {
    sends(SLOW);
    shopSession.payScreen({ id: 's1', amount: '615' });
    const hook = await renderHook((p: { o: Order; ready: boolean }) => useSponsoredSend(network, account, p.o, cap, true, p.ready), { initialProps: { o: order(), ready: false } });
    await tick();
    const a = answer();
    await act(async () => mockScanned.take?.({ answer: a }));
    expect(hook.result.current.phase).toEqual({ kind: 'refused', reason: 'offline' });
    expect(mockRun).not.toHaveBeenCalled();
    await hook.rerender({ o: order(), ready: true });
    await act(async () => {
      mockScanned.take?.({ answer: a });
      await jest.advanceTimersByTimeAsync(0);
    });
    expect(hook.result.current.phase.kind).toBe('slow');
  });
});
