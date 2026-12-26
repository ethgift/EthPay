/**
 * M12 (docs/security/AUDIT_2026-12-09.md; PoC docs/security/poc/tests/ts/sendflow/m12.test.ts, expectations reversed):
 * the fee was whatever one RPC said (no cap), and a site transaction that waited its turn was signed with a new
 * quote the owner never saw. Now the fee is the lower of two RPCs' views with the tip under the network's cap, and a
 * waiting one whose fee has gone past 1.25× of what was shown is asked again (with the new fee) before anything is
 * signed. The real chainState / rpcKeys / opinions / feeQuote / txActivity / nonces / broadcast modules; only the
 * Keychain is memory and fetch a fake chain (nothing leaves the test). A public test key only.
 */
import { numberToHex, parseTransaction, type Address, type Hex } from 'viem';

import { priced, TokenGasTooHigh, TRANSFER_GAS_CEILING } from '@/core/chain/feeGuard';
import { decodeTransaction } from '@/core/decode/decode';
import type { FeeQuote, TxRequest } from '@/core/chain/fees';
import { NETWORKS } from '@/core/chain/networks';
import { fakeChain, type FakeChain } from '@/test/fakeChain';
import { fakeFetch } from '@/test/fakeRpc';

import { grant } from '../authGate';
import { getHistoryStore } from '../chainState';
import { guardedQuote } from '../feeQuote';
import { reservedSpends } from '../reserved';
import { setRpcUrl } from '../rpcKeys';
import { checkAll, getActivityStore, NotSent, resetTxActivity, setTxSigner, submitTx, type FeeReconfirm } from '../txActivity';

jest.mock('@/core/vault/secureStorage', () => ({ secureStorage: jest.requireActual('@/core/vault/storage').memoryStorage() }));
// The wait for a site's receipt that recordSent starts on its own is not what is looked at here.
jest.mock('../outcome', () => ({ ...jest.requireActual('../outcome'), waitAndSettle: async () => 'pending' }));

// A public test key (the private key 1), no real funds.
const KEY = `0x${'0'.repeat(63)}1` as Hex;
const ME = '0x7E5F4552091A69125d5DfCb7b8C2659029395Bdf' as Address;
const ROUTER = '0x000000000000000000000000000000000000dEaD' as Address;
const GWEI = 10n ** 9n;
const ETH = 10n ** 18n;
/** The owner's own RPC (asked first, and the one that lies here); then the public ones. */
const OWN = 'https://own-rpc.example.org/v3/0123456789abcdef0123456789abcdef';
const PUBLIC = ['https://ethereum-rpc.publicnode.com', 'https://eth.drpc.org', 'https://mainnet.gateway.tenderly.co'];
const ethereum = NETWORKS.ethereum;

let chain: FakeChain;
let net: { restore(): void };

/** What one RPC answers about fees: a base fee, the tip it suggests, the median tip of recent blocks, and the gas a call needs. */
type Says = { base: bigint; tip: bigint; median: bigint; gas: bigint };
const says = new Map<string, Says>();
const honest = (): Says => ({ base: 10n * GWEI, tip: 1n * GWEI, median: 1n * GWEI, gas: 50_000n });

function answerAs(url: string) {
  const rpc = chain.rpcs.get(url)!;
  const now = () => says.get(url)!;
  rpc.handlers.eth_maxPriorityFeePerGas = () => ({ result: numberToHex(now().tip) });
  rpc.handlers.eth_estimateGas = () => ({ result: numberToHex(now().gas) });
  rpc.handlers.eth_feeHistory = (params) => {
    const count = Number(params[0]);
    return {
      result: {
        oldestBlock: numberToHex(90n),
        baseFeePerGas: Array.from({ length: count + 1 }, () => numberToHex(now().base)),
        gasUsedRatio: Array.from({ length: count }, () => 0.5),
        reward: Array.from({ length: count }, () => [numberToHex(now().median)]),
      },
    };
  };
}

