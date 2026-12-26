/**
 * Audit A2-L42 (docs/security/AUDIT_2026-12-11.md; PoC docs/security/poc/2026-12-11/tests/F07-04-code/countsOneRpc,
 * expectations reversed): the transaction number and the end 送れず rested on the usual client alone. One server that
 * made up both counts numbered a payment past a gap (it waited for ever, and every site transaction of the account
 * waited behind it), and one that hid a receipt for three looks ended a payment that was in a block as 送れず, its
 * bytes dropped. Now the public RPCs (rpcs[1] and rpcs[2], A2-L3) are asked too: no number above what two servers
 * count, and no strike toward 送れず while they show a receipt or do not count the number as used. A receipt they
 * show ends the record only as most of them show it (one public RPC's 'success' is still believed, as audit H3 does).
 * The real txActivity / nonces / broadcast / opinions / chainState / activity / history modules; fetch is a fake chain
 * (src/test/fakeChain.ts), nothing leaves the test. A public test key only, no real funds.
 */
import { numberToHex, type Address, type Hex } from 'viem';

import { cancelsOf, stateLabel } from '@/core/activity/activity';
import { priced } from '@/core/chain/feeGuard';
import type { TxRequest } from '@/core/chain/fees';
import { getNetwork } from '@/core/chain/networks';
import { clockNow } from '@/core/guard/clock';
import { addSend } from '@/core/history/history';
import { nativeToken } from '@/core/tokens/registry';
import { fakeChain, whatIs, type FakeChain } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';

import { getHistoryStore } from '../chainState';
import { guardedQuote } from '../feeQuote';
import { mostSeen } from '../landed';
import { sentAt } from '../spending';
import { checkAll, getActivityStore, quoteReplacement, replaceTx, resetTxActivity, sendNow, setTxSigner, submitTx } from '../txActivity';
import { markUnlocked } from '../unlockClock';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d };
});
// The integrity key, made up for the tests (the seal of a sent call, audit L30); no limits, no contacts.
jest.mock('../protectedStores', () => {
  const { valueMac, valueMacHolds } = jest.requireActual('@/core/integrity/signed');
  const key = new Uint8Array(32).fill(7);
  return {
    macOf: (l: string, v: unknown) => valueMac(key, l, v),
    macHolds: (l: string, v: unknown, m: unknown) => valueMacHolds(key, l, v, m),
    getLimitsStore: () => ({ get: () => ({}) }),
    getContactsStore: () => ({ get: () => [] }),
  };
});

// A public test key (the private key 1), no real funds.
const KEY = `0x${'0'.repeat(63)}1` as Hex;
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const SHOP = '0x00000000000000000000000000000000000000aa' as Address;
const DAPP = '0x00000000000000000000000000000000000000bb' as Address;
const ETH = nativeToken('ethereum');
const ethereum = getNetwork('ethereum');
/** rpcs[0] (publicnode), which the usual client answers from; then rpcs[1] (drpc) and rpcs[2] (cloudflare-eth.com), the public ones. */
const URLS = ethereum.rpcs;
const signer = { withSigningKey: <T,>(_id: string, fn: (key: Hex) => Promise<T>) => fn(KEY), accountIdOf: (a: Address) => (a === ME ? 'acc' : undefined) };
const fee = { gas: 21_000n, maxFeePerGas: 30n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n, maxFee: 21_000n * 30n * 10n ** 9n, likelyFee: 1n };

/** A payment from the send screen. */
const pay = (value: bigint) =>
  sendNow({
    signer,
    accountId: 'acc',
    from: ME,
    networkId: 'ethereum',
    tx: { from: ME, to: SHOP, value },
    fee,
    fn: '送金',
    site: null,
    kind: 'send',
    record: (hash) => getHistoryStore().update((l) => addSend(l, { hash, network: 'ethereum', tokenId: ETH.id, from: ME, to: SHOP, amount: value.toString(), ...sentAt(), status: 'pending' })),
  });

