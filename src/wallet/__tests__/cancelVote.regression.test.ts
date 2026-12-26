/**
 * Audit A2-L25 (docs/security/AUDIT_2026-12-11.md; PoC docs/security/poc/2026-12-11/tests/F07-02-code/cancelOneRpc,
 * expectations reversed): a cancel (オンチェーンキャンセル) was believed on the receipt the wallet's usual client showed
 * for it, which is one server's word (rpcs[0], or the owner's own endpoint). One server that hid the paid payment's
 * receipt and made one up for a cancel no RPC had taken ended the payment as 「取り消し」, and the owner could pay again.
 *
 * Now, when the usual client shows a cancel's receipt, the public RPCs (rpcs[1] and rpcs[2], audit A2-L3) are asked which
 * of the record's hashes they have a receipt for, each waited for COUNT_WAIT_MS (1.5 s) at most, as in audit A2-L42's
 * look: an answer that comes later is no answer. When one of them shows one in time, the record ends with the hash that
 * at least two of the looks (the usual client's and theirs) show, and more than show any other (mostSeen, shared with
 * audit A2-L42); a tie or one look alone is looked at again. When none of them shows a receipt in time (they fail, hang,
 * have none for any hash, are a block behind, or there are none), it ends 取り消し all the same: where there are others to
 * ask, only on the fourth such look, and marked `oneSaid` (audit A4 C368), so that the notice about paying twice stays.
 *
 * The fake servers answer as each network's public RPCs do today (read-only probes, 2026-12-12 and 2026-12-13):
 * - Ethereum: rpcs[2], cloudflare-eth.com, has no receipt for any hash, and errors for counts;
 * - Polygon: rpcs[2], polygon-rpc.com, answers HTTP 401 to everything;
 * - Sepolia: rpcs[1], sepolia.drpc.org, answers HTTP 400 to everything (a test network: its public RPCs are rpcs[0] and
 *   rpcs[1], opinions.ts);
 * - Base: all of them serve receipts.
 * What is left, written down here and not fixed (which endpoints to use is the owner's decision):
 * - On Ethereum and Polygon drpc is the one public RPC with receipts, so the vote there is the usual client against
 *   drpc. A lying usual client is held at 取り消し中 (not a false 取り消し, and not 完了 either), and a lying drpc that
 *   makes up a receipt for the original, and answers in time, holds a real cancel at 取り消し中, and the account's later
 *   site transactions at 発信待ち, while it lies. Both are attacks only and move no money; both end when those endpoints
 *   are replaced.
 * - On Sepolia (a test network) the one public RPC that answers is rpcs[0], the usual client's own server: that one
 *   server's word ends it, as before.
 * - A receipt the usual client makes up for a cancel before anything is in a block is believed, as before: no public
 *   RPC shows a receipt then, which is also how it looks while they are a block behind.
 * - A public RPC slower than COUNT_WAIT_MS is not waited for, so one that hangs holds the look, and the waiting
 *   transactions of every account (let go after checkAll's looks), for 1.5 s, not for the public client's 8 s
 *   time-out. The price of that, both pinned below (the first on Ethereum):
 *   - While drpc is that slow on Ethereum and Polygon, a receipt the usual client makes up for a cancel is believed,
 *     as before the vote.
 *   - On Base, a public RPC that makes up a receipt for the original holds a real cancel at 取り消し中 (and the
 *     account's later site transactions at 発信待ち) while the other public RPC is honest but slower than
 *     COUNT_WAIT_MS: a tie. Before the vote's wait was capped at COUNT_WAIT_MS, this hold happened only while the other
 *     failed, hung past its time-out or had no receipt yet (a block behind); a slow honest answer outvoted the liar.
 *     It is attack-only, and no money moves.
 *   The other side, on Ethereum and Polygon: a drpc that lies but answers after more than 1.5 s no longer holds a real
 *   cancel (it ends 取り消し).
 * - One server can have two of the looks (left open, the lead's call). When the usual client's first RPCs (the owner's
 *   own endpoint, if set, and rpcs[0]) answer with errors, viem's fallback answers from rpcs[1] (from rpcs[2] when
 *   rpcs[1] errors too; on Base it serves receipts), which the vote asks again as a public RPC; and an own endpoint on
 *   the same server or operator as rpcs[1] or rpcs[2] under another URL (a dRPC key's lb.drpc.org beside drpc's public
 *   URL) is asked twice too. Such a server that lies then ends a cancel 取り消し by itself, as before the vote, on Base
 *   even against the honest third. Pinned below for the first case. (An own endpoint with the very URL of a public one
 *   is left out of the public ones, A2-L3: if it is drpc's on Ethereum or Polygon, no public RPC with receipts is left,
 *   and its word ends a cancel, as before.)
 *
 * The real txActivity / nonces / broadcast / landed / opinions / chainState / rpcKeys / rpcTrust modules; only fetch is a
 * fake chain (src/test/fakeChain.ts; nothing leaves the test). A public test key, no real funds.
 */
