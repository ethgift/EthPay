import { act, renderHook } from '@testing-library/react-native';
import type { Address, Hex } from 'viem';

import { stateLabel } from '@/core/activity/activity';
import type { Network } from '@/core/chain/networks';
import { clockNow } from '@/core/guard/clock';
import type { SendRecord } from '@/core/history/history';
import { couponNeedsAuth } from '@/core/shop/couponBudget';
import type { Token } from '@/core/tokens/registry';

import { couponAgainQuestion, useCouponSend } from '../couponSend';
import { checkAll, getActivityStore, keptCall, replaceTx, resetTxActivity, setTxSigner } from '../txActivity';
import { markUnlocked, trustedNow } from '../unlockClock';

/**
 * 「もう一度確かめる」 on a coupon that is slow (audit A2-L63; adapted from the proof of concept
 * docs/security/poc/2026-12-11/tests/F15-03-code/couponTwice3.test.ts). A second coupon is signed only when the line
 * has given the first up after its own looks (送れず, or a cancel took its place) and enough RPCs (two, or a network's
 * only one) say plainly that it is in no block and its number is used: a call that failed says nothing. A coupon in a
 * block, by itself or by a faster one made in 「進行中」, is waited for, never signed again; a cancel of it never counts
 * as the coupon, whichever of its cancels got in. useCouponSend, the line (txActivity, with its number allocator and
 * replaceTx), couponNeedsAuth and the history rules are the real code; the stand-ins are those of couponSend.test.ts.
 */
const ME = '0xf39Fd6e51aad88F6F4ce6aB8827279cffFb92266' as Address;
const ALICE = '0x70997970C51812dc3A010C7d01b50e0d17dc79C8' as Address;
const RAW1 = '0x02abcdef' as Hex;
const HASH1 = `0x${'cd'.repeat(32)}` as Hex;
const RAW2 = '0x02beef' as Hex;
const HASH2 = `0x${'ef'.repeat(32)}` as Hex;
/** Also for number 7: the coupon made faster in 「進行中」, a cancel of it (and one sent again), and a transaction this app did not send. */
const FAST = `0x${'fa'.repeat(32)}` as Hex;
const CANCEL = `0x${'ca'.repeat(32)}` as Hex;
const CANCEL2 = `0x${'c2'.repeat(32)}` as Hex;
const OTHER = `0x${'0b'.repeat(32)}` as Hex;
/** The cancels signed in 「進行中」 (txActivity replaceTx: nothing, to oneself), in turn. */
const CANCELS = [
  { raw: '0x02ca01' as Hex, hash: CANCEL },
  { raw: '0x02ca02' as Hex, hash: CANCEL2 },
];

class NotFound extends Error {
  name = 'TransactionReceiptNotFoundError';
}

/**
 * Number 7 on the chain: whether the first coupon is in a pool (`out`), and which transaction with it is in a block
 * (`at7`). `refuse`: bytes every RPC turns away (the account cannot pay their fee).
 */
const mockChain = { out: false, at7: null as Hex | null, refuse: null as Hex | null };
const count = () => (mockChain.at7 ? 8 : 7);
const pending = () => (mockChain.out || mockChain.at7 ? 8 : 7);
const take = (raw: Hex) => {
  if (raw === mockChain.refuse) throw new Error('insufficient funds for gas * price + value');
  if (raw === RAW1) mockChain.out = true;
  return raw === RAW1 ? HASH1 : HASH2;
};
/**
 * Whether the wallet's usual client (the line's looks) hands over the receipt of what is in a block; `as`: of that
 * hash instead (a client that says otherwise than the public RPCs).
 */
