/**
 * Audit A2-M6 (docs/security/AUDIT_2026-12-11.md; PoCs docs/security/poc/2026-12-11/tests/F08-01-code/removedNetworkVerify
 * and F08-01-impact/attackerChain, expectations reversed): an id that no longer exists (a network the owner added, then
 * removed) fell back to Ethereum in getNetwork. So a site's transaction that waited there behind one that was out was,
 * once the network was removed, priced, numbered, signed with chain id 1 and sent on Ethereum mainnet, with nothing
 * asked. Now what prices, numbers, signs, sends and watches a transaction never falls back (findNetwork and txNetwork in
 * networks.ts): nothing of a network that is gone goes to another chain, and one that is out is not looked at until the
 * network is added again. One that waits there is taken back as the network is removed, and its site told no (D99);
 * so is one whose turn is under way then. signWithNonce
 * also refuses a client on another chain than the one the transaction is for. A network that exists resolves as before.
 * The real networkState / txActivity / feeQuote / nonces / broadcast / chainState / requestFlow / activity modules; fetch
 * is a fake chain per RPC (src/test/fakeChain.ts), nothing leaves the test. A public test key only, no real funds.
 */
import { encodeFunctionData, erc20Abi, numberToHex, parseTransaction, type Address, type Hex } from 'viem';

import { priced } from '@/core/chain/feeGuard';
import type { FeeQuote, TxRequest } from '@/core/chain/fees';
import { customNetwork, findNetwork, getNetwork, NETWORKS, setCustomNetworks, txNetwork, type NetworkId } from '@/core/chain/networks';
import { decodeTransaction } from '@/core/decode/decode';
import { DEFAULT_TOKENS } from '@/core/tokens/registry';
import { signWithNonce } from '@/core/tokens/transfer';
import { fakeChain, type FakeChain } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';

import { grant } from '../authGate';
import { broadcast } from '../broadcast';
import { getClient, getHistoryStore } from '../chainState';
import { guardedQuote } from '../feeQuote';
import { addCustomNetwork, removeCustomNetwork } from '../networkState';
import { withNonce } from '../nonces';
import { loadIntegrityKey } from '../protectedStores';
import { recordSent, signForNonce } from '../requestFlow';
import { cancelWaiting, checkAll, getActivityStore, NotSent, onTxEnded, quoteReplacement, replaceTx, resetTxActivity, setTxSigner, stillWanted, submitTx, type FeeReconfirm } from '../txActivity';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
/** The networks recordSent waited for a receipt on (the wait itself is not what is looked at here). */
const mockWaitedOn: string[] = [];
jest.mock('../outcome', () => ({
  ...jest.requireActual('../outcome'),
  waitAndSettle: async (network: { id: string }) => {
    mockWaitedOn.push(network.id);
    return 'pending';
  },
}));

// A public test key (the private key 1), no real funds.
const KEY = `0x${'0'.repeat(63)}1` as Hex;
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const SITE = '0x000000000000000000000000000000000000dEaD' as Address;
const GWEI = 10n ** 9n;
/** The added network's one RPC; here the site's own, which takes tx1 into its pool and never mines it. */
const X_RPC = 'https://rpc.gamechain.example.org';
const CHAIN = 777;
const ID: NetworkId = `custom:${CHAIN}`;
const GAME = { chainId: CHAIN, name: 'GameChain', rpc: X_RPC, symbol: 'GAME' };
/** 2.5 GAME in the chain's smallest unit: as many wei, were it signed for Ethereum. */
const VALUE = 25n * 10n ** 17n;
const FEE: FeeQuote = { gas: 21_000n, maxFeePerGas: 30n * GWEI, maxPriorityFeePerGas: 2n * GWEI, maxFee: 21_000n * 30n * GWEI, likelyFee: 21_000n * 12n * GWEI };

let x: FakeChain;
let eth: FakeChain;
let net: { restore(): void };

function market(c: FakeChain, url: string, base: bigint, tip: bigint) {
  const rpc = c.rpc(url);
  rpc.handlers.eth_maxPriorityFeePerGas = () => ({ result: numberToHex(tip) });
  rpc.handlers.eth_feeHistory = (params) => {
    const count = Number(params[0]);
    return {
      result: {
        oldestBlock: numberToHex(90n),
        baseFeePerGas: Array.from({ length: count + 1 }, () => numberToHex(base)),
        gasUsedRatio: Array.from({ length: count }, () => 0.5),
        reward: Array.from({ length: count }, () => [numberToHex(tip)]),
      },
    };
  };
}