beforeAll(async () => {
  net = fakeFetch((url) => [...chain.rpcs].find(([u]) => url.startsWith(u))?.[1]);
  grant('rpc.set');
  await setRpcUrl('ethereum', OWN);
});
afterAll(() => net.restore());
beforeEach(() => {
  chain = fakeChain({ from: ME, nonce: 7 });
  for (const url of [OWN, ...PUBLIC]) {
    chain.rpc(url);
    says.set(url, honest());
    answerAs(url);
  }
  resetTxActivity();
  getActivityStore().update(() => []);
  getHistoryStore().update(() => []);
});
afterEach(() => setTxSigner(null));

const set = (url: string, change: Partial<Says>) => says.set(url, { ...says.get(url)!, ...change });
const everyone = (change: Partial<Says>) => [OWN, ...PUBLIC].forEach((u) => set(u, change));
const maxFeeOf = (raw: Hex) => {
  const tx = parseTransaction(raw);
  return tx.gas! * tx.maxFeePerGas!;
};

describe('M12: the fee has a cap', () => {
  it('the own RPC says a tip of 150,000 gwei: the public one is lower, and the tip stays under the cap (the PoC got 9 ETH)', async () => {
    set(OWN, { tip: 150_000n * GWEI, median: 150_000n * GWEI });
    const q = await guardedQuote(ethereum, { from: ME, to: ROUTER, value: 0n, data: '0xa694fc3a' });
    expect(q.maxPriorityFeePerGas).toBe(1n * GWEI);
    expect(q.maxFee).toBeLessThan(ETH / 100n);
    expect(q.market).toEqual({ baseFee: 10n * GWEI, tip: 1n * GWEI, tipCap: 2n * GWEI });
  });

  it('every RPC says the same huge tip: the network ceiling holds (10 gwei on Ethereum)', async () => {
    everyone({ tip: 150_000n * GWEI, median: 150_000n * GWEI });
    const q = await guardedQuote(ethereum, { from: ME, to: ROUTER, value: 0n, data: '0xa694fc3a' });
    expect(q.maxPriorityFeePerGas).toBe(10n * GWEI);
    expect(q.maxFee).toBeLessThan(ETH / 50n);
  });

  it('the lower base fee and gas of the two RPCs are taken; an ERC-20 transfer gets at most TRANSFER_GAS_CEILING', async () => {
    set(OWN, { base: 500n * GWEI, gas: 400_000n });
    const call = await guardedQuote(ethereum, { from: ME, to: ROUTER, value: 0n, data: '0xa694fc3a' });
    expect(call.market?.baseFee).toBe(10n * GWEI);
    expect(call.gas).toBe(60_000n);
    const tx: TxRequest = { from: ME, to: ROUTER, value: 0n, data: `0xa9059cbb${'00'.repeat(64)}` };
    everyone({ gas: 490_000n });
    expect((await guardedQuote(ethereum, tx)).gas).toBe(TRANSFER_GAS_CEILING);
    // One that needs more is not quoted at all, so never signed (audit A4-M10; it was cut down to 120,000 before).
    everyone({ gas: 30_000_000n });
    await expect(guardedQuote(ethereum, tx)).rejects.toBeInstanceOf(TokenGasTooHigh);
  });
});