import { numberToHex, TimeoutError, TransactionReceiptNotFoundError, type Address, type Hex } from 'viem';

import { cancelsOf, parseActivity, stateLabel, type TxRecord } from '@/core/activity/activity';
import type { ChainClient } from '@/core/chain/client';
import { customNetwork, getNetwork, setCustomNetworks, type NetworkId } from '@/core/chain/networks';
import { clockNow } from '@/core/guard/clock';
import { addSend } from '@/core/history/history';
import { nativeToken } from '@/core/tokens/registry';
import { fakeChain, type FakeChain, type SendMode } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';

import { grant } from '../authGate';
import { getClient, getHistoryStore } from '../chainState';
import { seenBy } from '../landed';
import { COUNT_WAIT_MS } from '../nonces';
import { setOutcomePause } from '../outcome';
import { rpcUrlFor, setRpcUrl } from '../rpcKeys';
import { clearRpcDisagreement, rpcDisagreed } from '../rpcTrust';
import { sentAt } from '../spending';
import { checkAll, getActivityStore, onTxEnded, quoteReplacement, replaceTx, resetTxActivity, sendNow, setTxSigner } from '../txActivity';
import { markUnlocked } from '../unlockClock';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d };
});
// The integrity key, made up for the tests: the seal of a sent call (audit L30).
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
// Not a real endpoint or key: setRpcUrl stores whatever it is given (the host rules live in the paste screen).
const OWN = 'https://own-endpoint.example/v2/placeholder';
// A network the owner added (not a real one): its one RPC is theirs.
const GAME = customNetwork({ chainId: 777, name: 'GameChain', rpc: 'https://rpc.gamechain.example.org', symbol: 'GAME' });
const signer = { withSigningKey: <T,>(_id: string, fn: (key: Hex) => Promise<T>) => fn(KEY), accountIdOf: () => 'acc' };
const fee = { gas: 21_000n, maxFeePerGas: 30n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n, maxFee: 21_000n * 30n * 10n ** 9n, likelyFee: 1n };
const HALF = 5n * 10n ** 17n;
const BUILT_IN = ['ethereum', 'polygon', 'sepolia', 'base'] as const;
/** By network, which of its RPCs (by index in rpcs) serve receipts today, besides rpcs[0]. */
const SERVING: Record<(typeof BUILT_IN)[number], number[]> = { ethereum: [1], polygon: [1], sepolia: [], base: [1, 2] };

/** The network of the test, and its RPCs (rpcs[0], rpcs[1], rpcs[2]). */
let NET: NetworkId;
let URLS: string[];
let chain: FakeChain;
let net: { restore(): void } | undefined;
let ended: TxRecord[] = [];
let stopListening: () => void = () => {};
/** By URL, the receipts asked that timed out (timesOut): they never reach the fake server. */
const timedOut = new Map<string, number>();
/** Lets go of what holdReceipts holds back (after each test). */
let releaseHeld: (() => void) | null = null;

/** A fake chain for one network, seen through its RPCs (and OWN), each answering as it does today. */
function use(id: NetworkId) {
  net?.restore();
  NET = id;
  URLS = getNetwork(id).rpcs;
  chain = fakeChain({ chainId: getNetwork(id).chain.id, from: ME, nonce: 7 });
  for (const url of URLS) chain.rpc(url);
  chain.rpc(OWN);
  net = fakeFetch((url) => [...chain.rpcs].find(([u]) => url.startsWith(u))?.[1]);
  asToday(id);
}

/** Each network's public RPCs as they answer today (read-only probes, 2026-12-12 and 2026-12-13); Base's all serve. */
function asToday(id: NetworkId) {
  if (id === 'ethereum') {
    // cloudflare-eth.com: no receipt for any hash (one mined five blocks before included); errors for counts, balances
    // and the block number.
    const cf = chain.rpcs.get(URLS[2])!;
    cf.handlers.eth_getTransactionReceipt = () => ({ result: null });
    for (const m of ['eth_getTransactionCount', 'eth_getBalance']) cf.handlers[m] = () => ({ error: { code: -32603, message: 'Internal error' } });
    cf.handlers.eth_blockNumber = () => ({ error: { code: -32603, message: 'Cannot fulfill request' } });
  }
  if (id === 'polygon') refuseAll(URLS[2], 401, 'API key disabled');
  if (id === 'sepolia') refuseAll(URLS[1], 400, 'chain is not available on free plan');
}

function refuseAll(url: string, httpStatus: number, body: string) {
  const rpc = chain.rpcs.get(url)!;
  for (const m of Object.keys(rpc.handlers)) rpc.handlers[m] = () => ({ httpStatus, body });
}