/** A site's call (an approve, a swap), approved with the fee the owner was shown for it. */
async function siteCall(data: Hex) {
  const tx: TxRequest = { from: ME, to: DAPP, value: 0n, data };
  const shown = priced(await guardedQuote(ethereum, tx), 1);
  return submitTx({ from: ME, networkId: 'ethereum', tx, fee: shown, decoded: { kind: 'contract-call', to: DAPP, value: 0n, selector: data.slice(0, 10) as Hex }, site: 'dex.example' });
}

let chain: FakeChain;
let net: { restore(): void };
let releaseHeld: (() => void) | null = null;
beforeEach(() => {
  chain = fakeChain({ from: ME, nonce: 7 });
  for (const url of URLS) chain.rpc(url);
  net = fakeFetch((url) => [...chain.rpcs].find(([u]) => url.startsWith(u))?.[1]);
  resetTxActivity();
  getActivityStore().update(() => []);
  getHistoryStore().update(() => []);
  markUnlocked(clockNow());
  setTxSigner(signer);
});
afterEach(() => {
  releaseHeld?.();
  releaseHeld = null;
  net.restore();
});

const rpc = (url: string) => chain.rpcs.get(url)!;
const byId = (id: string) => getActivityStore().get().find((x) => x.id === id)!;
const everyRpc = (mode: string) => chain.rpcs.forEach((r) => (r.send = mode));
/** What `url` answers for the account's counts, by block tag ('latest' or 'pending'). */
const counts = (url: string, n: (tag: string) => number) => (rpc(url).handlers.eth_getTransactionCount = (params) => ({ result: numberToHex(n(params[1] as string)) }));
/** `url` has no receipt for any hash (it is behind, or hides them; rpcs[2], cloudflare-eth.com, gives none today: A2-L3). */
const noReceipts = (url: string) => (rpc(url).handlers.eth_getTransactionReceipt = () => ({ result: null }));
/** `url` answers as the chain is again. */
const honest = (url: string) => chain.rpc(url);
/** The app closed and opened again: nothing in memory (when bytes were last sent included), the list read anew. */
const reopen = () => resetTxActivity();

/** `url` does not answer `methods` until the test is over (a public RPC that hangs). */
function hold(url: string, methods: string[]): void {
  const waiting: (() => void)[] = [];
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const to = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (to.startsWith(url) && methods.some((m) => String(init?.body ?? '').includes(m))) await new Promise<void>((r) => waiting.push(r));
    return inner(input, init);
  }) as typeof fetch;
  releaseHeld = () => {
    globalThis.fetch = inner;
    waiting.forEach((r) => r());
  };
}
const holdCounts = (url: string) => hold(url, ['eth_getTransactionCount']);

/**
 * `url` answers as cloudflare-eth.com (rpcs[2] of Ethereum) did when probed read-only on 2026-12-12: no receipt for any
 * hash, and errors for the account's counts and the newest block. So drpc (rpcs[1]) is the one public RPC with counts
 * and receipts, as on Ethereum and Polygon today (polygon-rpc.com wants a key).
 */
function asToday(url: string): void {
  const h = rpc(url).handlers;
  h.eth_getTransactionReceipt = () => ({ result: null });
  h.eth_getTransactionCount = (params) => ({ error: params[1] === 'latest' ? { code: -32603, message: 'Internal error' } : { code: -32046, message: 'Cannot fulfill request' } });
  h.eth_blockNumber = () => ({ error: { code: -32046, message: 'Cannot fulfill request' } });
}

/** A payment that reached no pool, and a cancel for its number that is in a block; the usual client hides receipts. */
async function cancelInBlock() {
  everyRpc('down');
  const p = await pay(1n);
  everyRpc('ok');
  const price = await quoteReplacement(p.id, 'cancel');
  expect(await replaceTx(p.id, 'cancel', price!)).toBe('ok');
  const cancelHash = byId(p.id).cancelHash!;
  chain.mine();
  noReceipts(URLS[0]);
  return { p, cancelHash };
}