const mockSeen = { value: false, as: null as Hex | null };
/** The wallet's usual client (getClient): the allocator's counts, and the line's looks. */
const mockClient = {
  getTransactionCount: jest.fn(async ({ blockTag }: { blockTag: 'pending' | 'latest' }) => (blockTag === 'pending' ? pending() : count())),
  sendRawTransaction: jest.fn(async ({ serializedTransaction }: { serializedTransaction: Hex }) => take(serializedTransaction)),
  getTransactionReceipt: jest.fn(async ({ hash }: { hash: Hex }): Promise<unknown> => {
    if (mockSeen.value && hash === (mockSeen.as ?? mockChain.at7)) return { status: 'success', blockNumber: 1n };
    throw new NotFound('none');
  }),
};
type Rpc = { getTransactionCount: jest.Mock; sendRawTransaction: jest.Mock; getTransactionReceipt: jest.Mock };
/** One RPC of the network (opinions): what it says of a receipt, and its count of the account's transactions in blocks. */
const rpc = (receipt: (hash: Hex) => Promise<unknown>, latest: () => Promise<number>): Rpc => ({
  getTransactionCount: jest.fn(async () => latest()),
  sendRawTransaction: jest.fn(async ({ serializedTransaction }: { serializedTransaction: Hex }) => take(serializedTransaction)),
  getTransactionReceipt: jest.fn(async ({ hash }: { hash: Hex }) => receipt(hash)),
});
/** An RPC that answers truly. */
const ok = async (hash: Hex) => {
  if (hash === mockChain.at7) return { status: 'success' };
  throw new NotFound('none');
};
/** One with no receipt to give, whatever is in a block (a server a block behind, behind a load balancer). */
const none = async () => Promise.reject(new NotFound('none'));
const counts = async () => count();
const unreachable = () => Promise.reject(new Error('The request took too long to respond.'));
const limited = () => Promise.reject(new Error('HTTP request failed. Status: 429'));
const mockOpinions = { list: [] as Rpc[] };
/** The network's public RPCs (publicOpinions: rpcs[1] and rpcs[2]), which the line may ask too. None unless a test says. */
const mockPublic = { list: [] as Rpc[] };

jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d };
});
const mockHistory = { value: [] as SendRecord[] };
jest.mock('../opinions', () => ({ publicOpinions: () => mockPublic.list, opinions: () => mockOpinions.list }));
jest.mock('../chainState', () => ({
  getClient: () => mockClient,
  getHistoryStore: () => ({ get: () => mockHistory.value, update: (fn: (l: SendRecord[]) => SendRecord[]) => (mockHistory.value = fn(mockHistory.value)) }),
}));
jest.mock('../protectedStores', () => {
  const { valueMac, valueMacHolds } = jest.requireActual('@/core/integrity/signed');
  const key = new Uint8Array(32).fill(7);
  return {
    getLimitsStore: () => ({ get: () => ({}) }),
    getContactsStore: () => ({ get: () => [] }),
    macOf: (l: string, v: unknown) => valueMac(key, l, v),
    macHolds: (l: string, v: unknown, m: unknown) => valueMacHolds(key, l, v, m),
  };
});
const mockAuthorize = jest.fn(async (_q: string) => true);
jest.mock('../AuthProvider', () => ({ useAuthorize: () => (q: string) => mockAuthorize(q) }));
const mockWallet = { withSigningKey: jest.fn() };
jest.mock('../WalletProvider', () => ({ useWallet: () => mockWallet }));
type Signing = { nonce: number; tx: { to: Address } };
const mockCancels = { signed: 0 };
const mockSign = jest.fn(async (_w: unknown, p: Signing) => {
  if (p.tx.to.toLowerCase() === ME.toLowerCase()) return CANCELS[mockCancels.signed++];
  return p.nonce === 7 ? { raw: RAW1, hash: HASH1 } : { raw: RAW2, hash: HASH2 };
});
jest.mock('../requestFlow', () => ({ signForNonce: (w: unknown, p: Signing) => mockSign(w, p), recordSent: jest.fn() }));
jest.mock('../feeQuote', () => ({ guardedQuote: async () => ({ gas: 60000n, maxFeePerGas: 1n, maxPriorityFeePerGas: 1n, maxFee: 60000n }) }));
type Outcome = 'confirmed' | 'pending';
/** What the wait for a hash's receipt on the usual client comes to (waitForOutcome). */
const mockOutcome = jest.fn(async (_hash: Hex): Promise<Outcome> => 'pending');
jest.mock('@/core/tokens/transfer', () => ({ ...jest.requireActual('@/core/tokens/transfer'), waitForOutcome: (_client: unknown, hash: Hex) => mockOutcome(hash) }));

const STAMP: Token = { id: 'polygon:0xe7f1', network: 'polygon', symbol: 'STAMP', note: '', decimals: 0, address: '0xe7f1725E7734CE288F8367e1Bb143E90bb3F0512', mark: 'S' };
const network = { id: 'polygon', name: 'Polygon', chain: { id: 137 } } as unknown as Network;
let orders = 0;