beforeEach(() => {
  resetTxActivity();
  getActivityStore().update(() => []);
  getHistoryStore().update(() => []);
  for (const id of [...BUILT_IN, 'local'] as const) clearRpcDisagreement(id);
  markUnlocked(clockNow());
  setOutcomePause(async () => {});
  setTxSigner(signer);
  ended = [];
  timedOut.clear();
  stopListening = onTxEnded((r) => ended.push(r));
});
afterEach(async () => {
  releaseHeld?.();
  releaseHeld = null;
  stopListening();
  for (const id of BUILT_IN) {
    if (!rpcUrlFor(id)) continue;
    grant('rpc.remove');
    await setRpcUrl(id, null);
  }
  net?.restore();
  net = undefined;
  setOutcomePause(null);
});

/** What send/confirm.tsx does on the swipe: sendNow with the history row written before it goes. */
const pay = () =>
  sendNow({
    signer,
    accountId: 'acc',
    from: ME,
    networkId: NET,
    tx: { from: ME, to: SHOP, value: HALF },
    fee,
    fn: '送金',
    site: null,
    kind: 'send',
    record: (hash) => getHistoryStore().update((l) => addSend(l, { hash, network: NET, tokenId: nativeToken(NET).id, from: ME, to: SHOP, amount: HALF.toString(), ...sentAt(), status: 'pending' })),
  });

const record = () => getActivityStore().get()[0];
const byId = (id: string) => getActivityStore().get().find((x) => x.id === id)!;
const notices = () => ended.map((r) => `${r.fn} ${stateLabel(r)}`);
const receiptAsks = (url: string) => chain.rpcs.get(url)!.calls.filter((m) => m === 'eth_getTransactionReceipt').length + (timedOut.get(url) ?? 0);
/** The receipts asked so far of each public RPC (rpcs[1] and rpcs[2]). */
const publicAsks = () => URLS.slice(1).map(receiptAsks);
/** Each public RPC was asked for receipts since `before` (publicAsks then): the vote looked. */
const askedSince = (before: number[]) => URLS.slice(1).forEach((url, i) => expect(receiptAsks(url)).toBeGreaterThan(before[i]));
const sendMode = (mode: SendMode) => {
  for (const rpc of chain.rpcs.values()) rpc.send = mode;
};
/** The network's drpc: rpcs[1] on Ethereum, Polygon and Sepolia, rpcs[2] on Base. */
const drpc = () => URLS.find((u) => u.includes('drpc'))!;
/** `url` answers as the chain is again. */
const honest = (url: string) => chain.rpc(url);
/** `url` has no receipt for any hash (a block behind, or as cloudflare-eth.com answers today). */
const noReceipts = (url: string) => (chain.rpcs.get(url)!.handlers.eth_getTransactionReceipt = () => ({ result: null }));
/** `url` counts the account's transactions as `n`, in blocks and pending alike (a count a block behind). */
const countsAt = (url: string, n: number) => (chain.rpcs.get(url)!.handlers.eth_getTransactionCount = () => ({ result: numberToHex(n) }));

const madeUpReceipt = (hash: Hex) => ({
  result: {
    transactionHash: hash, transactionIndex: '0x0', blockHash: `0x${'44'.repeat(32)}`, blockNumber: numberToHex(101n), from: ME, to: ME,
    cumulativeGasUsed: '0x5208', gasUsed: '0x5208', effectiveGasPrice: '0x1', contractAddress: null, logs: [], logsBloom: `0x${'00'.repeat(256)}`,
    status: '0x1', type: '0x2',
  },
});

/**
 * Makes one server lie: it hides every transaction that is really in a block (no receipt; 'latest' held at 7, so the
 * watcher sees the number still free) and answers a made-up 'success' receipt for any hash that is in no block. Its
 * eth_sendRawTransaction stays honest: a cancel for a used number gets "nonce too low" from it too.
 */
function lie(url: string) {
  const rpc = chain.rpcs.get(url)!;
  const honestCount = rpc.handlers.eth_getTransactionCount;
  rpc.handlers.eth_getTransactionCount = (params) => (params[1] === 'latest' ? { result: numberToHex(7) } : honestCount(params));
  rpc.handlers.eth_getTransactionReceipt = (params) => {
    const hash = params[0] as Hex;
    return chain.mined.has(hash) ? { result: null } : madeUpReceipt(hash);
  };
  return rpc;
}

/**
 * The PoC's liar, narrowed to one hash: `url` answers a made-up 'success' receipt for `hash` only, and none for any
 * other hash (its counts stay as lie() left them).
 */
const madeUpOnly = (url: string, hash: Hex) =>
  (chain.rpcs.get(url)!.handlers.eth_getTransactionReceipt = (params) => (params[0] === hash ? madeUpReceipt(hash) : { result: null }));