describe('A2-L42: no number above what two servers count', () => {
  it('rpcs[0] says 10 in blocks and 12 pending, rpcs[1] and rpcs[2] say 7: the payment gets 7 and reaches the pool', async () => {
    counts(URLS[0], (tag) => (tag === 'latest' ? 10 : 12));
    const p = await pay(10n ** 17n);
    expect(p.nonce).toBe(7);
    expect(chain.pool).toHaveLength(1);
    expect(await whatIs(chain.pool[0])).toMatchObject({ from: ME, nonce: 7 });
  });

  it('rpcs[0] says both counts 3 more than they are: the payment gets 7, and a site transaction approved after it goes out once it is in a block', async () => {
    counts(URLS[0], () => chain.latest + 3);
    const p = await pay(10n ** 17n);
    expect(p.nonce).toBe(7);
    expect(chain.pool).toHaveLength(1);
    const site = await siteCall('0xa694fc3a');
    expect(site.waits).toBe(true);
    chain.mine();
    await checkAll();
    await site.sent;
    expect(byId(p.id)).toMatchObject({ state: 'done', mined: p.hash });
    expect(byId(site.id)).toMatchObject({ state: 'sent', nonce: 8 });
    expect(await whatIs(chain.pool[0])).toMatchObject({ from: ME, nonce: 8 });
  });

  it('a site transaction let go as the one before it gets into a block, while rpcs[1] and rpcs[2] are a block behind: it takes the next number and ends 完了', async () => {
    const approve = await siteCall('0x095ea7b3');
    await approve.sent;
    const swap = await siteCall('0x38ed1739');
    expect(swap.waits).toBe(true);
    // The block with the approve: rpcs[0] has it; rpcs[1] and rpcs[2] not yet, and their pending count is without it.
    for (const url of URLS.slice(1)) counts(url, () => 7);
    chain.mine();
    await checkAll();
    await swap.sent;
    expect(byId(approve.id)).toMatchObject({ state: 'done', nonce: 7 });
    expect(byId(swap.id)).toMatchObject({ state: 'sent', nonce: 8 });
    expect(await whatIs(chain.pool[0])).toMatchObject({ from: ME, nonce: 8 });
    // They catch up, and the swap gets into a block.
    for (const url of URLS.slice(1)) honest(url);
    chain.mine();
    await checkAll();
    expect(byId(swap.id)).toMatchObject({ state: 'done' });
    expect(stateLabel(byId(swap.id))).toBe('完了');
  });

  it('a public RPC that does not answer its counts holds the payment up for the count wait (1.5 s), not for its time-out (8 s)', async () => {
    holdCounts(URLS[2]);
    const t0 = Date.now();
    const p = await pay(1n);
    expect(Date.now() - t0).toBeLessThan(3_000);
    expect(p.nonce).toBe(7);
    expect(chain.pool).toHaveLength(1);
  });
});