/** Everything a chain's RPCs were asked, counted (`method`: only that one). */
const asked = (c: FakeChain, method?: string) => [...c.rpcs.values()].reduce((n, r) => n + r.calls.filter((m) => !method || m === method).length, 0);
const stateOf = (id: string) => getActivityStore().get().find((r) => r.id === id)?.state;
const signer = { withSigningKey: <T,>(_id: string, fn: (k: Hex) => Promise<T>) => fn(KEY), accountIdOf: (a: Address) => (a === ME ? 'acc' : undefined) };
/** The fee questions asked (the 「手数料が上がりました」 one); every one answered yes. */
let questions: Parameters<FeeReconfirm>[0][] = [];
let reconfirmNext: FeeReconfirm | null = null;
const reconfirm: FeeReconfirm = async (p) => {
  if (reconfirmNext) return reconfirmNext(p);
  questions.push(p);
  return true;
};

beforeAll(async () => {
  await loadIntegrityKey();
  net = fakeFetch((url) => (url.startsWith(X_RPC) ? x.rpcs.get(X_RPC) : [...eth.rpcs].find(([u]) => url.startsWith(u))?.[1]));
});
afterAll(() => net.restore());
beforeEach(() => {
  resetTxActivity();
  getActivityStore().update(() => []);
  getHistoryStore().update(() => []);
  questions = [];
  reconfirmNext = null;
  mockWaitedOn.length = 0;
  // The added network: the account's count is 0 there, a 100 gwei base fee (so Ethereum's would be "within what was
  // shown" and nothing asked). Ethereum: the owner has sent 12 transactions, a 10 gwei market.
  x = fakeChain({ chainId: CHAIN, from: ME, nonce: 0 });
  market(x, X_RPC, 100n * GWEI, 2n * GWEI);
  eth = fakeChain({ chainId: 1, from: ME, nonce: 12 });
  for (const u of NETWORKS.ethereum.rpcs) market(eth, u, 10n * GWEI, 1n * GWEI);
});
afterEach(() => setTxSigner(null));

/** tx1, a site's call with no value, out on GameChain: its RPC takes it and never mines it. */
async function outOnGameChain() {
  grant('network.add');
  addCustomNetwork(GAME);
  setTxSigner(signer);
  const tx1: TxRequest = { from: ME, to: SITE, value: 0n, data: '0x4e71d92d' };
  const a = submitTx({ from: ME, networkId: ID, tx: tx1, fee: priced(await guardedQuote(getNetwork(ID), tx1), 1), ratio: 1, reconfirm, decoded: undefined, site: 'game.example' });
  await a.sent;
  return a;
}

/** tx2 approved on GameChain while tx1 is out: it waits (発信待ち). */
async function waitingBehind(tx2: TxRequest) {
  const shown = priced(await guardedQuote(getNetwork(ID), tx2), 1);
  const b = submitTx({ from: ME, networkId: ID, tx: tx2, fee: shown, ratio: 1, reconfirm, decoded: decodeTransaction({ to: tx2.to, value: tx2.value, data: tx2.data }), site: 'game.example' });
  expect(b.waits).toBe(true);
  return b;
}

/** The owner moves to another network and removes GameChain (Settings > ネットワーク > ×, with the PIN). */
function removeGameChain() {
  grant('network.remove');
  removeCustomNetwork(CHAIN);
}

const jpyc = DEFAULT_TOKENS.ethereum.find((t) => t.symbol === 'JPYC')!.address!;