/**
 * `url` gives no receipt within its time-out: the transport's own TimeoutError, given at once here, so the tests that
 * use it show the end state only (in the app it would come after the public clients' 8 s; the vote stops waiting at
 * COUNT_WAIT_MS before that: see holdReceipts and the tests with a drpc that hangs).
 */
function timesOut(url: string) {
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const to = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const body = String(init?.body ?? '');
    if (to.startsWith(url) && body.includes('eth_getTransactionReceipt')) {
      timedOut.set(url, (timedOut.get(url) ?? 0) + 1);
      throw new TimeoutError({ body: JSON.parse(body) as Record<string, unknown>, url: to });
    }
    return inner(input, init);
  }) as typeof fetch;
}

/**
 * `url` sends nothing back for receipts, no answer and no error, until the test is over (a public RPC that hangs), or
 * for `ms` when given (one that is slow), then answers as it would. Real timers: the waits are measured. As with a real
 * fetch, a request its caller gives up on ends with an AbortError (viem's http transport does so at the public clients'
 * 8 s time-out, and then throws its TimeoutError). `asked`: how many receipts it was asked for.
 */
function holdReceipts(url: string, ms?: number): { asked: () => number } {
  let asked = 0;
  const waiting: (() => void)[] = [];
  const timers: ReturnType<typeof setTimeout>[] = [];
  const inner = globalThis.fetch;
  globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const to = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    if (to.startsWith(url) && String(init?.body ?? '').includes('eth_getTransactionReceipt')) {
      asked += 1;
      await new Promise<void>((go, no) => {
        waiting.push(go);
        if (ms !== undefined) timers.push(setTimeout(go, ms));
        init?.signal?.addEventListener('abort', () => no(Object.assign(new Error('This operation was aborted'), { name: 'AbortError' })));
      });
    }
    return inner(input, init);
  }) as typeof fetch;
  releaseHeld = () => {
    globalThis.fetch = inner;
    timers.forEach(clearTimeout);
    waiting.forEach((go) => go());
  };
  return { asked: () => asked };
}

/** How drpc fails, for receipts. */
const fails = {
  503: (url: string) => (chain.rpcs.get(url)!.handlers.eth_getTransactionReceipt = () => ({ httpStatus: 503, body: 'Service Unavailable' })),
  429: (url: string) => (chain.rpcs.get(url)!.handlers.eth_getTransactionReceipt = () => ({ httpStatus: 429 })),
  'time-out': timesOut,
};

/** The owner presses オンチェーンキャンセル (TxActionDialog: no PIN for a cancel); the toast says キャンセルを送りました. */
async function pressCancel(id: string) {
  const price = await quoteReplacement(id, 'cancel');
  expect(price).not.toBeNull();
  expect(await replaceTx(id, 'cancel', price!)).toBe('ok');
}

/** The looks before a cancel that only the usual client shows ends the record (audit A4 C368). `gap`: ms between them. */
async function threeLooks(gap = 0) {
  for (let i = 0; i < 3; i++) {
    await checkAll();
    expect(stateLabel(record())).toBe('取り消し中');
    if (gap) await new Promise((go) => setTimeout(go, gap));
  }
  expect(notices()).toEqual([]);
}

/** A payment no RPC took (every one 'down' for it), then its cancel, taken and put in a block: a cancel that really happened. */
async function realCancel(): Promise<TxRecord> {
  sendMode('down');
  const first = await pay();
  sendMode('ok');
  expect(chain.taken).toEqual([]);
  await pressCancel(first.id);
  chain.mine('success');
  const r = record();
  expect(r.cancelHash).toBeDefined();
  expect(chain.mined.get(r.cancelHash!)).toBe('success');
  expect(chain.mined.has(first.hash)).toBe(false);
  return r;
}

/**
 * The PoC: the payment is carried out (or, with 'reverted', gets into a block turned back); `liar` hides it (the send
 * screen ends 'slow', the watcher sees the number still free) and makes up a receipt for any hash in no block. The owner
 * presses オンチェーンキャンセル, which every RPC, the liar too, turns away ("nonce too low"): the cancel is in no pool
 * and never runs.
 */
async function pocCancel(liar: string, status: 'success' | 'reverted' = 'success') {
  const first = await pay();
  expect(first.outcome).toBe('accepted');
  chain.mine(status);
  const rpc = lie(liar);
  await expect(getClient(NET).getTransactionReceipt({ hash: first.hash })).rejects.toMatchObject({ name: 'TransactionReceiptNotFoundError' });
  await checkAll();
  expect(record()).toMatchObject({ state: 'sent', delivery: 'accepted' });
  const sendsBefore = rpc.calls.filter((m) => m === 'eth_sendRawTransaction').length;
  await pressCancel(first.id);
  expect(rpc.calls.filter((m) => m === 'eth_sendRawTransaction').length).toBe(sendsBefore + 1);
  expect(chain.pool).toEqual([]);
  expect(chain.taken).toEqual([first.raw]);
  return first;
}

