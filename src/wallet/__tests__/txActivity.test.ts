import { parseTransaction, type Address, type Hex } from 'viem';

import type { FeeQuote, TxRequest } from '@/core/chain/fees';
import { monotonicNow, setClockSource } from '@/core/guard/clock';

import { bumpFee, stateLabel, type TxRecord } from '@/core/activity/activity';
import { NETWORKS, setCustomNetworks } from '@/core/chain/networks';

import { cancelWaiting, checkAll, getActivityStore, keptCall, NotSent, onTxEnded, quoteReplacement, replacementNow, replaceTx, resetTxActivity, sendNow, setTxSigner, submitTx } from '../txActivity';
import { grant } from '@/wallet/authGate';

// A key made up for the tests (the number one), and its address.
const KEY = `0x${'0'.repeat(63)}1` as Hex;
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const OTHER = '0x00000000000000000000000000000000000000bb' as Address;

type Receipt = { status: 'success' | 'reverted' };
const mockChain = {
  pending: 5,
  latest: 5,
  sent: [] as Hex[],
  receipts: new Map<string, Receipt>(),
  /** What every RPC answers to a sending: taken (false), or this error. */
  failSend: false as false | string,
  price: { maxFeePerGas: 100n, maxPriorityFeePerGas: 10n },
};
const mockClient = {
  chain: { id: 1 },
  getTransactionCount: jest.fn(async ({ blockTag }: { blockTag: string }) => (blockTag === 'pending' ? mockChain.pending : mockChain.latest)),
  sendRawTransaction: jest.fn(async ({ serializedTransaction }: { serializedTransaction: Hex }) => {
    if (mockChain.failSend) throw new Error(mockChain.failSend);
    mockChain.sent.push(serializedTransaction);
    return '0x' as Hex;
  }),
  getTransactionReceipt: jest.fn(async ({ hash }: { hash: Hex }) => {
    const r = mockChain.receipts.get(hash);
    // As viem says that the chain has none (any other error is "could not be asked", audit A4-I127).
    if (!r) throw Object.assign(new Error('not found'), { name: 'TransactionReceiptNotFoundError' });
    return r;
  }),
  estimateFeesPerGas: jest.fn(async () => mockChain.price),
  // What a waiting one is priced with when its turn comes (guardedQuote, audit M12): no fee history here, so the
  // latest block's base fee and the suggested tip.
  getFeeHistory: jest.fn(async () => {
    throw new Error('method eth_feeHistory not here');
  }),
  estimateMaxPriorityFeePerGas: jest.fn(async () => mockChain.price.maxPriorityFeePerGas),
  getBlock: jest.fn(async () => ({ baseFeePerGas: 50n })),
  estimateGas: jest.fn(async () => 40_000n),
};
// The public endpoints see what the usual one sees: asked again after a "turned back" (audit H3; outcome.test covers the
// rest), for the counts, and before a strike (audit A2-L42; nonceCounts.regression.test covers the rest).
jest.mock('../opinions', () => ({ publicOpinions: () => [mockClient], opinions: () => [] }));
const mockHistory = { value: [] as unknown[] };
jest.mock('../chainState', () => ({
  getClient: () => mockClient,
  getHistoryStore: () => ({ get: () => mockHistory.value, update: (fn: (l: unknown[]) => unknown[]) => (mockHistory.value = fn(mockHistory.value)) }),
}));
jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  let d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d, __fresh: () => (d = memoryDriver()) };
});
// The integrity key, made up for the tests: the HMAC of a sent call (audit L30).
jest.mock('../protectedStores', () => {
  const { valueMac, valueMacHolds } = jest.requireActual('@/core/integrity/signed');
  const key = new Uint8Array(32).fill(7);
  return { macOf: (l: string, v: unknown) => valueMac(key, l, v), macHolds: (l: string, v: unknown, m: unknown) => valueMacHolds(key, l, v, m) };
});
const mockRecordSent = jest.fn();
jest.mock('../requestFlow', () => ({
  recordSent: (...a: unknown[]) => mockRecordSent(...a),
  signForNonce: (...a: unknown[]) => jest.requireActual('../requestFlow').signForNonce(...a),
  // What a waiting one reserves of the 24-hour amount is m11.regression.test's (a contract call reserves nothing).
  spendRows: () => [],
}));

const signer = { withSigningKey: <T,>(_id: string, fn: (key: Hex) => Promise<T>) => fn(KEY), accountIdOf: (a: Address) => (a === ME ? 'acc' : undefined) };
const fee: FeeQuote = { gas: 60_000n, maxFeePerGas: 80n, maxPriorityFeePerGas: 8n, maxFee: 60_000n * 80n, likelyFee: 60_000n * 58n };
const call = (data: Hex = '0xa694fc3a'): TxRequest => ({ from: ME, to: OTHER, value: 0n, data });
const submit = (data?: Hex) => submitTx({ from: ME, networkId: 'ethereum', tx: call(data), fee, decoded: { kind: 'contract-call', to: OTHER, value: 0n, selector: '0xa694fc3a' }, site: 'example.org' });
const list = () => getActivityStore().get();
/** Lets what was started run to its end. */
const settle = async () => {
  for (let i = 0; i < 20; i++) await Promise.resolve();
  await new Promise<void>((r) => setImmediate(() => r()));
  for (let i = 0; i < 20; i++) await Promise.resolve();
};