describe('A2-M6: a waiting transaction of a removed network never goes to Ethereum', () => {
  it.each([
    ['a 2.5 GAME send', { from: ME, to: SITE, value: VALUE }],
    // (The PoC's C: JPYC's address is the same on Ethereum as on Polygon.)
    ['a token transfer to the JPYC address', { from: ME, to: jpyc, value: 0n, data: encodeFunctionData({ abi: erc20Abi, functionName: 'transfer', args: [SITE, 50_000n * 10n ** 18n] }) }],
  ] as [string, TxRequest][])('%s waiting behind tx1: the removal takes it back at once (the page is told no); nothing is signed or sent anywhere, and nothing is asked', async (_name, tx2) => {
    const a = await outOnGameChain();
    const b = await waitingBehind(tx2);
    const ended: string[] = [];
    onTxEnded((r) => ended.push(r.id));
    removeGameChain();
    // D99: taken back as 取り消す would, there and then: nothing was sent, so nothing is paid.
    expect(stateOf(b.id)).toBe('cancelled');
    const got = await b.sent.then(
      () => null,
      (e: unknown) => e,
    );
    expect(got).toBeInstanceOf(NotSent);
    expect((got as NotSent).reason).toBe('cancelled');
    // The owner did it: no notice of it.
    expect(ended).toEqual([]);
    const before = { eth: asked(eth), x: asked(x) };
    for (let i = 0; i < 3; i++) await checkAll();
    expect(eth.taken).toHaveLength(0);
    expect(asked(eth, 'eth_sendRawTransaction')).toBe(0);
    expect(x.taken).toHaveLength(1);
    // The one out is not looked at while the network is gone: neither chain is asked anything.
    expect({ eth: asked(eth), x: asked(x) }).toEqual(before);
    expect(stateOf(a.id)).toBe('sent');
    expect(questions).toHaveLength(0);
  });

  it('C335: added again with another endpoint (another chain with the same number): its own numbers from the start, and the old transaction is not put out there by itself', async () => {
    grant('network.add');
    addCustomNetwork(GAME);
    setTxSigner(signer);
    const claim: TxRequest = { from: ME, to: SITE, value: 0n, data: '0x4e71d92d' };
    const go = async () => {
      const s = submitTx({ from: ME, networkId: ID, tx: claim, fee: priced(await guardedQuote(getNetwork(ID), claim), 1), ratio: 1, reconfirm, decoded: undefined, site: 'game.example' });
      return { id: s.id, hash: await s.sent };
    };
    // Number 0 is in a block and was seen used; number 1 stays out as the network is removed.
    await go();
    x.mine();
    await checkAll();
    const left = await go();
    removeGameChain();
    // The app is opened again meanwhile: the mark is kept with the record, without the endpoint's address in it.
    expect(JSON.stringify(getActivityStore().get())).not.toContain('gamechain.example');

    const OTHER = 'https://rpc.other-chain.example.org';
    const old = x;
    x = fakeChain({ chainId: CHAIN, from: ME, nonce: 0 });
    market(x, X_RPC, 100n * GWEI, 2n * GWEI);
    x.rpcs.set(OTHER, x.rpcs.get(X_RPC)!);
    const inner = globalThis.fetch;
    globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => inner(String(input).replace(OTHER, X_RPC), init)) as typeof fetch;
    try {
      grant('network.add');
      addCustomNetwork({ ...GAME, name: 'OtherChain', rpc: OTHER });
      const now = Date.now();
      const clock = jest.spyOn(Date, 'now').mockImplementation(() => now + 10 * 60_000);
      for (let i = 0; i < 3; i++) await checkAll();
      clock.mockRestore();
      expect(stateOf(left.id)).toBe('sent');
      expect(asked(x, 'eth_sendRawTransaction')).toBe(0);
      expect(await withNonce(ID, ME, async (n) => n)).toBe(0);
      // Back at its own endpoint, it is sent again as before.
      removeGameChain();
      x = old;
      x.pool = [];
      grant('network.add');
      addCustomNetwork(GAME);
      const later = jest.spyOn(Date, 'now').mockImplementation(() => now + 20 * 60_000);
      const before = asked(x, 'eth_sendRawTransaction');
      await checkAll();
      later.mockRestore();
      expect(asked(x, 'eth_sendRawTransaction')).toBeGreaterThan(before);
    } finally {
      globalThis.fetch = inner;
    }
  });

  it('only that network’s: a waiting transaction of the same account on another network stays', async () => {
    const a = await outOnGameChain();
    const b = await waitingBehind({ from: ME, to: SITE, value: VALUE });
    void b.sent.catch(() => {});
    // With the wallet closed for a moment, a site's transaction on Ethereum waits too (nothing signs it).
    setTxSigner(null);
    const other = submitTx({ from: ME, networkId: 'ethereum', tx: { from: ME, to: SITE, value: 1n }, fee: FEE, decoded: undefined, site: 'game.example' });
    const otherSent = other.sent.catch((e: unknown) => e);
    removeGameChain();
    expect(stateOf(b.id)).toBe('cancelled');
    expect(stateOf(other.id)).toBe('waiting');
    expect(stateOf(a.id)).toBe('sent');
    cancelWaiting(other.id);
    await otherSent;
  });

  it('GameChain added again (the same chain): tx1 is seen and looked at again; tx2, taken back at the removal, never goes out', async () => {
    const a = await outOnGameChain();
    const b = await waitingBehind({ from: ME, to: SITE, value: VALUE });
    void b.sent.catch(() => {});
    removeGameChain();
    for (let i = 0; i < 3; i++) await checkAll();
    grant('network.add');
    addCustomNetwork(GAME);
    x.mine();
    await checkAll();
    expect(stateOf(a.id)).toBe('done');
    expect(stateOf(b.id)).toBe('cancelled');
    expect(x.taken).toHaveLength(1);
    expect(eth.taken).toHaveLength(0);
    expect(asked(eth, 'eth_sendRawTransaction')).toBe(0);
    expect(questions).toHaveLength(0);
  });

  it('its turn comes just as the network is removed: it is not priced, numbered or signed for Ethereum, and it is taken back', async () => {
    const a = await outOnGameChain();
    const b = await waitingBehind({ from: ME, to: SITE, value: VALUE });
    // tx1 gets into a block; the network is removed the moment it ends, before tx2 is priced again for its turn.
    const off = onTxEnded(() => {
      off();
      removeGameChain();
    });
    x.mine();
    const before = asked(eth);
    await checkAll();
    const got = await b.sent.then(
      () => null,
      (e: unknown) => e,
    );
    expect(stateOf(a.id)).toBe('done');
    expect(got).toBeInstanceOf(NotSent);
    expect((got as NotSent).reason).toBe('cancelled');
    expect(stateOf(b.id)).toBe('cancelled');
    expect(asked(eth)).toBe(before);
    expect(eth.taken).toHaveLength(0);
    expect(x.taken).toHaveLength(1);
    expect(questions).toHaveLength(0);
  });

  it('removed while its turn is under way (it is being priced): taken back as that ends, never sent anywhere (D99)', async () => {
    const a = await outOnGameChain();
    const b = await waitingBehind({ from: ME, to: SITE, value: VALUE });
    // The removal comes while tx2 is priced again for its turn (its fee is asked of GameChain's RPC).
    const rpc = x.rpcs.get(X_RPC)!;
    const priceOf = rpc.handlers.eth_feeHistory!;
    let removed = false;
    rpc.handlers.eth_feeHistory = (params) => {
      if (stateOf(a.id) === 'done' && !removed) {
        removed = true;
        removeGameChain();
      }
      return priceOf(params);
    };
    x.mine();
    await checkAll();
    const got = await b.sent.then(
      () => null,
      (e: unknown) => e,
    );
    expect(removed).toBe(true);
    expect(got).toBeInstanceOf(NotSent);
    expect((got as NotSent).reason).toBe('cancelled');
    expect(stateOf(b.id)).toBe('cancelled');
    expect(x.taken).toHaveLength(1);
    expect(eth.taken).toHaveLength(0);
  });

  it('its fee question waiting in line (live): true while it waits, false once its network is removed; then taken back (D99, D103)', async () => {
    await outOnGameChain();
    const b = await waitingBehind({ from: ME, to: SITE, value: VALUE });
    // The fee goes past what was shown, so its turn asks again; the question waits in line (here: the test holds it).
    market(x, X_RPC, 300n * GWEI, 2n * GWEI);
    const seen: boolean[] = [];
    const held: FeeReconfirm = async (p) => {
      questions.push(p);
      seen.push(p.live());
      // The owner removes GameChain while the question waits behind another sheet.
      removeGameChain();
      seen.push(p.live());
      return false;
    };
    // The same transaction, asked through `held`.
    const tx2 = getActivityStore().get().find((r) => r.id === b.id)!;
    expect(tx2.state).toBe('waiting');
    reconfirmNext = held;
    x.mine();
    await checkAll();
    const got = await b.sent.then(
      () => null,
      (e: unknown) => e,
    );
    expect(questions).toHaveLength(1);
    expect(seen).toEqual([true, false]);
    expect(stillWanted(b.id)).toBe(false);
    expect((got as NotSent).reason).toBe('cancelled');
    expect(stateOf(b.id)).toBe('cancelled');
    expect(eth.taken).toHaveLength(0);
  });

  it('a network that was never added (custom:999): nothing is counted, signed or sent on Ethereum in its place, and the page is told it was not sent', async () => {
    setTxSigner(signer);
    const s = submitTx({ from: ME, networkId: 'custom:999', tx: { from: ME, to: SITE, value: VALUE }, fee: FEE, decoded: undefined, site: 'game.example' });
    expect(s.waits).toBe(false);
    const got = await s.sent.then(
      () => null,
      (e: unknown) => e,
    );
    expect(got).toBeInstanceOf(NotSent);
    expect((got as NotSent).reason).toBe('failed');
    expect(stateOf(s.id)).toBe('lost');
    expect(eth.taken).toHaveLength(0);
    expect(asked(eth)).toBe(0);
  });
});