describe.each(['ethereum', 'polygon'] as const)('A2-L25 on %s (drpc the one public RPC with receipts today): no false 取り消し on one server\'s word', (id) => {
  beforeEach(() => use(id));

  it('the PoC: rpcs[0] hides the paid payment and makes up a receipt for the cancel no RPC took: 取り消し中 (a tie with drpc), never 取り消し', async () => {
    await pocCancel(URLS[0]);
    for (let i = 0; i < 4; i++) await checkAll();
    expect(record().state).toBe('sent');
    expect(stateLabel(record())).toBe('取り消し中');
    expect(record().raws).toBeDefined(); // its bytes are kept while it is out
    expect(notices()).toEqual([]);
  });

  it('the PoC with the cancel pressed twice, rpcs[0] making up a receipt for the older cancel only: it goes to the vote too (any of its cancels, A2-L63): 取り消し中 (a tie with drpc), never 取り消し', async () => {
    const first = await pocCancel(URLS[0]);
    await pressCancel(first.id);
    const [older, newer] = cancelsOf(record());
    expect(newer).toBe(record().cancelHash);
    madeUpOnly(URLS[0], older);
    const before = publicAsks();
    for (let i = 0; i < 4; i++) await checkAll();
    expect(record().state).toBe('sent');
    expect(stateLabel(record())).toBe('取り消し中');
    expect(notices()).toEqual([]);
    askedSince(before);
  });

  it('documented residual: drpc makes up a receipt for the payment of a cancel that really happened: 取り消し中 while it does, 取り消し once it stops', async () => {
    const r = await realCancel();
    lie(drpc());
    for (let i = 0; i < 4; i++) await checkAll();
    expect(record().state).toBe('sent');
    expect(stateLabel(record())).toBe('取り消し中');
    expect(notices()).toEqual([]);
    honest(drpc());
    await checkAll();
    expect(record()).toMatchObject({ state: 'cancelled', mined: r.cancelHash });
    expect(notices()).toEqual(['送金 取り消し']);
  });
});