beforeEach(() => {
  markUnlocked(clockNow());
  jest.clearAllMocks();
  mockHistory.value = [];
  Object.assign(mockChain, { out: false, at7: null, refuse: null });
  mockCancels.signed = 0;
  mockSeen.value = false;
  mockSeen.as = null;
  mockOpinions.list = [];
  mockPublic.list = [];
  mockOutcome.mockImplementation(async () => 'pending');
  resetTxActivity();
  getActivityStore().update(() => []);
});

/** The swipe: the coupon (number 7) goes out and is not in a block within the wait (「送りました。まだ確定していません」). */
async function swipeThenSlow(p: { perDay: number; held: boolean }) {
  const order = `0xpay${++orders}`; // one payment: the same order on every render
  const hook = await renderHook(() => useCouponSend({ network, account: { id: 'a1', address: ME }, token: STAMP, to: ALICE, payer: ALICE, amount: 2n, perDay: p.perDay, held: p.held, order }));
  await act(async () => {
    await hook.result.current.send();
  });
  expect(hook.result.current.phase).toEqual({ kind: 'slow', hash: HASH1 });
  return hook;
}

/** The line's own looks (the app's watcher, every 3 seconds). */
async function lineLooks(n = 3) {
  await act(async () => {
    for (let i = 0; i < n; i++) await checkAll();
  });
}

/** The plain 「もう一度確かめる」 button (no swipe, no proof). What is waited for then gets in, unless `outcome` says otherwise. */
async function lookAgainButton(hook: Awaited<ReturnType<typeof swipeThenSlow>>, outcome: (hash: Hex) => Outcome = () => 'confirmed') {
  mockOutcome.mockImplementation(async (hash) => outcome(hash));
  await act(async () => {
    await hook.result.current.send();
  });
}

/** The owner's 「手数料を上げて速くする」 or cancel in 「進行中」 (txActivity replaceTx): signed for number 7, added to the coupon's record. */
const replacedBy = (hash: Hex, cancel = false) =>
  getActivityStore().update((l) => l.map((x) => (x.nonce === 7 ? { ...x, hashes: [...x.hashes, hash], ...(cancel ? { cancelHash: hash } : null) } : x)));

/** The owner's 「オンチェーンキャンセル」, then 「もう一度キャンセルを送る」, in 「進行中」: the line's own replaceTx, while the wallet is open. */
async function cancelInList() {
  setTxSigner({ withSigningKey: mockWallet.withSigningKey, accountIdOf: (a) => (a.toLowerCase() === ME.toLowerCase() ? 'a1' : undefined) });
  const id = line()[0].id;
  let result: string | undefined;
  await act(async () => {
    result = await replaceTx(id, 'cancel', { gas: 21_000n, maxFeePerGas: 2n, maxPriorityFeePerGas: 2n, maxFee: 42_000n });
  });
  return result;
}

/** The numbers coupons were signed for (a cancel made in 「進行中」 is no coupon). */
const nonces = () => mockSign.mock.calls.filter((c) => c[1].tx.to.toLowerCase() !== ME.toLowerCase()).map((c) => c[1].nonce);
const line = () => getActivityStore().get();
/** The bytes the RPCs were given, in order. */
const sentBytes = () =>
  mockOpinions.list
    .flatMap((r) => r.sendRawTransaction.mock.calls.map((c, i) => ({ at: r.sendRawTransaction.mock.invocationCallOrder[i], raw: c[0].serializedTransaction as Hex })))
    .sort((a, b) => a.at - b.at)
    .map((x) => x.raw);