describe('M12: a waiting site transaction is never signed with a fee the owner was not shown', () => {
  const approveTx: TxRequest = { from: ME, to: ROUTER, value: 0n, data: '0x095ea7b3' };
  const swapTx: TxRequest = { from: ME, to: ROUTER, value: 0n, data: '0x38ed1739' };

  /** approve, then swap (which waits); `change` happens while it waits; then the approve is in a block. */
  async function approveThenSwap(change: () => void, reconfirm: FeeReconfirm | undefined, ratio = 1, swap: TxRequest = swapTx) {
    setTxSigner({ withSigningKey: (_id, fn) => fn(KEY), accountIdOf: (a) => (a === ME ? 'acc' : undefined) });
    const shownA = priced(await guardedQuote(ethereum, approveTx), ratio);
    const a = submitTx({ from: ME, networkId: 'ethereum', tx: approveTx, fee: shownA, ratio, reconfirm, decoded: undefined, site: 'dex.example' });
    await a.sent;
    const shownB = priced(await guardedQuote(ethereum, swap), ratio);
    const b = submitTx({ from: ME, networkId: 'ethereum', tx: swap, fee: shownB, ratio, reconfirm, decoded: swap === swapTx ? undefined : decodeTransaction(swap), site: 'dex.example' });
    expect(b.waits).toBe(true);
    change();
    chain.mine();
    await checkAll();
    const got = await b.sent.then(
      (hash) => hash,
      (e: unknown) => e,
    );
    return { shownB, b, got };
  }

  it('approve→swap: while it waits the gas and tip go up: asked again with the new fee, and a no sends nothing', async () => {
    const asked: Parameters<FeeReconfirm>[0][] = [];
    const { shownB, b, got } = await approveThenSwap(
      () => everyone({ gas: 300_000n, tip: 150_000n * GWEI, median: 150_000n * GWEI }),
      async (p) => (asked.push(p), false),
    );
    expect(asked).toHaveLength(1);
    expect(asked[0]).toMatchObject({ shown: shownB, site: 'dex.example', networkId: 'ethereum' });
    expect(asked[0].now.gas).toBe(360_000n);
    // Even what it would have asked for is held under the cap.
    expect(asked[0].now.maxPriorityFeePerGas).toBe(10n * GWEI);
    expect(got).toBeInstanceOf(NotSent);
    expect((got as NotSent).reason).toBe('cancelled');
    // Only the approve reached a pool.
    expect(chain.taken).toHaveLength(1);
    expect(getActivityStore().get().find((x) => x.id === b.id)).toMatchObject({ state: 'cancelled', hashes: [] });
  });

  it('a site that waits for the price to rise: a yes signs with exactly the fee that was shown in the question', async () => {
    let shownNow: FeeQuote | null = null;
    const { got } = await approveThenSwap(
      () => everyone({ base: 30n * GWEI }),
      async (p) => ((shownNow = p.now), true),
    );
    expect(shownNow).not.toBeNull();
    expect(typeof got).toBe('string');
    expect(chain.taken).toHaveLength(2);
    expect(maxFeeOf(chain.taken[1])).toBe(shownNow!.maxFee);
  });

  it('a no to the higher fee also gives up what the transaction reserved of the 24-hour amount (with M11)', async () => {
    const pay: TxRequest = { from: ME, to: ROUTER, value: 10n ** 15n };
    const { got } = await approveThenSwap(
      () => everyone({ base: 30n * GWEI }),
      async () => false,
      1,
      pay,
    );
    expect(got).toBeInstanceOf(NotSent);
    expect(reservedSpends()).toEqual([]);
  });

  it('without a way to ask, a fee that went up is not signed', async () => {
    const { got } = await approveThenSwap(() => everyone({ base: 30n * GWEI }), undefined);
    expect(got).toBeInstanceOf(NotSent);
    expect(chain.taken).toHaveLength(1);
  });

  it('the fee went up by 10%: sent without asking, at the ratio the owner chose', async () => {
    const reconfirm = jest.fn(async () => true);
    const { shownB, got } = await approveThenSwap(() => everyone({ base: 11n * GWEI }), reconfirm, 1.5);
    expect(reconfirm).not.toHaveBeenCalled();
    expect(typeof got).toBe('string');
    const signed = parseTransaction(chain.taken[1]);
    // 1.5× of (1.2 × 11 + 1) gwei, and a tip of 1.5 gwei.
    expect(signed.maxFeePerGas).toBe((((11n * GWEI * 12n) / 10n + 1n * GWEI) * 1500n) / 1000n);
    expect(signed.maxPriorityFeePerGas).toBe(1_500_000_000n);
    expect(maxFeeOf(chain.taken[1]) * 100n).toBeLessThanOrEqual(shownB.maxFee * 125n);
  });
});