describe('A2-L25 on Base, whose public RPCs all serve receipts: they outvote one server', () => {
  beforeEach(() => use('base'));

  it('the PoC: rpcs[0] hides the paid payment and makes up a receipt for the cancel no RPC took: 完了 with the payment', async () => {
    const first = await pocCancel(URLS[0]);
    await checkAll();
    expect(record()).toMatchObject({ state: 'done', mined: first.hash });
    expect(stateLabel(record())).toBe('完了');
    expect(notices()).toEqual(['送金 完了']);
    // No own endpoint to mark: the band is for the owner's own (audit H3).
    expect(rpcDisagreed(NET)).toBe(false);
  });

  it('the PoC with the cancel pressed twice, rpcs[0] making up a receipt for the older cancel only: it goes to the vote too (any of its cancels, A2-L63): 完了 with the payment', async () => {
    const first = await pocCancel(URLS[0]);
    await pressCancel(first.id);
    const [older, newer] = cancelsOf(record());
    expect(newer).toBe(record().cancelHash);
    madeUpOnly(URLS[0], older);
    const before = publicAsks();
    await checkAll();
    expect(record()).toMatchObject({ state: 'done', mined: first.hash });
    expect(stateLabel(record())).toBe('完了');
    expect(notices()).toEqual(['送金 完了']);
    askedSince(before);
  });

  it('the PoC with the payment turned back in its block: 失敗 with the payment, as both public RPCs show it', async () => {
    const first = await pocCancel(URLS[0], 'reverted');
    expect(chain.mined.get(first.hash)).toBe('reverted');
    await checkAll();
    expect(record()).toMatchObject({ state: 'failed', mined: first.hash });
    expect(stateLabel(record())).toBe('失敗');
    expect(notices()).toEqual(['送金 失敗']);
  });

  it('the vote tells the number allocator: the next payment, sent while the public RPCs still count the number as free, gets the next number and reaches the pool', async () => {
    const first = await pocCancel(URLS[0]);
    await checkAll();
    expect(byId(first.id)).toMatchObject({ state: 'done', mined: first.hash, nonce: 7 });
    // The attack is over; the public RPCs' counts are a block behind (7, in blocks and pending), and so the lower middle
    // of the three counts is 7, the payment's own number.
    honest(URLS[0]);
    for (const url of URLS.slice(1)) countsAt(url, 7);
    const next = await pay();
    expect(next.nonce).toBe(8);
    expect(next.outcome).toBe('accepted');
    expect(chain.pool).toEqual([next.raw]);
  });

  it("the owner's own endpoint as the liar: 完了 with the payment, and the own endpoint is marked as having disagreed (audit H3)", async () => {
    grant('rpc.set');
    await setRpcUrl(NET, OWN);
    expect(rpcUrlFor(NET)).toBe(OWN);
    const first = await pocCancel(OWN);
    await checkAll();
    expect(record()).toMatchObject({ state: 'done', mined: first.hash });
    expect(notices()).toEqual(['送金 完了']);
    expect(rpcDisagreed(NET)).toBe(true);
  });

  it('a tie: the usual client shows the cancel, rpcs[1] the payment, rpcs[2] cannot be asked: 取り消し中 over several looks, 完了 once rpcs[2] answers', async () => {
    const first = await pocCancel(URLS[0]);
    fails[503](URLS[2]);
    for (let i = 0; i < 4; i++) await checkAll();
    expect(record().state).toBe('sent');
    expect(stateLabel(record())).toBe('取り消し中');
    expect(notices()).toEqual([]);
    honest(URLS[2]);
    await checkAll();
    expect(record()).toMatchObject({ state: 'done', mined: first.hash });
    expect(notices()).toEqual(['送金 完了']);
  });

  it('one lying public RPC does not hold a real cancel: drpc (rpcs[2]) makes up a receipt for the payment, the usual client and rpcs[1] show the cancel: 取り消し on the first look', async () => {
    const r = await realCancel();
    lie(drpc());
    await checkAll();
    expect(record()).toMatchObject({ state: 'cancelled', mined: r.cancelHash });
    expect(notices()).toEqual(['送金 取り消し']);
  });

  it('not covered (as before): a receipt the usual client makes up for the cancel before anything is in a block: 取り消し, since no public RPC shows a receipt then', async () => {
    const first = await pay();
    expect(chain.pool).toEqual([first.raw]);
    lie(URLS[0]);
    await pressCancel(first.id);
    const cancelHash = record().cancelHash;
    await threeLooks();
    await checkAll();
    // Marked: the notice about paying twice stays (useTwin.a4i184.test.tsx), also after the app was opened again.
    expect(record()).toMatchObject({ state: 'cancelled', mined: cancelHash, oneSaid: true });
    expect(parseActivity(JSON.stringify([record()]))).toEqual([record()]);
    // The payment it says was stopped is still in the pool, and gets in.
    expect(chain.pool).toEqual([first.raw]);
    chain.mine('success');
    expect(chain.mined.get(first.hash)).toBe('success');
  });
});

describe.each(['ethereum', 'polygon', 'base'] as const)("A2-L25 documented residual on %s: one server with two looks, through the usual client's fallback", (id) => {
  beforeEach(() => use(id));

  it('rpcs[0] (publicnode) answers errors, receipts included, so the usual client answers from rpcs[1]; rpcs[1] hides the paid payment and makes up a receipt for the cancel: 取り消し, as before the vote', async () => {
    refuseAll(URLS[0], 503, 'Service Unavailable');
    const first = await pocCancel(URLS[1]);
    const cancelHash = record().cancelHash;
    const asked = [receiptAsks(URLS[0]), receiptAsks(URLS[1])];
    await checkAll();
    expect(record()).toMatchObject({ state: 'cancelled', mined: cancelHash });
    expect(notices()).toEqual(['送金 取り消し']);
    // What really happened: the payment is in a block.
    expect(chain.mined.get(first.hash)).toBe('success');
    // The usual client asked rpcs[0], took rpcs[1]'s answer, and the vote asked rpcs[1] again (both hashes).
    expect(receiptAsks(URLS[0])).toBeGreaterThan(asked[0]);
    expect(receiptAsks(URLS[1]) - asked[1]).toBeGreaterThanOrEqual(3);
  });
});

describe("A2-L25 on Sepolia, a test network, whose one public RPC that answers today is rpcs[0], the usual client's own server", () => {
  beforeEach(() => use('sepolia'));

  it("documented residual: the PoC still ends 取り消し on rpcs[0]'s word (the usual client's server, asked again as a public RPC), as before (a test network)", async () => {
    await pocCancel(URLS[0]);
    await checkAll();
    expect(record().state).toBe('cancelled');
    expect(notices()).toEqual(['送金 取り消し']);
  });
});