describe('A2-L42: 送れず only when the public RPCs do not say otherwise', () => {
  it('a payment in a block whose receipt the usual client hides: 完了 with its hash, on the public RPC that has it', async () => {
    const p = await pay(5n * 10n ** 17n);
    expect(p.outcome).toBe('accepted');
    chain.mine('success');
    noReceipts(URLS[0]);
    noReceipts(URLS[2]);
    await checkAll();
    await checkAll();
    await checkAll();
    expect(byId(p.id)).toMatchObject({ state: 'done', mined: p.hash });
    expect(stateLabel(byId(p.id))).toBe('完了');
  });

  it('rpcs[0] says the number is used, no RPC has a receipt, rpcs[1] and rpcs[2] say it is not: still out after five looks, and its bytes go out again', async () => {
    everyRpc('down');
    const p = await pay(1n);
    expect(p.outcome).toBe('unknown');
    everyRpc('ok');
    counts(URLS[0], () => 8);
    reopen();
    for (let i = 0; i < 5; i++) await checkAll();
    expect(byId(p.id)).toMatchObject({ state: 'sent', nonce: 7 });
    expect(chain.taken).toEqual([p.raw]);
  });

  it('the phone’s clock set back six hours after no RPC took it: its bytes go out again at the next look, not six hours later (audit C336)', async () => {
    everyRpc('down');
    const p = await pay(1n);
    everyRpc('ok');
    const now = Date.now();
    const clock = jest.spyOn(Date, 'now').mockImplementation(() => now - 6 * 3_600_000);
    await checkAll();
    clock.mockRestore();
    expect(chain.taken).toEqual([p.raw]);
  });

  it('turned back in its block, the usual client hiding the receipt and one public RPC showing it: not 失敗 on that one\'s word, and no strike; 失敗 once the usual client shows it too', async () => {
    const p = await pay(1n);
    chain.mine('reverted');
    noReceipts(URLS[0]);
    noReceipts(URLS[2]);
    for (let i = 0; i < 4; i++) await checkAll();
    expect(byId(p.id).state).toBe('sent');
    honest(URLS[0]);
    await checkAll();
    expect(byId(p.id)).toMatchObject({ state: 'failed', mined: p.hash });
  });

  it('turned back in its block, the usual client hiding the receipt and both public RPCs showing it: 失敗', async () => {
    const p = await pay(1n);
    chain.mine('reverted');
    noReceipts(URLS[0]);
    await checkAll();
    expect(byId(p.id)).toMatchObject({ state: 'failed', mined: p.hash });
  });

  it('a cancel in a block, the usual client hiding it: 取り消し中 while one public RPC shows it, 取り消し once both do', async () => {
    const { p, cancelHash } = await cancelInBlock();
    noReceipts(URLS[2]);
    for (let i = 0; i < 4; i++) await checkAll();
    expect(byId(p.id).state).toBe('sent');
    expect(stateLabel(byId(p.id))).toBe('取り消し中');
    honest(URLS[2]);
    await checkAll();
    expect(byId(p.id)).toMatchObject({ state: 'cancelled', mined: cancelHash });
  });

  it('two cancels, the older in a block, the usual client hiding it: 取り消し中 while one public RPC shows it, 取り消し with the older cancel once both do (any of its cancels, A2-L63)', async () => {
    everyRpc('down');
    const p = await pay(1n);
    everyRpc('ok');
    const price = await quoteReplacement(p.id, 'cancel');
    expect(await replaceTx(p.id, 'cancel', price!)).toBe('ok');
    // The second cancel finds the number taken by the first ("nonce too low"): kept on the record, as it may be out.
    const again = await quoteReplacement(p.id, 'cancel');
    expect(await replaceTx(p.id, 'cancel', again!)).toBe('unsure');
    const [older, newer] = cancelsOf(byId(p.id));
    expect(newer).toBe(byId(p.id).cancelHash);
    chain.mine();
    expect(chain.mined.get(older)).toBe('success');
    noReceipts(URLS[0]);
    noReceipts(URLS[2]);
    for (let i = 0; i < 4; i++) await checkAll();
    expect(byId(p.id).state).toBe('sent');
    expect(stateLabel(byId(p.id))).toBe('取り消し中');
    honest(URLS[2]);
    await checkAll();
    expect(byId(p.id)).toMatchObject({ state: 'cancelled', mined: older });
  });

  it('two cancels, the payment in a block, the usual client hiding it and one public RPC making up a receipt for the older cancel: never 取り消し on that one\'s word; 完了 once it shows the payment', async () => {
    const p = await pay(1n);
    expect(p.outcome).toBe('accepted');
    // Both cancels find the number taken by the payment ("nonce too low"): kept on the record, as they may be out.
    for (let i = 0; i < 2; i++) {
      const price = await quoteReplacement(p.id, 'cancel');
      expect(await replaceTx(p.id, 'cancel', price!)).toBe('unsure');
    }
    const [older, newer] = cancelsOf(byId(p.id));
    expect(newer).toBe(byId(p.id).cancelHash);
    chain.mine('success');
    expect(chain.mined.get(p.hash)).toBe('success');
    noReceipts(URLS[0]);
    noReceipts(URLS[2]);
    const real = rpc(URLS[1]).handlers.eth_getTransactionReceipt;
    rpc(URLS[1]).handlers.eth_getTransactionReceipt = (params) => {
      const shown = real([p.hash]) as { result: Record<string, unknown> };
      return params[0] === older ? { result: { ...shown.result, transactionHash: older } } : { result: null };
    };
    for (let i = 0; i < 4; i++) await checkAll();
    expect(byId(p.id).state).toBe('sent');
    expect(stateLabel(byId(p.id))).toBe('確認中');
    honest(URLS[1]);
    await checkAll();
    expect(byId(p.id)).toMatchObject({ state: 'done', mined: p.hash });
  });

  it('a cancel in a block, one public RPC making up a receipt for the payment and the other showing the cancel: neither is believed alone', async () => {
    const { p, cancelHash } = await cancelInBlock();
    const real = rpc(URLS[1]).handlers.eth_getTransactionReceipt;
    rpc(URLS[1]).handlers.eth_getTransactionReceipt = (params) => {
      const shown = real([cancelHash]) as { result: Record<string, unknown> };
      return params[0] === p.hash ? { result: { ...shown.result, transactionHash: p.hash } } : { result: null };
    };
    for (let i = 0; i < 4; i++) await checkAll();
    expect(byId(p.id).state).toBe('sent');
    expect(stateLabel(byId(p.id))).toBe('取り消し中');
  });
});