describe('a coupon looked at again is signed anew only when its number was surely taken (audit A2-L63)', () => {
  it('three RPCs, the coupon in a block, none hands over its receipt on that look: no second coupon, even when the line gave it up', async () => {
    mockOpinions.list = [
      rpc(unreachable, unreachable), // unreachable for that moment
      rpc(none, counts), // load-balanced: no receipt, the count up to date
      rpc(limited, limited), // rate-limited
    ];
    const hook = await swipeThenSlow({ perDay: 50, held: true });
    mockChain.at7 = HASH1;
    // The line's own client does not see the receipt either, and gives the coupon up after its looks.
    await lineLooks();
    expect(line()[0].state).toBe('lost');
    await lookAgainButton(hook);
    expect(nonces()).toEqual([7]);
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockHistory.value.map((x) => [x.hash, x.status])).toEqual([[HASH1, 'confirmed']]);
    expect(hook.result.current.phase).toEqual({ kind: 'done', hash: HASH1 });
  });

  it('any one RPC handing over its receipt is enough to say it is in a block: nothing new is signed', async () => {
    mockOpinions.list = [rpc(unreachable, unreachable), rpc(none, counts), rpc(ok, counts)];
    const hook = await swipeThenSlow({ perDay: 50, held: true });
    mockChain.at7 = HASH1;
    await lookAgainButton(hook);
    expect(nonces()).toEqual([7]);
    expect(hook.result.current.phase).toEqual({ kind: 'done', hash: HASH1 });
  });

  it('a network with one RPC: a receipt call that failed on that look is not "no receipt"', async () => {
    let calls = 0;
    mockOpinions.list = [rpc(async (hash) => (++calls === 1 ? limited() : ok(hash)), counts)];
    const hook = await swipeThenSlow({ perDay: 50, held: false });
    mockChain.at7 = HASH1;
    await lineLooks();
    await lookAgainButton(hook);
    expect(nonces()).toEqual([7]);
    expect(mockHistory.value.map((x) => x.status)).toEqual(['confirmed']);
  });

  it('perDay 1: no second coupon on the swipe alone, and the one that went is counted', async () => {
    mockOpinions.list = [rpc(async (hash) => (mockChain.at7 ? limited() : ok(hash)), counts)];
    const hook = await swipeThenSlow({ perDay: 1, held: false });
    mockChain.at7 = HASH1;
    await lineLooks();
    await lookAgainButton(hook);
    expect(nonces()).toEqual([7]);
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(mockHistory.value.filter((s) => s.status !== 'replaced')).toHaveLength(1);
    // The next coupon asks: the day's one is used.
    expect(couponNeedsAuth({ perDay: 1, held: false, history: mockHistory.value, tokenId: STAMP.id, to: ALICE, payer: null, amount: 2n, now: trustedNow() })).toBe(true);
  });

  it("the coupon's row is marked as not from the send screens, so its recipient is not made known (D126, cross-lane review)", async () => {
    mockOpinions.list = [rpc(async (hash) => (mockChain.at7 ? limited() : ok(hash)), counts)];
    const hook = await swipeThenSlow({ perDay: 1, held: false });
    mockChain.at7 = HASH1;
    await lineLooks();
    await lookAgainButton(hook);
    const rows = mockHistory.value.filter((s) => s.status !== 'replaced');
    expect(rows).toHaveLength(1);
    expect(rows[0].fromSite).toBe(true);
  });

  it('the line has it in a block: no second coupon, whatever the RPCs say of its hash', async () => {
    mockOpinions.list = [rpc(none, counts)];
    const hook = await swipeThenSlow({ perDay: 50, held: false });
    mockChain.at7 = HASH1;
    mockSeen.value = true;
    await lineLooks(1);
    expect(line()[0]).toMatchObject({ state: 'done', mined: HASH1 });
    const before = sentBytes().length;
    await lookAgainButton(hook);
    expect(nonces()).toEqual([7]);
    // In a block: not sent again either.
    expect(sentBytes().slice(before)).toEqual([]);
    expect(hook.result.current.phase).toEqual({ kind: 'done', hash: HASH1 });
  });

  it('its number used by another transaction, as the line and two RPCs say plainly: signed anew, as before', async () => {
    mockOpinions.list = [rpc(ok, counts), rpc(unreachable, unreachable), rpc(ok, counts)];
    const hook = await swipeThenSlow({ perDay: 50, held: false });
    mockChain.at7 = OTHER;
    // Before the line has given it up, it is only looked for again: its own bytes go out once more.
    const before = sentBytes().length;
    await lookAgainButton(hook, () => 'pending');
    expect(nonces()).toEqual([7]);
    expect(sentBytes().slice(before)).toEqual([RAW1, RAW1, RAW1]);
    expect(hook.result.current.phase).toEqual({ kind: 'slow', hash: HASH1 });
    await lineLooks();
    expect(line()[0].state).toBe('lost');
    await lookAgainButton(hook);
    expect(nonces()).toEqual([7, 8]);
    expect(mockHistory.value).toMatchObject([
      { hash: HASH2, status: 'confirmed' },
      { hash: HASH1, status: 'replaced' },
    ]);
    expect(hook.result.current.phase).toEqual({ kind: 'done', hash: HASH2 });
  });

  it('made faster in 「進行中」 and in a block by the faster one: 配りました, with one coupon and one ask', async () => {
    mockOpinions.list = [rpc(ok, counts), rpc(ok, counts), rpc(ok, counts)];
    // perDay 0: every coupon signed asks.
    const hook = await swipeThenSlow({ perDay: 0, held: false });
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    replacedBy(FAST);
    mockChain.at7 = FAST;
    mockSeen.value = true;
    await lineLooks(1);
    expect(line()[0]).toMatchObject({ state: 'done', mined: FAST });
    // Only the faster one is in a block: the first coupon's own hash never will be.
    const before = sentBytes().length;
    await lookAgainButton(hook, (hash) => (hash === HASH1 ? 'pending' : 'confirmed'));
    expect(hook.result.current.phase).toEqual({ kind: 'done', hash: FAST });
    expect(nonces()).toEqual([7]);
    expect(sentBytes().slice(before)).toEqual([]);
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    // The history's row (by the first hash) says it went.
    expect(mockHistory.value.map((x) => [x.hash, x.status])).toEqual([[HASH1, 'confirmed']]);
  });

  it('cancelled in 「進行中」 while no RPC answers plainly: its own bytes go out again and it stays slow, never 配りました by the cancel', async () => {
    mockOpinions.list = [rpc(limited, counts), rpc(unreachable, unreachable), rpc(limited, counts)];
    const hook = await swipeThenSlow({ perDay: 50, held: false });
    replacedBy(CANCEL, true);
    mockChain.at7 = CANCEL;
    mockSeen.value = true;
    await lineLooks(1);
    expect(line()[0]).toMatchObject({ state: 'cancelled', mined: CANCEL });
    // The cancel is in a block; the coupon never will be.
    const before = sentBytes().length;
    await lookAgainButton(hook, (hash) => (hash === HASH1 ? 'pending' : 'confirmed'));
    expect(nonces()).toEqual([7]);
    expect(sentBytes().slice(before)).toEqual([RAW1, RAW1, RAW1]);
    expect(hook.result.current.phase).toEqual({ kind: 'slow', hash: HASH1 });
    expect(mockHistory.value.map((x) => [x.hash, x.status])).toEqual([[HASH1, 'pending']]);

    // Once two RPCs say plainly that it is in no block and its number is used, it is signed anew, as before.
    mockOpinions.list = [rpc(ok, counts), rpc(unreachable, unreachable), rpc(ok, counts)];
    await lookAgainButton(hook);
    expect(nonces()).toEqual([7, 8]);
    expect(hook.result.current.phase).toEqual({ kind: 'done', hash: HASH2 });
  });

  it('cancelled in 「進行中」, the cancel sent again, and the first cancel is the one in a block: 取り消し, never 配りました by it', async () => {
    mockOpinions.list = [rpc(limited, counts), rpc(unreachable, unreachable), rpc(limited, counts)];
    const hook = await swipeThenSlow({ perDay: 50, held: false });
    expect(await cancelInList()).toBe('ok');
    // 「もう一度キャンセルを送る」
    expect(await cancelInList()).toBe('ok');
    expect(line()[0]).toMatchObject({ hashes: [HASH1, CANCEL, CANCEL2], cancelHash: CANCEL2 });
    mockChain.at7 = CANCEL;
    mockSeen.value = true;
    await lineLooks(1);
    expect(line()[0]).toMatchObject({ state: 'cancelled', mined: CANCEL });
    // No RPC answers plainly yet: its own bytes go out again, and it stays slow.
    const before = sentBytes().length;
    await lookAgainButton(hook, (hash) => (hash === HASH1 ? 'pending' : 'confirmed'));
    expect(sentBytes().slice(before)).toEqual([RAW1, RAW1, RAW1]);
    expect(hook.result.current.phase).toEqual({ kind: 'slow', hash: HASH1 });
    expect(mockHistory.value.map((x) => [x.hash, x.status])).toEqual([[HASH1, 'pending']]);

    // Two RPCs say plainly that it is in no block and its number is used (asked of the coupon, not of the cancels): signed anew, as for one cancel.
    mockOpinions.list = [rpc(ok, counts), rpc(unreachable, unreachable), rpc(ok, counts)];
    await lookAgainButton(hook);
    expect(nonces()).toEqual([7, 8]);
    expect(mockHistory.value.map((x) => [x.hash, x.status])).toEqual([
      [HASH2, 'confirmed'],
      [HASH1, 'replaced'],
    ]);
    expect(hook.result.current.phase).toEqual({ kind: 'done', hash: HASH2 });
  });

  it('cancelled twice, the first cancel shown only by the public RPCs: never done on a cancel; signed anew once two RPCs answer plainly', async () => {
    mockOpinions.list = [rpc(ok, counts), rpc(unreachable, unreachable), rpc(ok, counts)];
    const hook = await swipeThenSlow({ perDay: 50, held: false });
    expect(await cancelInList()).toBe('ok');
    // 「もう一度キャンセルを送る」
    expect(await cancelInList()).toBe('ok');
    expect(line()[0]).toMatchObject({ hashes: [HASH1, CANCEL, CANCEL2], cancelHash: CANCEL2 });
    // The first cancel is in a block. The usual client is a moment behind and hands over no receipt; the public RPCs
    // show the first cancel's. Where the line asks them too (audit A2-L42), the record ends 取り消し, else 送れず:
    // never 'done' by a cancel, which would show 配りました with no coupon given.
    mockChain.at7 = CANCEL;
    mockPublic.list = [rpc(ok, counts), rpc(ok, counts)];
    await lineLooks();
    expect(['lost', 'cancelled']).toContain(line()[0].state);
    await lookAgainButton(hook, (hash) => (hash === HASH1 ? 'pending' : 'confirmed'));
    expect(nonces()).toEqual([7, 8]);
    expect(mockHistory.value.map((x) => [x.hash, x.status])).toEqual([
      [HASH2, 'confirmed'],
      [HASH1, 'replaced'],
    ]);
    expect(hook.result.current.phase).toEqual({ kind: 'done', hash: HASH2 });
  });

  it('cancelled twice, the usual client handing over the second cancel’s receipt and the public RPCs the first’s: a cancel all the same, never done', async () => {
    mockOpinions.list = [rpc(ok, counts), rpc(unreachable, unreachable), rpc(ok, counts)];
    const hook = await swipeThenSlow({ perDay: 50, held: false });
    expect(await cancelInList()).toBe('ok');
    expect(await cancelInList()).toBe('ok');
    // Where the line has the public RPCs vote on a cancel's receipt (audit A2-L25), the first cancel wins the vote.
    mockChain.at7 = CANCEL;
    mockSeen.value = true;
    mockSeen.as = CANCEL2;
    mockPublic.list = [rpc(ok, counts), rpc(ok, counts)];
    await lineLooks(1);
    expect(line()[0].state).toBe('cancelled');
    await lookAgainButton(hook, (hash) => (hash === HASH1 ? 'pending' : 'confirmed'));
    expect(nonces()).toEqual([7, 8]);
    expect(hook.result.current.phase).toEqual({ kind: 'done', hash: HASH2 });
  });

  it('the cancel sent again is turned away by every RPC: the first is still its cancel, and counts as one when it gets in', async () => {
    mockOpinions.list = [rpc(ok, counts), rpc(ok, counts), rpc(ok, counts)];
    const hook = await swipeThenSlow({ perDay: 50, held: false });
    expect(await cancelInList()).toBe('ok');
    // The account cannot pay the higher fee of the second: it is in no pool, and taken off the record.
    mockChain.refuse = CANCELS[1].raw;
    expect(await cancelInList()).toBe('failed');
    const r = line()[0];
    expect(r).toMatchObject({ state: 'sent', hashes: [HASH1, CANCEL], cancelHash: CANCEL });
    // The first cancel is out: 取り消し中, and the coupon is not signed again with a higher fee.
    expect(stateLabel(r)).toBe('取り消し中');
    expect(keptCall(r)).toBeNull();
    mockChain.at7 = CANCEL;
    mockSeen.value = true;
    await lineLooks(1);
    expect(line()[0]).toMatchObject({ state: 'cancelled', mined: CANCEL });
    await lookAgainButton(hook, (hash) => (hash === HASH1 ? 'pending' : 'confirmed'));
    expect(nonces()).toEqual([7, 8]);
    expect(hook.result.current.phase).toEqual({ kind: 'done', hash: HASH2 });
  });

  it('made faster in 「進行中」 and in a block by the faster one that the line missed: an RPC has it, so 配りました with one coupon', async () => {
    mockOpinions.list = [rpc(ok, counts), rpc(unreachable, unreachable), rpc(ok, counts)];
    // perDay 0: every coupon signed asks.
    const hook = await swipeThenSlow({ perDay: 0, held: false });
    replacedBy(FAST);
    mockChain.at7 = FAST;
    // The line's own client does not hand over the faster one's receipt, and gives the coupon up after its looks.
    await lineLooks();
    expect(line()[0].state).toBe('lost');
    await lookAgainButton(hook, (hash) => (hash === HASH1 ? 'pending' : 'confirmed'));
    expect(nonces()).toEqual([7]);
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(hook.result.current.phase).toEqual({ kind: 'done', hash: FAST });
    expect(mockHistory.value.map((x) => [x.hash, x.status])).toEqual([[HASH1, 'confirmed']]);
  });
});