describe.each(BUILT_IN)('A2-L25 controls on %s, its RPCs as they answer today: a cancel that really got in', (id) => {
  beforeEach(() => use(id));

  it('honest RPCs: 取り消し on the first look (the public RPCs asked too)', async () => {
    const r = await realCancel();
    const before = publicAsks();
    await checkAll();
    expect(record()).toMatchObject({ state: 'cancelled', mined: r.cancelHash });
    expect(record()).not.toHaveProperty('oneSaid');
    expect(stateLabel(record())).toBe('取り消し');
    expect(notices()).toEqual(['送金 取り消し']);
    askedSince(before);
  });

  it('the public RPCs a block behind (no receipt yet for any hash): looked at again, and marked when they never show it', async () => {
    const r = await realCancel();
    for (const i of SERVING[id]) noReceipts(URLS[i]);
    const before = publicAsks();
    if (id !== 'sepolia') await threeLooks();
    await checkAll();
    expect(record()).toMatchObject({ state: 'cancelled', mined: r.cancelHash, ...(id !== 'sepolia' ? { oneSaid: true } : null) });
    expect(notices()).toEqual(['送金 取り消し']);
    askedSince(before);
  });
});

it('A4 C368: the public RPCs only a block behind when the cancel gets in: 取り消し once one shows it, without the mark', async () => {
  use('ethereum');
  const r = await realCancel();
  noReceipts(drpc());
  await checkAll();
  expect(stateLabel(record())).toBe('取り消し中');
  honest(drpc());
  await checkAll();
  expect(record()).toMatchObject({ state: 'cancelled', mined: r.cancelHash });
  expect(record()).not.toHaveProperty('oneSaid');
});

describe.each(['ethereum', 'polygon', 'base'] as const)('A2-L25 controls on %s while drpc fails: 取り消し (on Base, where another shows it, on the first look)', (id) => {
  beforeEach(() => use(id));

  it.each(['503', '429', 'time-out'] as const)('drpc: %s for receipts', async (how) => {
    const r = await realCancel();
    fails[how](drpc());
    const before = publicAsks();
    if (id !== 'base') await threeLooks();
    await checkAll();
    expect(record()).toMatchObject({ state: 'cancelled', mined: r.cancelHash });
    expect(notices()).toEqual(['送金 取り消し']);
    askedSince(before);
  });

  it('drpc: no receipt for any hash (as cloudflare-eth.com answers today)', async () => {
    const r = await realCancel();
    noReceipts(drpc());
    const before = publicAsks();
    if (id !== 'base') await threeLooks();
    await checkAll();
    expect(record()).toMatchObject({ state: 'cancelled', mined: r.cancelHash });
    expect(notices()).toEqual(['送金 取り消し']);
    askedSince(before);
  });
});

describe.each(['ethereum', 'polygon', 'base'] as const)('A2-L25 on %s while drpc hangs (sends no answer at all): the vote waits for it COUNT_WAIT_MS at most', (id) => {
  beforeEach(() => use(id));

  it("a cancel that really got in: 取り消し, as before, once COUNT_WAIT_MS (1.5 s) is over, not after the public client's 8 s time-out", async () => {
    const r = await realCancel();
    const held = holdReceipts(drpc());
    if (id !== 'base') await threeLooks();
    const t0 = Date.now();
    await checkAll();
    const took = Date.now() - t0;
    expect(record()).toMatchObject({ state: 'cancelled', mined: r.cancelHash });
    expect(notices()).toEqual(['送金 取り消し']);
    // drpc was asked, and held the look until the wait was over.
    expect(held.asked()).toBeGreaterThan(0);
    expect(took).toBeGreaterThanOrEqual(COUNT_WAIT_MS - 100);
    expect(took).toBeLessThan(3_000);
  }, 30_000);
});

describe("A2-L25 on Ethereum: the wait's price (accepted), pinned", () => {
  beforeEach(() => use('ethereum'));

  it("the PoC while drpc, honest, answers later than COUNT_WAIT_MS: its answer is no answer, and the usual client's word ends it 取り消し, as before the vote", async () => {
    const first = await pocCancel(URLS[0]);
    const cancelHash = record().cancelHash;
    const held = holdReceipts(drpc(), 2_500);
    // Each look starts after the one before's held asks are answered, as the watcher's do (3 s apart).
    await threeLooks(1_500);
    const t0 = Date.now();
    await checkAll();
    const took = Date.now() - t0;
    expect(record()).toMatchObject({ state: 'cancelled', mined: cancelHash, oneSaid: true });
    expect(notices()).toEqual(['送金 取り消し']);
    expect(held.asked()).toBeGreaterThan(0);
    expect(took).toBeLessThan(2_500);
    // What really happened: the payment is in a block.
    expect(chain.mined.get(first.hash)).toBe('success');
  }, 30_000);
});

