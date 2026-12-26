/**
 * Review of the merged second-audit fixes (cross-lane review, problem 6; audit A2-L3 with H3): after A2-L3 the public
 * re-check of a "turned back" (audit H3) asked a network's rpcs[1] and rpcs[2] only. On Sepolia that is
 * sepolia.drpc.org alone, which refuses free use (HTTP 400 to everything; read-only probes, 2026-12-12 and 2026-12-13),
 * so no public RPC answered there. A transaction turned back in its block never ended: 発信済 look after look (and
 * after a restart), the account's later site transactions held behind it at 発信待ち, a cancel pressed on it answered
 * キャンセルを送りました and then stayed 取り消し中, and the send screen said まだ確かめられません where it said
 * 取り消しになりました before. A test network keeps rpcs[0] among its public RPCs now, as before A2-L3 (opinions.ts):
 * the re-check hears publicnode there, and each of these ends as at the audit base.
 *
 * Ethereum, Polygon and Base keep A2-L3. There, while drpc gives no receipt (cloudflare-eth.com has none for any hash,
 * polygon-rpc.com wants a key), a transaction turned back stays 発信済 and the account's later site transactions wait
 * behind it, until drpc answers: written down and pinned last, not fixed here (which endpoints to use is the owner's
 * decision, A2-L25; asking rpcs[0] again then would undo A2-L3 just when one public RPC is left).
 *
 * The real txActivity / nonces / broadcast / landed / opinions / outcome / chainState modules; only fetch is a fake
 * chain (src/test/fakeChain.ts; nothing leaves the test). A public test key, no real funds.
 */
import type { Address, Hex } from 'viem';

import { stateLabel, type TxRecord } from '@/core/activity/activity';
import { priced } from '@/core/chain/feeGuard';
import type { TxRequest } from '@/core/chain/fees';
import { getNetwork, type NetworkId } from '@/core/chain/networks';
import { clockNow } from '@/core/guard/clock';
import { addSend } from '@/core/history/history';
import { nativeToken } from '@/core/tokens/registry';
import { fakeChain, whatIs, type FakeChain } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';

import { getHistoryStore } from '../chainState';
import { guardedQuote } from '../feeQuote';
import { setOutcomePause, waitAndSettle } from '../outcome';
import { sentAt } from '../spending';
import { checkAll, getActivityStore, onTxEnded, quoteReplacement, replaceTx, resetTxActivity, sendNow, setTxSigner, submitTx } from '../txActivity';
import { markUnlocked } from '../unlockClock';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
jest.mock('../appDriver', () => {
  const { memoryDriver } = jest.requireActual('@/store/settings/drivers');
  const d = memoryDriver();
  return { driverPersists: () => false, appDriver: () => d };
});
// The integrity key, made up for the tests: the seal of a sent call (audit L30). No limits, no contacts.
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
const signer = { withSigningKey: <T,>(_id: string, fn: (key: Hex) => Promise<T>) => fn(KEY), accountIdOf: (a: Address) => (a === ME ? 'acc' : undefined) };
const fee = { gas: 21_000n, maxFeePerGas: 30n * 10n ** 9n, maxPriorityFeePerGas: 10n ** 9n, maxFee: 21_000n * 30n * 10n ** 9n, likelyFee: 1n };
const HALF = 5n * 10n ** 17n;

/** The network of the test, and its RPCs. */
let NET: NetworkId;
let URLS: string[];
let chain: FakeChain;
let net: { restore(): void } | undefined;
let ended: TxRecord[] = [];
let stopListening: () => void = () => {};

/** A fake chain for one network, seen through its RPCs, each answering as it does today (as cancelVote.regression). */
function use(id: 'sepolia' | 'ethereum') {
  net?.restore();
  NET = id;
  URLS = getNetwork(id).rpcs;
  chain = fakeChain({ chainId: getNetwork(id).chain.id, from: ME, nonce: 7 });
  for (const url of URLS) chain.rpc(url);
  net = fakeFetch((url) => [...chain.rpcs].find(([u]) => url.startsWith(u))?.[1]);
  if (id === 'sepolia') {
    // sepolia.drpc.org: "chain is not available on free plan" (HTTP 400) to everything.
    const drpc = chain.rpcs.get(URLS[1])!;
    for (const m of Object.keys(drpc.handlers)) drpc.handlers[m] = () => ({ httpStatus: 400, body: 'chain is not available on free plan' });
  } else {
    // cloudflare-eth.com: no receipt for any hash; errors for counts, balances and the block number.
    const cf = chain.rpcs.get(URLS[2])!;
    cf.handlers.eth_getTransactionReceipt = () => ({ result: null });
    for (const m of ['eth_getTransactionCount', 'eth_getBalance']) cf.handlers[m] = () => ({ error: { code: -32603, message: 'Internal error' } });
    cf.handlers.eth_blockNumber = () => ({ error: { code: -32603, message: 'Cannot fulfill request' } });
  }
}