describe('a coupon signed anew always asks for Face ID or the PIN (decision D145)', () => {
  /** The first coupon's number is taken by another transaction, as the line and two RPCs say plainly. */
  async function taken(perDay: number) {
    mockOpinions.list = [rpc(ok, counts), rpc(unreachable, unreachable), rpc(ok, counts)];
    const hook = await swipeThenSlow({ perDay, held: false });
    expect(mockAuthorize).not.toHaveBeenCalled();
    mockChain.at7 = OTHER;
    await lineLooks();
    expect(line()[0].state).toBe('lost');
    return hook;
  }

  it('inside the coupons a day too: 「もう一度確かめる」 asks, naming the second signing, before anything is signed', async () => {
    const hook = await taken(50);
    await lookAgainButton(hook);
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    expect(mockAuthorize).toHaveBeenCalledWith(couponAgainQuestion(2n, STAMP));
    expect(couponAgainQuestion(2n, STAMP)).toBe('前のクーポンは送れませんでした。クーポン 2 STAMP を、もう一度署名して配ります。');
    expect(nonces()).toEqual([7, 8]);
    expect(hook.result.current.phase).toEqual({ kind: 'done', hash: HASH2 });
  });

  it('an ask turned down signs nothing, and the swipe after it asks again, a screen reader\'s too', async () => {
    const hook = await taken(50);
    mockAuthorize.mockImplementation(async () => false);
    await lookAgainButton(hook);
    expect(nonces()).toEqual([7]);
    expect(hook.result.current.phase).toEqual({ kind: 'idle' });

    // The swipe that shows again: inside the coupons a day, but still a second coupon.
    await act(async () => {
      await hook.result.current.send({ via: 'swipe' });
    });
    expect(nonces()).toEqual([7]);
    expect(mockAuthorize).toHaveBeenCalledTimes(2);

    // A screen reader's swipe asked for the plain coupon's question already: the second signing is asked for apart.
    mockAuthorize.mockImplementation(async () => true);
    mockOutcome.mockImplementation(async () => 'confirmed');
    await act(async () => {
      await hook.result.current.send({ via: 'assist', authed: true });
    });
    expect(mockAuthorize).toHaveBeenCalledTimes(3);
    expect(mockAuthorize).toHaveBeenLastCalledWith(couponAgainQuestion(2n, STAMP));
    expect(nonces()).toEqual([7, 8]);
    expect(hook.result.current.phase).toEqual({ kind: 'done', hash: HASH2 });
  });

  it('the payment after it asks only as its own coupons a day say', async () => {
    const hook = await taken(50);
    await lookAgainButton(hook);
    expect(mockAuthorize).toHaveBeenCalledTimes(1);
    mockAuthorize.mockClear();
    mockOutcome.mockImplementation(async () => 'pending');
    const next = await renderHook(() => useCouponSend({ network, account: { id: 'a1', address: ME }, token: STAMP, to: ALICE, payer: ALICE, amount: 2n, perDay: 50, held: false, order: `0xpay${++orders}` }));
    await act(async () => {
      await next.result.current.send();
    });
    expect(mockAuthorize).not.toHaveBeenCalled();
    expect(nonces()).toEqual([7, 8, 9]);
  });
});