describe('txActivity: one transaction out at a time', () => {
  beforeEach(() => {
    resetTxActivity();
    jest.requireMock('../appDriver').__fresh();
    jest.clearAllMocks();
    Object.assign(mockChain, { pending: 5, latest: 5, sent: [], failSend: false, price: { maxFeePerGas: 100n, maxPriorityFeePerGas: 10n } });
    mockHistory.value = [];
    mockChain.receipts.clear();
    setTxSigner(signer);
  });

  it('sends the first at once with the fee that was approved, and holds the second until the first is in a block', async () => {
    const a = submit();
    const b = submit('0x4e71d92d');
    expect(a.waits).toBe(false);
    expect(b.waits).toBe(true);
    const hashA = await a.sent;
    await settle();
    expect(mockChain.sent).toHaveLength(1);
    expect(list().find((x) => x.id === a.id)).toMatchObject({ state: 'sent', nonce: 5, hashes: [hashA], fn: 'stake', site: 'example.org', fee: { gas: '60000', maxFeePerGas: '80', maxPriorityFeePerGas: '8' } });
    expect(list().find((x) => x.id === b.id)).toMatchObject({ state: 'waiting', hashes: [] });
    expect(mockRecordSent).toHaveBeenCalledTimes(1);

    // Still not in a block: a look changes nothing.
    await checkAll();
    await settle();
    expect(mockChain.sent).toHaveLength(1);

    // In a block: the second goes, with the number that is now free and the fee of this moment (guarded: base fee 50
    // with 1.2× headroom, and the tip of 10).
    mockChain.receipts.set(hashA, { status: 'success' });
    mockChain.pending = mockChain.latest = 6;
    await checkAll();
    const hashB = await b.sent;
    await settle();
    expect(mockChain.sent).toHaveLength(2);
    expect(list().find((x) => x.id === a.id)).toMatchObject({ state: 'done', mined: hashA });
    expect(list().find((x) => x.id === a.id)?.call).toBeUndefined();
    expect(list().find((x) => x.id === b.id)).toMatchObject({ state: 'sent', nonce: 6, hashes: [hashB], fee: { gas: '48000', maxFeePerGas: '70', maxPriorityFeePerGas: '10' } });
  });

  it('marks one that came to nothing in its block as failed', async () => {
    const a = submit();
    const hash = await a.sent;
    mockChain.receipts.set(hash, { status: 'reverted' });
    await checkAll();
    expect(list()[0]).toMatchObject({ state: 'failed', mined: hash });
  });

  describe('A4-J175, A4-J194, A4-J196: a fee worked out long before the yes (a sheet left open) is looked at again', () => {
    let clock = { boot: 'b', ms: 0 };
    beforeEach(() => {
      clock = { boot: 'b', ms: 1_000_000 };
      setClockSource({ wall: () => Date.now(), mono: () => clock });
    });
    afterEach(() => setClockSource(null));
    const shown = (ago: number, reconfirm?: () => Promise<boolean>, boot = 'b', more: Partial<Parameters<typeof submitTx>[0]> = {}) =>
      submitTx({ from: ME, networkId: 'ethereum', tx: call(), fee, ...more, quotedAt: { boot, ms: clock.ms - ago }, decoded: undefined, site: 'example.org', reconfirm });
    const AS_SHOWN = { gas: '60000', maxFeePerGas: '80', maxPriorityFeePerGas: '8' };
    const market = (base: bigint) => mockClient.getBlock.mockResolvedValue({ baseFeePerGas: base });
    afterEach(() => market(50n));

    it('a minute at most: what was shown is signed, and nothing is asked again', async () => {
      await shown(60_000).sent;
      expect(list()[0].fee).toMatchObject({ gas: '60000', maxFeePerGas: '80' });
      expect(mockClient.estimateGas).not.toHaveBeenCalled();
    });

    it.each([
      ['older', 60_001, 'b'],
      ['from before the phone was started again', 1, 'another'],
    ])('%s, and still enough: what was shown is signed, and nothing asked', async (_name, ago, boot) => {
      const ask = jest.fn(async () => false);
      const a = shown(ago, ask, boot);
      // Nothing is before it: the page is not told that it waits.
      expect(a.waits).toBe(false);
      await a.sent;
      expect(list()[0]).toMatchObject({ state: 'sent', fee: AS_SHOWN });
      expect(mockClient.estimateGas).toHaveBeenCalled();
      expect(ask).not.toHaveBeenCalled();
    });

    it('no longer enough for one more block: the fee of now, without a question while it is near what was shown', async () => {
      market(70n);
      const ask = jest.fn(async () => false);
      await shown(60_001, ask).sent;
      expect(list()[0]).toMatchObject({ state: 'sent', fee: { gas: '48000', maxFeePerGas: '94', maxPriorityFeePerGas: '10' } });
      expect(ask).not.toHaveBeenCalled();
    });

    it('A4-J194: all the balance but the fee shown, the price a tenth up: it goes', async () => {
      mockClient.estimateGas.mockResolvedValue(21_000n);
      try {
        const cap = { gas: 21_000n, maxFeePerGas: 70n, maxPriorityFeePerGas: 10n, maxFee: 21_000n * 70n, likelyFee: 21_000n * 60n };
        market(53n);
        const held = 10n ** 9n;
        await shown(61_000, undefined, 'b', { tx: { from: ME, to: OTHER, value: held - cap.maxFee }, fee: cap }).sent;
        const sent = parseTransaction(mockChain.sent[0]);
        expect((sent.value ?? 0n) + sent.gas! * sent.maxFeePerGas!).toBe(held);
      } finally {
        mockClient.estimateGas.mockResolvedValue(40_000n);
      }
    });

    it('A4-J194: a higher ratio leaves room for a price far up: no question, and no more than was shown', async () => {
      market(65n);
      const ask = jest.fn(async () => false);
      const twice = { gas: 48_000n, maxFeePerGas: 140n, maxPriorityFeePerGas: 20n, maxFee: 48_000n * 140n, likelyFee: 48_000n * 70n };
      await shown(61_000, ask, 'b', { fee: twice, ratio: 2 }).sent;
      expect(ask).not.toHaveBeenCalled();
      expect(list()[0].fee).toMatchObject({ maxFeePerGas: '140', maxPriorityFeePerGas: '20' });
    });

    it('A4-J196: the question itself left open while the price goes on rising: asked once more, with the fee of then', async () => {
      market(500n);
      const asked: bigint[] = [];
      const ask = jest.fn(async (p?: { now: FeeQuote }) => {
        asked.push(p!.now.maxFeePerGas);
        if (asked.length === 1) {
          clock = { boot: 'b', ms: clock.ms + 10 * 60_000 };
          market(2_000n);
        }
        return true;
      });
      await shown(5 * 60_000, ask as never).sent;
      expect(asked).toEqual([610n, 2_410n]);
      expect(list()[0]).toMatchObject({ state: 'sent', fee: { maxFeePerGas: '2410' } });
    });

    it('A4-J196: the same with the price as it was: the yes is enough, and the fee it was given to is signed', async () => {
      market(500n);
      const ask = jest.fn(async () => {
        clock = { boot: 'b', ms: clock.ms + 10 * 60_000 };
        return true;
      });
      await shown(5 * 60_000, ask).sent;
      expect(ask).toHaveBeenCalledTimes(1);
      expect(list()[0]).toMatchObject({ state: 'sent', fee: { maxFeePerGas: '610' } });
    });

    it('past what was shown: asked first; a no sends nothing', async () => {
      mockClient.getBlock.mockResolvedValue({ baseFeePerGas: 500n });
      try {
        const [no, yes] = [jest.fn(async () => false), jest.fn(async () => true)];
        await expect(shown(5 * 60_000, no).sent).rejects.toMatchObject({ reason: 'cancelled' });
        expect(no).toHaveBeenCalledTimes(1);
        expect(mockChain.sent).toHaveLength(0);
        await shown(5 * 60_000, yes).sent;
        expect(yes).toHaveBeenCalledTimes(1);
        expect(list()[0]).toMatchObject({ state: 'sent', fee: { maxFeePerGas: '610' } });
      } finally {
        mockClient.getBlock.mockResolvedValue({ baseFeePerGas: 50n });
      }
    });
  });

  it('takes a waiting one back without sending anything, and tells the page it was refused', async () => {
    const a = submit();
    const b = submit();
    await a.sent;
    const refused = b.sent.catch((e) => e);
    expect(cancelWaiting(b.id)).toBe(true);
    expect(await refused).toMatchObject({ reason: 'cancelled' });
    expect((await refused) instanceof NotSent).toBe(true);
    expect(list().find((x) => x.id === b.id)).toMatchObject({ state: 'cancelled', hashes: [] });
    // One that is out cannot be taken back this way.
    expect(cancelWaiting(a.id)).toBe(false);
    mockChain.receipts.set((await a.sent) as Hex, { status: 'success' });
    await checkAll();
    await settle();
    expect(mockChain.sent).toHaveLength(1);
  });

  it('waits while the wallet is locked, and goes when it is open again', async () => {
    setTxSigner(null);
    const a = submit();
    await settle();
    expect(mockChain.sent).toHaveLength(0);
    expect(list()[0].state).toBe('waiting');
    setTxSigner(signer);
    await a.sent;
    expect(list()[0].state).toBe('sent');
  });

  it('gives up one that every RPC turned away, tells the page, and lets the next have its turn', async () => {
    mockChain.failSend = 'insufficient funds for gas * price + value';
    const a = submit();
    const b = submit();
    const why = await a.sent.catch((e) => e);
    expect(why).toMatchObject({ reason: 'failed' });
    mockChain.failSend = false;
    await settle();
    await b.sent;
    expect(list().find((x) => x.id === a.id)).toMatchObject({ state: 'lost', hashes: [] });
    expect(list().find((x) => x.id === a.id)).not.toHaveProperty('raws');
    expect(list().find((x) => x.id === b.id)?.state).toBe('sent');
    // Its number was never used: the next one takes it (no gap for everything after to wait behind).
    expect(list().find((x) => x.id === b.id)?.nonce).toBe(5);
  });

  it('an answer that is lost on the way is not "could not be sent": the page gets the hash, and it stays out (audit M10)', async () => {
    mockChain.failSend = 'HTTP request failed. Details: fetch failed';
    const a = submit();
    const hash = await a.sent;
    expect(list()[0]).toMatchObject({ id: a.id, state: 'sent', nonce: 5, hashes: [hash], delivery: 'unknown', kind: 'site' });
    expect(Object.keys(list()[0].raws ?? {})).toEqual([hash]);
    expect(mockRecordSent).toHaveBeenCalledTimes(1);
    // The next site's waits behind it; it is in a block after all.
    const b = submit('0x4e71d92d');
    expect(b.waits).toBe(true);
    mockChain.failSend = false;
    mockChain.receipts.set(hash, { status: 'success' });
    mockChain.pending = mockChain.latest = 6;
    await checkAll();
    await b.sent;
    expect(list().find((x) => x.id === a.id)?.state).toBe('done');
  });

  it('tells its listeners when one ends by itself, once, and not when the owner takes a waiting one back', async () => {
    const ended: string[] = [];
    const off = onTxEnded((r) => ended.push(`${r.fn} ${r.state}`));
    const a = submit();
    const b = submit('0x4e71d92d');
    b.sent.catch(() => {});
    const hashA = await a.sent;
    await settle();
    expect(ended).toEqual([]);
    // Taken back by the owner, here and now: nothing to tell.
    expect(cancelWaiting(b.id)).toBe(true);
    expect(ended).toEqual([]);
    mockChain.receipts.set(hashA, { status: 'success' });
    await checkAll();
    await checkAll();
    expect(ended).toEqual(['stake done']);
    // One that could not be sent is told of too.
    mockChain.failSend = 'insufficient funds for gas * price + value';
    const c = submit();
    await expect(c.sent).rejects.toBeInstanceOf(NotSent);
    expect(ended).toEqual(['stake done', 'stake lost']);
    off();
    mockChain.failSend = false;
    const d = submit();
    const hashD = await d.sent;
    mockChain.receipts.set(hashD, { status: 'reverted' });
    await checkAll();
    expect(list().find((x) => x.id === d.id)?.state).toBe('failed');
    expect(ended).toHaveLength(2);
  });

  it("holds a site's transaction behind a send the app made itself", async () => {
    await sendNow({ signer, accountId: 'acc', from: ME, networkId: 'ethereum', tx: { from: ME, to: OTHER, value: 1n }, fee, fn: '送金', site: null, kind: 'send' });
    expect(list()[0]).toMatchObject({ state: 'sent', site: null, fn: '送金', nonce: 5, kind: 'send', delivery: 'accepted' });
    const a = submit();
    expect(a.waits).toBe(true);
    await settle();
    expect(mockChain.sent).toHaveLength(1);
  });
});