describe("A2-L25 on Base: the wait's price (accepted, attack-only), pinned", () => {
  beforeEach(() => use('base'));

  it('accepted price (attack-only): rpcs[1] makes up a receipt for the payment of a cancel that really got in while drpc, honest, answers later than COUNT_WAIT_MS: 取り消し中 (a tie) look after look, where drpc used to outvote it; 取り消し once drpc answers in time', async () => {
    const r = await realCancel();
    lie(URLS[1]);
    const held = holdReceipts(drpc(), 2_500);
    for (let i = 0; i < 2; i++) {
      // The second look starts after the first look's held asks are answered (2.5 s after they were made): one still
      // held would be handed to the second look by viem's dedupe, in time for it.
      if (i) await new Promise((go) => setTimeout(go, 1_500));
      const asked = held.asked();
      const t0 = Date.now();
      await checkAll();
      const took = Date.now() - t0;
      expect(record().state).toBe('sent');
      expect(stateLabel(record())).toBe('取り消し中');
      // drpc was asked anew in this look, and its answer was not waited for.
      expect(held.asked()).toBeGreaterThan(asked);
      expect(took).toBeLessThan(2_500);
    }
    expect(notices()).toEqual([]);
    // drpc answers in time again: the cancel has two looks to one.
    releaseHeld!();
    await checkAll();
    expect(record()).toMatchObject({ state: 'cancelled', mined: r.cancelHash });
    expect(notices()).toEqual(['送金 取り消し']);
  }, 30_000);
});

describe.each<NetworkId>(['local', GAME.id])('A2-L25 controls on %s, which has no public RPC of its own', (id) => {
  beforeEach(() => {
    setCustomNetworks([GAME]);
    use(id);
  });
  afterEach(() => setCustomNetworks([]));

  it("its one RPC is the usual client's: not asked again as if it were a second look; 取り消し on the first look, as before", async () => {
    const r = await realCancel();
    const before = receiptAsks(URLS[0]);
    await checkAll();
    expect(record()).toMatchObject({ state: 'cancelled', mined: r.cancelHash });
    expect(receiptAsks(URLS[0])).toBe(before + 1);
  });
});

describe('A2-L25 control from the PoC, on Ethereum', () => {
  beforeEach(() => use('ethereum'));

  it('honest RPCs, the payment in a block before the cancel is pressed: もうブロックに入っていました (gone), 完了', async () => {
    const first = await pay();
    chain.mine('success');
    const price = await quoteReplacement(first.id, 'cancel');
    expect(await replaceTx(first.id, 'cancel', price!)).toBe('gone');
    expect(record()).toMatchObject({ state: 'done', mined: first.hash });
    expect(notices()).toEqual(['送金 完了']);
  });
});

describe("seenBy (A2-L42's, shared by the cancel's vote): one public RPC's look at a record's hashes", () => {
  const A = `0x${'0a'.repeat(32)}` as Hex;
  const B = `0x${'0b'.repeat(32)}` as Hex;
  const none = (hash: Hex) => new TransactionReceiptNotFoundError({ hash });
  const down = () => new Error('HTTP request failed. Status: 503');
  /** An RPC that answers each hash with what `said` gives for it (an Error is thrown). */
  const rpc = (...said: [Hex, unknown][]) => {
    const by = new Map(said);
    return {
      getTransactionReceipt: async ({ hash }: { hash: Hex }) => {
        const x = by.get(hash);
        if (x instanceof Error) throw x;
        return x;
      },
    } as unknown as ChainClient;
  };

  it('asks for every hash at once, so a slow RPC costs one wait, not one per hash', async () => {
    const asked: Hex[] = [];
    const answers = new Map<Hex, { ok: (v: unknown) => void; no: (e: unknown) => void }>();
    const slow = {
      getTransactionReceipt: ({ hash }: { hash: Hex }) => {
        asked.push(hash);
        return new Promise((ok, no) => answers.set(hash, { ok, no }));
      },
    } as unknown as ChainClient;
    const seen = seenBy(slow, [A, B]);
    await new Promise((r) => setTimeout(r, 0));
    expect(asked).toEqual([A, B]);
    answers.get(A)!.no(none(A));
    answers.get(B)!.ok({ status: 'success' });
    await expect(seen).resolves.toEqual({ hash: B, status: 'success' });
  });

  it('the first hash, in order, that it has a receipt for; null when it has none; undefined when it has none and could not be asked about one', async () => {
    expect(await seenBy(rpc([A, { status: 'reverted' }], [B, { status: 'success' }]), [A, B])).toEqual({ hash: A, status: 'reverted' });
    expect(await seenBy(rpc([A, none(A)], [B, { status: 'success' }]), [A, B])).toEqual({ hash: B, status: 'success' });
    expect(await seenBy(rpc([A, none(A)], [B, none(B)]), [A, B])).toBeNull();
    expect(await seenBy(rpc([A, down()], [B, none(B)]), [A, B])).toBeUndefined();
    // Of the hashes signed for one number, one at most is in a block: a receipt is the RPC's whole answer, also when it
    // could not be asked about another of them.
    expect(await seenBy(rpc([A, down()], [B, { status: 'success' }]), [A, B])).toEqual({ hash: B, status: 'success' });
  });
});