describe('A2-L42 as Ethereum\'s public RPCs answer today (rpcs[2] gives no counts and no receipts; drpc alone does)', () => {
  beforeEach(() => asToday(URLS[2]));

  it('rpcs[0] says 10 in blocks and 12 pending, drpc says 7: the payment gets 7 and reaches the pool', async () => {
    counts(URLS[0], (tag) => (tag === 'latest' ? 10 : 12));
    const p = await pay(10n ** 17n);
    expect(p.nonce).toBe(7);
    expect(chain.pool).toHaveLength(1);
    expect(await whatIs(chain.pool[0])).toMatchObject({ from: ME, nonce: 7 });
  });

  it('rpcs[0] says both counts 3 more than they are: the payment gets 7 and reaches the pool', async () => {
    counts(URLS[0], () => chain.latest + 3);
    const p = await pay(10n ** 17n);
    expect(p.nonce).toBe(7);
    expect(chain.pool).toHaveLength(1);
    expect(await whatIs(chain.pool[0])).toMatchObject({ from: ME, nonce: 7 });
  });

  it('a payment in a block whose receipt the usual client hides: 完了 with its hash, on drpc\'s receipt', async () => {
    const p = await pay(5n * 10n ** 17n);
    chain.mine('success');
    noReceipts(URLS[0]);
    for (let i = 0; i < 3; i++) await checkAll();
    expect(byId(p.id)).toMatchObject({ state: 'done', mined: p.hash });
    expect(stateLabel(byId(p.id))).toBe('完了');
  });

  it('drpc hanging on receipts and counts holds the watcher\'s look up for the count wait (1.5 s), not its time-out (8 s); with no public answer, a number another transaction took ends 送れず after three looks, as before', async () => {
    everyRpc('down');
    const p = await pay(1n);
    everyRpc('ok');
    // The same key in another wallet used 7.
    chain.latest = chain.nonce = 8;
    hold(URLS[1], ['eth_getTransactionReceipt', 'eth_getTransactionCount']);
    const t0 = Date.now();
    await checkAll();
    expect(Date.now() - t0).toBeLessThan(3_000);
    expect(byId(p.id).state).toBe('sent');
    await checkAll();
    await checkAll();
    expect(byId(p.id).state).toBe('lost');
    expect(stateLabel(byId(p.id))).toBe('送れず');
  }, 30_000);

  it('the residual, recorded (the approved trade-off): drpc alone saying 3 for both counts numbers the payment 3, never above what two servers count; it reaches no pool, waits at 確認中 while drpc says so, and ends 送れず once drpc counts as the others', async () => {
    counts(URLS[1], () => 3);
    const p = await pay(10n ** 17n);
    expect(p.nonce).toBe(3);
    expect(chain.pool).toHaveLength(0);
    for (let i = 0; i < 8; i++) await checkAll();
    expect(byId(p.id)).toMatchObject({ state: 'sent', nonce: 3 });
    expect(stateLabel(byId(p.id))).toBe('確認中');
    honest(URLS[1]);
    for (let i = 0; i < 3; i++) await checkAll();
    expect(byId(p.id).state).toBe('lost');
    expect(stateLabel(byId(p.id))).toBe('送れず');
    // Nothing of it was ever taken into a pool: no money moved.
    expect(chain.taken).toEqual([]);
  });
});