describe('txActivity: one that is out', () => {
  beforeEach(() => {
    resetTxActivity();
    jest.requireMock('../appDriver').__fresh();
    jest.clearAllMocks();
    Object.assign(mockChain, { pending: 5, latest: 5, sent: [], failSend: false, price: { maxFeePerGas: 100n, maxPriorityFeePerGas: 10n } });
    mockHistory.value = [];
    mockChain.receipts.clear();
    setTxSigner(signer);
  });

  it('is sent again for the same number with a higher fee, and either of the two may get in', async () => {
    const a = submit();
    const first = await a.sent;
    const price = await quoteReplacement(a.id, 'faster');
    expect(price).toMatchObject({ gas: 60_000n, maxFeePerGas: 100n, maxPriorityFeePerGas: 10n, maxFee: 6_000_000n });
    grant('tx.faster');
    expect(await replaceTx(a.id, 'faster', price!)).toBe('ok');
    const r = list()[0];
    expect(r.state).toBe('sent');
    expect(r.nonce).toBe(5);
    expect(r.hashes).toHaveLength(2);
    expect(r.hashes[0]).toBe(first);
    expect(r.fee).toEqual({ gas: '60000', maxFeePerGas: '100', maxPriorityFeePerGas: '10' });
    // The first one got in after all.
    mockChain.receipts.set(first, { status: 'success' });
    await checkAll();
    expect(list()[0]).toMatchObject({ state: 'done', mined: first });
  });

  // Audit A4-J212: the card, or the PIN behind 「手数料を上げて速くする」, left open for minutes.
  describe('a price that got old (audit A4-J212)', () => {
    const old = () => {
      const now = monotonicNow();
      return { boot: now.boot, ms: now.ms - 61_000 };
    };
    /** A base fee of `base`, as viem has it: 1.2 times that and the tip. */
    const market = (base: bigint, tip = 10n) => ({ maxFeePerGas: (base * 12n) / 10n + tip, maxPriorityFeePerGas: tip });
    const shownAt = async (base: bigint) => {
      const a = submit();
      await a.sent;
      mockChain.price = market(base);
      return { id: a.id, shown: (await quoteReplacement(a.id, 'cancel'))! };
    };

    it('still enough for the next block: it goes as it was shown', async () => {
      const { id, shown } = await shownAt(1000n);
      mockChain.price = market(1060n);
      expect(await replacementNow(id, 'cancel', shown)).toBe(shown);
      expect(await replaceTx(id, 'cancel', shown, old())).toBe('ok');
      expect(list()[0].fee).toMatchObject({ maxFeePerGas: '1210' });
    });

    // Audit A4-J229: the tip has to be an eighth above the first one's (8, so 9), and is then above the network's.
    it.each([
      ['a base fee that rose past the first one, and no tip', 100n, 0n],
      ['the same, and a small tip', 85n, 1n],
      ['no base fee at all', 0n, 0n],
      ['a tip as ever', 120n, 10n],
      ['a tip that rose', 1000n, 50n],
    ])('a price just quoted is enough while the market stands still: %s', async (_, base, tip) => {
      const a = submit();
      await a.sent;
      mockChain.price = market(base, tip);
      for (const kind of ['cancel', 'faster'] as const) {
        const shown = (await quoteReplacement(a.id, kind))!;
        expect(await replacementNow(a.id, kind, shown)).toBe(shown);
      }
      const shown = (await quoteReplacement(a.id, 'cancel'))!;
      expect(await replaceTx(a.id, 'cancel', shown, old())).toBe('ok');
    });

    it.each(['cancel', 'faster'] as const)('no longer enough (%s): nothing is signed, and the new one is given', async (kind) => {
      const { id } = await shownAt(1000n);
      const shown = (await quoteReplacement(id, kind))!;
      mockChain.price = market(2000n);
      const sent = mockChain.sent.length;
      expect(await replacementNow(id, kind, shown)).toMatchObject({ maxFeePerGas: 2410n });
      if (kind === 'faster') grant('tx.faster');
      expect(await replaceTx(id, kind, shown, old())).toBe('moved');
      expect(mockChain.sent).toHaveLength(sent);
      expect(list()[0].hashes).toHaveLength(1);
      // The leave the PIN gave went with it.
      if (kind === 'faster') await expect(replaceTx(id, kind, shown)).rejects.toThrow();
    });

    it('nor one that cannot take the place of what is out by now', async () => {
      const { id, shown } = await shownAt(1000n);
      expect(await replaceTx(id, 'cancel', shown)).toBe('ok');
      expect(await replaceTx(id, 'cancel', shown, old())).toBe('moved');
    });

    it('nothing answers: nothing is signed', async () => {
      const { id, shown } = await shownAt(1000n);
      mockClient.estimateFeesPerGas.mockRejectedValueOnce(new Error('timeout'));
      expect(await replaceTx(id, 'cancel', shown, old())).toBe('failed');
      expect(list()[0].hashes).toHaveLength(1);
    });
  });

  it('is cancelled by a transfer of nothing for its number, and counts as cancelled when that gets in', async () => {
    const a = submit();
    await a.sent;
    const price = await quoteReplacement(a.id, 'cancel');
    expect(price?.gas).toBe(21_000n);
    expect(await replaceTx(a.id, 'cancel', price!)).toBe('ok');
    const r = list()[0];
    expect(r.cancelHash).toBe(r.hashes[1]);
    // While a cancel is out, the call it stops is not sent again.
    grant('tx.faster');
    expect(await replaceTx(a.id, 'faster', price!)).toBe('failed');
    mockChain.receipts.set(r.cancelHash!, { status: 'success' });
    await checkAll();
    expect(list()[0]).toMatchObject({ state: 'cancelled', mined: r.cancelHash });
  });

  it('a cancel that gets in leaves the history row of what it stopped as it is: counted, the safe side (A2-L63)', async () => {
    const a = submit();
    const first = await a.sent;
    mockHistory.value = [{ hash: first, status: 'pending' }];
    expect(await replaceTx(a.id, 'cancel', (await quoteReplacement(a.id, 'cancel'))!)).toBe('ok');
    mockChain.receipts.set(list()[0].cancelHash!, { status: 'success' });
    await checkAll();
    expect(list()[0].state).toBe('cancelled');
    // The home list says 取り消し from the activity list (homeCancelledRow.test).
    expect(mockHistory.value).toEqual([{ hash: first, status: 'pending' }]);
  });

  it('its cancel on a network the owner added is estimated: 21,000 is not enough where the L1 cost counts as gas (audit A4, C298)', async () => {
    setCustomNetworks([{ ...NETWORKS.base, id: 'custom:42161', chain: { ...NETWORKS.base.chain, id: 1 } }]);
    try {
      const a = submitTx({ from: ME, networkId: 'custom:42161', tx: call(), fee, decoded: { kind: 'contract-call', to: OTHER, value: 0n, selector: '0xa694fc3a' }, site: 'example.org' });
      await a.sent;
      mockClient.estimateGas.mockClear();
      expect((await quoteReplacement(a.id, 'cancel'))?.gas).toBe(48_000n);
      expect(mockClient.estimateGas).toHaveBeenCalledWith(expect.objectContaining({ account: ME, to: ME }));
      mockClient.estimateGas.mockRejectedValue(new Error('timeout'));
      expect((await quoteReplacement(a.id, 'cancel'))?.gas).toBe(21_000n);
      expect((await quoteReplacement(a.id, 'faster'))?.gas).toBe(60_000n);
    } finally {
      mockClient.estimateGas.mockReset().mockImplementation(async () => 40_000n);
      setCustomNetworks([]);
    }
  });

  it('one that gets in itself moves a history row left on its way to sent (the wait for its receipt was cut off)', async () => {
    const a = submit();
    const first = await a.sent;
    mockHistory.value = [{ hash: first, status: 'pending' }];
    mockChain.receipts.set(first, { status: 'success' });
    await checkAll();
    expect(list()[0].state).toBe('done');
    expect(mockHistory.value).toEqual([{ hash: first, status: 'confirmed' }]);
  });

  it('a row the wait for its receipt settled as turned back is left as it is', async () => {
    const a = submit();
    const first = await a.sent;
    mockHistory.value = [{ hash: first, status: 'failed' }];
    mockChain.receipts.set(first, { status: 'success' });
    await checkAll();
    expect(list()[0].state).toBe('done');
    expect(mockHistory.value).toEqual([{ hash: first, status: 'failed' }]);
  });

  it('sped up, the row under the first hash is moved when the faster one gets in', async () => {
    const a = submit();
    const first = await a.sent;
    mockHistory.value = [{ hash: first, status: 'pending' }];
    grant('tx.faster');
    expect(await replaceTx(a.id, 'faster', (await quoteReplacement(a.id, 'faster'))!)).toBe('ok');
    const faster = list()[0].hashes[1];
    mockChain.receipts.set(faster, { status: 'success' });
    await checkAll();
    expect(list()[0]).toMatchObject({ state: 'done', mined: faster });
    expect(mockHistory.value).toEqual([{ hash: first, status: 'confirmed' }]);
  });

  it('a cancel sent again: whichever of its cancels gets in, it counts as cancelled, also after a restart (audit A2-L63)', async () => {
    const a = submit();
    await a.sent;
    expect(await replaceTx(a.id, 'cancel', (await quoteReplacement(a.id, 'cancel'))!)).toBe('ok');
    const first = list()[0].cancelHash!;
    // 「もう一度キャンセルを送る」, with a higher fee.
    expect(await replaceTx(a.id, 'cancel', (await quoteReplacement(a.id, 'cancel'))!)).toBe('ok');
    const r = list()[0];
    expect(r.hashes).toHaveLength(3);
    expect(r.cancelHash).toBe(r.hashes[2]);
    // The app is closed and opened again: the list is read back from storage.
    resetTxActivity();
    setTxSigner(signer);
    // The first cancel is the one that got in.
    mockChain.receipts.set(first, { status: 'success' });
    await checkAll();
    expect(list()[0]).toMatchObject({ state: 'cancelled', mined: first });
  });

  it('a cancel sent again that every RPC turns away leaves the one before as its cancel (audit A2-L63)', async () => {
    const a = submit();
    const own = await a.sent;
    expect(await replaceTx(a.id, 'cancel', (await quoteReplacement(a.id, 'cancel'))!)).toBe('ok');
    const first = list()[0].cancelHash!;
    const price = await quoteReplacement(a.id, 'cancel');
    mockChain.failSend = 'insufficient funds for gas * price + value';
    expect(await replaceTx(a.id, 'cancel', price!)).toBe('failed');
    mockChain.failSend = false;
    const r = list()[0];
    // The second is in no pool and taken off; the first is still out, so it is still being cancelled (取り消し中).
    expect(r).toMatchObject({ state: 'sent', hashes: [own, first], cancelHash: first });
    expect(stateLabel(r)).toBe('取り消し中');
    expect(keptCall(r)).toBeNull();
    mockChain.receipts.set(first, { status: 'success' });
    await checkAll();
    expect(list()[0]).toMatchObject({ state: 'cancelled', mined: first });
  });

  it('says so when it got into a block before it could be replaced', async () => {
    const a = submit();
    const first = await a.sent;
    const price = await quoteReplacement(a.id, 'cancel');
    mockChain.failSend = 'nonce too low';
    mockChain.receipts.set(first, { status: 'success' });
    expect(await replaceTx(a.id, 'cancel', price!)).toBe('gone');
    expect(list()[0].state).toBe('done');
    expect(await quoteReplacement(a.id, 'cancel')).toBeNull();
  });

  it('is given up as lost only after its number was seen used by something else several times', async () => {
    const a = submit();
    await a.sent;
    mockChain.latest = mockChain.pending = 6;
    await checkAll();
    await checkAll();
    expect(list()[0].state).toBe('sent');
    await checkAll();
    expect(list()[0].state).toBe('lost');
  });
});