describe('A2-M6: every step refuses a network that is gone', () => {
  it('after the removal: no network, no number, no signature (the key is not even asked for), no fee for 速くする or 取り消す, no bytes out', async () => {
    const a = await outOnGameChain();
    removeGameChain();
    expect(findNetwork(ID)).toBeNull();
    expect(() => txNetwork(ID)).toThrow('Unknown network.');
    // The allocator: no number is counted on another chain.
    const numbered: number[] = [];
    await expect(withNonce(ID, ME, async (n) => numbered.push(n))).rejects.toThrow('Unknown network.');
    expect(numbered).toEqual([]);
    // Signing: refused before the key leaves the vault.
    const keyAsked: string[] = [];
    const wallet = {
      withSigningKey: <T,>(id: string, fn: (k: Hex) => Promise<T>) => {
        keyAsked.push(id);
        return fn(KEY);
      },
    };
    await expect(signForNonce(wallet, { account: { id: 'acc', address: ME }, networkId: ID, tx: { from: ME, to: SITE, value: VALUE }, fee: FEE, nonce: 0 })).rejects.toThrow('Unknown network.');
    expect(keyAsked).toEqual([]);
    // A client of another chain than the one the transaction is for is never signed with.
    await expect(signWithNonce(getClient('ethereum'), KEY, { from: ME, to: SITE, value: VALUE }, FEE, 0, CHAIN)).rejects.toThrow('Wrong chain.');
    // The one that is out can be neither priced for 速くする or 取り消す nor replaced.
    await expect(quoteReplacement(a.id, 'cancel')).resolves.toBeNull();
    await expect(replaceTx(a.id, 'cancel', { gas: 21_000n, maxFeePerGas: 30n * GWEI, maxPriorityFeePerGas: 2n * GWEI, maxFee: 21_000n * 30n * GWEI })).resolves.toBe('failed');
    // Its own bytes (chain 777) are not put to Ethereum's RPCs either.
    const r = getActivityStore().get().find((t) => t.id === a.id)!;
    await expect(broadcast(ID, r.raws![r.hashes[0]], r.hashes[0])).resolves.toMatchObject({ outcome: 'unknown' });
    expect(asked(eth, 'eth_sendRawTransaction')).toBe(0);
    expect(eth.taken).toHaveLength(0);
    expect(stateOf(a.id)).toBe('sent');
    // A send's history row is not settled from another chain's receipts (requestFlow.recordSent).
    recordSent({ account: { id: 'acc', address: ME }, networkId: ID, decoded: decodeTransaction({ to: SITE, value: VALUE }) }, `0x${'ab'.repeat(32)}`);
    expect(mockWaitedOn).not.toContain('ethereum');
  });

  it('a network that exists resolves as before, and a client of the expected chain signs for it', async () => {
    grant('network.add');
    addCustomNetwork(GAME);
    for (const id of [...(Object.keys(NETWORKS) as NetworkId[]), ID]) {
      expect(findNetwork(id)).toBe(getNetwork(id));
      expect(txNetwork(id)).toBe(getNetwork(id));
    }
    const { raw } = await signWithNonce(getClient(ID), KEY, { from: ME, to: SITE, value: VALUE }, FEE, 0, CHAIN);
    expect(parseTransaction(raw).chainId).toBe(CHAIN);
  });
});