describe('A2-L42 controls: honest answers end as before', () => {
  it('every RPC counts the number as used and none has a receipt (another transaction took it): 送れず after three looks', async () => {
    everyRpc('down');
    const p = await pay(1n);
    everyRpc('ok');
    // The same key in another wallet used 7.
    chain.latest = chain.nonce = 8;
    await checkAll();
    await checkAll();
    expect(byId(p.id).state).toBe('sent');
    await checkAll();
    expect(byId(p.id).state).toBe('lost');
    expect(stateLabel(byId(p.id))).toBe('送れず');
  });

  describe('C256: a payment older than a day that arrived: the usual client has dropped its receipt, and the public ones cannot be asked', () => {
    const limited = (url: string) => (rpc(url).handlers.eth_getTransactionReceipt = () => ({ error: { code: -32005, message: 'rate limit exceeded' } }));
    async function arrived(age = 7 * 86_400_000) {
      const p = await pay(1n);
      chain.mine();
      noReceipts(URLS[0]);
      getActivityStore().update((l) => l.map((x) => (x.id === p.id ? { ...x, at: x.at - age } : x)));
      return p;
    }

    it('both rate limited, counting the number as used: still out after five looks, 完了 once one answers', async () => {
      const p = await arrived();
      limited(URLS[1]);
      limited(URLS[2]);
      for (let i = 0; i < 5; i++) await checkAll();
      expect(byId(p.id).state).toBe('sent');
      honest(URLS[1]);
      await checkAll();
      expect(byId(p.id)).toMatchObject({ state: 'done', mined: p.hash });
    });

    it('one late (past 1.5 s), the other rate limited: a late answer is not "there is none"', async () => {
      const p = await arrived();
      limited(URLS[2]);
      hold(URLS[1], ['eth_getTransactionReceipt']);
      for (let i = 0; i < 4; i++) await checkAll();
      expect(byId(p.id).state).toBe('sent');
    }, 15_000);

    it('one of them clearly has none: a strike, as before', async () => {
      const p = await arrived();
      limited(URLS[1]);
      noReceipts(URLS[2]);
      for (let i = 0; i < 3; i++) await checkAll();
      expect(byId(p.id).state).toBe('lost');
    });

    it('sent today: as before (D133), so what waits behind a replaced one is not held up', async () => {
      const p = await arrived(60_000);
      limited(URLS[1]);
      limited(URLS[2]);
      for (let i = 0; i < 3; i++) await checkAll();
      expect(byId(p.id).state).toBe('lost');
    });
  });

  it('the vote: a hash that at least two looks show, and more than show any other; none for one alone or a tie', () => {
    const A = `0x${'a1'.repeat(32)}` as Hex;
    const B = `0x${'b2'.repeat(32)}` as Hex;
    expect(mostSeen([{ hash: A, status: 'reverted' }, { hash: A, status: 'reverted' }])).toEqual({ hash: A, status: 'reverted' });
    expect(mostSeen([{ hash: A, status: 'success' }, { hash: A, status: 'reverted' }, { hash: B, status: 'success' }])).toEqual({ hash: A, status: 'success' });
    expect(mostSeen([{ hash: A, status: 'success' }, null])).toBeNull();
    expect(mostSeen([{ hash: A, status: 'success' }, { hash: B, status: 'success' }])).toBeNull();
    expect(mostSeen([null, undefined])).toBeNull();
  });
});