beforeEach(() => {
  resetTxActivity();
  getActivityStore().update(() => []);
  getHistoryStore().update(() => []);
  markUnlocked(clockNow());
  setOutcomePause(async () => {});
  setTxSigner(signer);
  ended = [];
  stopListening = onTxEnded((r) => ended.push(r));
});
afterEach(() => {
  stopListening();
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

/** A site's call (an approve), approved with the fee the owner was shown for it. */
async function siteCall(data: Hex) {
  const tx: TxRequest = { from: ME, to: DAPP, value: 0n, data };
  const shown = priced(await guardedQuote(getNetwork(NET), tx), 1);
  return submitTx({ from: ME, networkId: NET, tx, fee: shown, decoded: { kind: 'contract-call', to: DAPP, value: 0n, selector: data.slice(0, 10) as Hex }, site: 'dex.example' });
}

const byId = (id: string) => getActivityStore().get().find((x) => x.id === id)!;
const notices = () => ended.map((r) => `${r.fn} ${stateLabel(r)}`);
/** `url` answers as the chain is again. */
const honest = (url: string) => chain.rpc(url);

/** What `p` settles with, or 'not yet' when it has not within `ms` (so a test of a transaction that never goes out ends). */
async function soon<T>(p: Promise<T>, ms = 3_000): Promise<T | 'not yet'> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([p, new Promise<'not yet'>((r) => (timer = setTimeout(() => r('not yet'), ms)))]);
  } finally {
    clearTimeout(timer);
  }
}

describe('Sepolia, its public RPCs as they answer today (sepolia.drpc.org refuses everything): a transaction turned back in its block ends as at the audit base', () => {
  beforeEach(() => use('sepolia'));

  it('a payment turned back in its block: 失敗 on the first look, with its notice', async () => {
    const first = await pay();
    expect(first.outcome).toBe('accepted');
    chain.mine('reverted');
    await checkAll();
    expect(byId(first.id)).toMatchObject({ state: 'failed', mined: first.hash });
    expect(stateLabel(byId(first.id))).toBe('失敗');
    expect(notices()).toEqual(['送金 失敗']);
  });

  it("the account's site transaction approved while it was out is no longer held at 発信待ち: it goes out with the next number once the payment ends", async () => {
    const first = await pay();
    chain.mine('reverted');
    const site = await siteCall('0x095ea7b3');
    expect(site.waits).toBe(true);
    expect(stateLabel(byId(site.id))).toBe('発信待ち');
    await checkAll();
    expect(byId(first.id)).toMatchObject({ state: 'failed', mined: first.hash });
    const hash = await soon(site.sent);
    expect(hash).not.toBe('not yet');
    expect(byId(site.id)).toMatchObject({ state: 'sent', nonce: 8, hashes: [hash] });
    expect(await whatIs(chain.pool[0])).toMatchObject({ from: ME, nonce: 8 });
  });

  it('the send screen: failed (失敗しました), not unsure (まだ確かめられません)', async () => {
    const first = await pay();
    chain.mine('reverted');
    await expect(waitAndSettle(getNetwork(NET), first.hash, 5_000)).resolves.toBe('failed');
  });

  it('オンチェーンキャンセル pressed on it before the watcher looks: gone (もうブロックに入っていました) and 失敗, not キャンセルを送りました and 取り消し中', async () => {
    const first = await pay();
    chain.mine('reverted');
    const price = await quoteReplacement(first.id, 'cancel');
    expect(price).not.toBeNull();
    expect(await replaceTx(first.id, 'cancel', price!)).toBe('gone');
    expect(byId(first.id)).toMatchObject({ state: 'failed', mined: first.hash });
    expect(stateLabel(byId(first.id))).toBe('失敗');
  });

  it('control: a payment that went through: 完了 on the first look, as before', async () => {
    const first = await pay();
    chain.mine('success');
    await checkAll();
    expect(byId(first.id)).toMatchObject({ state: 'done', mined: first.hash });
    expect(notices()).toEqual(['送金 完了']);
  });
});

describe('documented residual on Ethereum (A2-L3 kept on the main networks): while drpc gives no receipts, a payment turned back stays 発信済', () => {
  beforeEach(() => use('ethereum'));

  it("drpc answering 503 for receipts: 発信済 look after look, the account's next site transaction held at 発信待ち, the send screen unsure; 失敗 once drpc answers, and the site transaction goes", async () => {
    chain.rpcs.get(URLS[1])!.handlers.eth_getTransactionReceipt = () => ({ httpStatus: 503, body: 'Service Unavailable' });
    const first = await pay();
    chain.mine('reverted');
    const site = await siteCall('0x095ea7b3');
    expect(site.waits).toBe(true);
    for (let i = 0; i < 4; i++) await checkAll();
    expect(byId(first.id).state).toBe('sent');
    expect(stateLabel(byId(first.id))).toBe('発信済');
    expect(byId(site.id).state).toBe('waiting');
    await expect(waitAndSettle(getNetwork(NET), first.hash, 5_000)).resolves.toBe('unsure');
    expect(notices()).toEqual([]);
    honest(URLS[1]);
    await checkAll();
    expect(byId(first.id)).toMatchObject({ state: 'failed', mined: first.hash });
    expect(notices()).toEqual(['送金 失敗']);
    expect(await soon(site.sent)).not.toBe('not yet');
    expect(byId(site.id)).toMatchObject({ state: 'sent', nonce: 8 });
  });
});