describe('txActivity: 「手数料を上げて速くする」 signs again only the call this app sent (audit L30)', () => {
  const THIEF = '0x00000000000000000000000000000000000000cc' as Address;
  const sign = jest.fn();
  const watched = {
    withSigningKey: <T,>(id: string, fn: (key: Hex) => Promise<T>) => {
      sign(id);
      return fn(KEY);
    },
    accountIdOf: (a: Address) => (a === ME ? 'acc' : undefined),
  };
  beforeEach(() => {
    resetTxActivity();
    jest.requireMock('../appDriver').__fresh();
    jest.clearAllMocks();
    Object.assign(mockChain, { pending: 5, latest: 5, sent: [], failSend: false, price: { maxFeePerGas: 100n, maxPriorityFeePerGas: 10n } });
    mockHistory.value = [];
    mockChain.receipts.clear();
    setTxSigner(watched);
  });
  /** As if the app database had been changed and the app opened again. */
  const edit = (id: string, change: (r: TxRecord) => TxRecord) => getActivityStore().update((l) => l.map((x) => (x.id === id ? change(x) : x)));
  const sentOne = async () => {
    const a = submit();
    await a.sent;
    sign.mockClear();
    mockChain.sent = [];
    return a.id;
  };
  const tryFaster = async (id: string) => {
    grant('tx.faster');
    return replaceTx(id, 'faster', { gas: 60_000n, maxFeePerGas: 200n, maxPriorityFeePerGas: 20n, maxFee: 12_000_000n });
  };

  it('a record put into the list by hand (no HMAC) is not signed again; it can still be cancelled, without the PIN', async () => {
    const record: TxRecord = { id: 'planted', network: 'ethereum', from: ME, fn: 'transfer', site: null, at: 1, state: 'sent', nonce: 9, hashes: [`0x${'1'.repeat(64)}`], call: { to: THIEF, value: '1000000000000000000' }, fee: { gas: '21000', maxFeePerGas: '80', maxPriorityFeePerGas: '8' } };
    getActivityStore().update((l) => [record, ...l]);
    expect(keptCall(list()[0])).toBeNull();
    expect(await quoteReplacement('planted', 'faster')).toBeNull();
    expect(await tryFaster('planted')).toBe('failed');
    expect(sign).not.toHaveBeenCalled();
    expect(mockChain.sent).toEqual([]);
    const price = await quoteReplacement('planted', 'cancel');
    expect(await replaceTx('planted', 'cancel', price!)).toBe('ok');
    expect(sign).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['the address it goes to', (r: TxRecord) => ({ ...r, call: { ...r.call!, to: THIEF } })],
    ['the coin it carries', (r: TxRecord) => ({ ...r, call: { ...r.call!, value: '5' } })],
    ['what it calls', (r: TxRecord) => ({ ...r, call: { ...r.call!, data: '0xdeadbeef' as Hex } })],
    // The same call under another number would run twice.
    ['its number', (r: TxRecord) => ({ ...r, nonce: 6 })],
    ['its network', (r: TxRecord) => ({ ...r, network: 'polygon' as TxRecord['network'] })],
    ['its HMAC, taken from another record', (r: TxRecord) => ({ ...r, id: 'other' })],
  ])('a sent call whose %s was changed is not signed again', async (_what, change) => {
    const id = await sentOne();
    const before = list().find((x) => x.id === id)!;
    expect(keptCall(before)).toEqual(before.call);
    edit(id, change);
    const after = list().find((x) => x.id === id || x.id === 'other')!;
    expect(keptCall(after)).toBeNull();
    expect(await tryFaster(after.id)).toBe('failed');
    expect(sign).not.toHaveBeenCalled();
    expect(mockChain.sent).toEqual([]);
  });

  it('the call the app sent itself (送る) keeps its HMAC too, also through a restart', async () => {
    const { id } = await sendNow({ signer: watched, accountId: 'acc', from: ME, networkId: 'ethereum', tx: call('0x4e71d92d'), fee, fn: 'claim', site: null, kind: 'send' });
    sign.mockClear();
    // Read back from the database, as after the app was opened again.
    resetTxActivity();
    setTxSigner(watched);
    expect(list()[0]).toMatchObject({ id, state: 'sent', callMac: expect.stringMatching(/^[0-9a-f]{64}$/) });
    expect(await tryFaster(id)).toBe('ok');
    expect(sign).toHaveBeenCalledTimes(1);
  });

  it('the HMAC goes with the call when the transaction is over', async () => {
    const id = await sentOne();
    const r = list().find((x) => x.id === id)!;
    mockChain.receipts.set(r.hashes[0], { status: 'success' });
    await checkAll();
    expect(list().find((x) => x.id === id)).not.toHaveProperty('callMac');
  });
});