describe('A2-M6: the background task, before the added networks are loaded', () => {
  it('a transaction out on an added network is not looked at (no strikes toward 送れず, nothing asked of Ethereum) until the network is there', async () => {
    const a = await outOnGameChain();
    setTxSigner(null);
    // The code run alone for the background task: the activity list from storage, and no added network registered
    // (only WalletProvider loads them, with getNetworkStore()).
    setCustomNetworks([]);
    const ended: string[] = [];
    onTxEnded((r) => ended.push(r.id));
    const before = asked(eth);
    for (let i = 0; i < 5; i++) await checkAll();
    expect(stateOf(a.id)).toBe('sent');
    expect(ended).toEqual([]);
    expect(asked(eth)).toBe(before);
    // The app is opened: the added networks are registered. tx1 is in a block on GameChain: 完了 at the next look.
    setCustomNetworks([customNetwork(GAME)]);
    x.mine();
    await checkAll();
    expect(stateOf(a.id)).toBe('done');
    expect(ended).toEqual([a.id]);
  });
});

describe('A2-M6 review: a network id that is a name every object has', () => {
  it("a record whose network is 'toString' (the database edited by hand) is not looked at, and the look at the others goes on", async () => {
    getActivityStore().update(() => [
      { id: 'planted', network: 'toString' as NetworkId, from: ME, fn: '送金', site: null, at: Date.now(), state: 'sent', nonce: 0, hashes: [`0x${'22'.repeat(32)}`] },
    ]);
    await expect(checkAll()).resolves.toBeUndefined();
    expect(stateOf('planted')).toBe('sent');
  });
});