describe('txActivity: an address taken out of use (audit R2-L8)', () => {
  beforeEach(() => {
    resetTxActivity();
    jest.requireMock('../appDriver').__fresh();
    jest.clearAllMocks();
    Object.assign(mockChain, { pending: 5, latest: 5, sent: [], failSend: false, price: { maxFeePerGas: 100n, maxPriorityFeePerGas: 10n } });
    mockHistory.value = [];
    mockChain.receipts.clear();
    setTxSigner(signer);
  });

  it('what still waits for it is given up, not tried again and again', async () => {
    const a = submit();
    const b = submit('0x4e71d92d');
    const first = await a.sent;
    const failed = b.sent.catch((e: unknown) => e);
    // The address is no longer in the wallet.
    setTxSigner({ ...signer, accountIdOf: () => undefined });
    mockChain.receipts.set(first, { status: 'success' });
    await checkAll();
    await settle();
    expect(list().find((x) => x.id === b.id)?.state).toBe('lost');
    expect(await failed).toBeInstanceOf(NotSent);
    expect(mockChain.sent).toHaveLength(1);
  });
});

/**
 * A2-L18, round 6: 「手数料を上げて速くする」 and 「オンチェーンキャンセル」 are priced from the network's fee now (viem's
 * estimateFeesPerGas, which takes whatever the node answers). A fee no chain can charge (below 0, above a uint256, a max
 * fee under its tip: a base fee below 0) is now a read that failed: no price, so the card offers neither, as when the
 * read throws. Honest fees are priced as before.
 */
describe('A2-L18 round 6: a replacement priced from a fee no chain can charge', () => {
  beforeEach(() => {
    resetTxActivity();
    jest.requireMock('../appDriver').__fresh();
    jest.clearAllMocks();
    Object.assign(mockChain, { pending: 5, latest: 5, sent: [], failSend: false, price: { maxFeePerGas: 100n, maxPriorityFeePerGas: 10n } });
    mockHistory.value = [];
    mockChain.receipts.clear();
    setTxSigner(signer);
  });

  /** What the card is given for one that is out (TxActionDialog: a price, or null when quoteReplacement throws). */
  const prices = async (id: string) => Promise.all([quoteReplacement(id, 'faster').catch(() => null), quoteReplacement(id, 'cancel').catch(() => null)]);

  it.each([
    ['a max fee below 0', { maxFeePerGas: -1n, maxPriorityFeePerGas: 10n }],
    ['a max fee under its tip (a base fee below 0)', { maxFeePerGas: 5n, maxPriorityFeePerGas: 10n }],
    ['a tip below 0', { maxFeePerGas: 100n, maxPriorityFeePerGas: -1n }],
    ['a max fee of 2^256', { maxFeePerGas: 2n ** 256n, maxPriorityFeePerGas: 10n }],
    ['a max fee of 100,000 digits', { maxFeePerGas: 10n ** 99_999n, maxPriorityFeePerGas: 10n }],
  ])('%s: no price for either, as when the read throws', async (_label, price) => {
    const a = submit();
    await a.sent;
    mockClient.estimateFeesPerGas.mockRejectedValueOnce(new Error('timeout')).mockRejectedValueOnce(new Error('timeout'));
    expect(await prices(a.id)).toEqual([null, null]);
    mockChain.price = price;
    expect(await prices(a.id)).toEqual([null, null]);
  });

  it.each([
    ['0', { maxFeePerGas: 0n, maxPriorityFeePerGas: 0n }],
    ['1 gwei', { maxFeePerGas: 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n }],
    ['a large one', { maxFeePerGas: 10n ** 70n, maxPriorityFeePerGas: 10n ** 9n }],
    ['the most a uint256 holds', { maxFeePerGas: 2n ** 256n - 1n, maxPriorityFeePerGas: 2n ** 256n - 1n }],
  ])('%s: priced as before', async (_label, price) => {
    const a = submit();
    await a.sent;
    mockChain.price = price;
    const old = list()[0].fee!;
    expect(await prices(a.id)).toEqual([bumpFee(old, price), bumpFee(old, price, 21_000n)]);
  });
});
